// Chainlink BNB Chain directory. These are RefPrice feeds for the underlying assets.
// https://reference-data-directory.vercel.app/feeds-bsc-mainnet.json
const contracts = {
  AAPL: "0xb7Ed5bE7977d61E83534230f3256C021e0fae0B6",
  AMZN: "0x51d08ca89d3e8c12535BA8AEd33cDf2557ab5b2a",
  GOOGL: "0xeDA73F8acb669274B15A977Cb0cdA57a84F18c2a",
  META: "0xfc76E9445952A3C31369dFd26edfdfb9713DF5Bb",
  MSFT: "0x5D209cE1fBABeAA8E6f9De4514A74FFB4b34560F",
  NVDA: "0xea5c2Cbb5cD57daC24E26180b19a929F3E9699B8",
  TSLA: "0xEEA2ae9c074E87596A85ABE698B2Afebc9B57893",
  XAU: "0x86896fEB19D8A607c3b11f2aF50A0f239Bd71CD0",
};

export const equityReferenceIds = Object.keys(contracts);
export const equityReferenceSource = "Chainlink equity reference";
export const goldReferenceSource = "Chainlink spot gold reference";

const primaryRpc = "https://bsc-rpc.publicnode.com";
const fallbackRpc = "https://bsc-dataseed.binance.org";
const anthropicContracts = { ANT: "0x2CE18e8D24018b6d25FD8d920FB4A9915f3a233f" };
const robinhoodRpc = "https://robinhood.rpc.pinax.network";
const robinhoodFallback = "https://rpc.mainnet.chain.robinhood.com";
const robinhoodSource = "https://reference-data-directory.vercel.app/feeds-robinhood-mainnet.json";
const offsets = [1n, 2n, 3n];
const heartbeat = { equity: 86_400_000, gold: 600_000 };
const buffer = 600_000;

function call(contract, requestId, data) {
  return { jsonrpc: "2.0", id: requestId, method: "eth_call",
    params: [{ to: contract, data }, "latest"] };
}

async function rpc(url, requests) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requests),
    signal: AbortSignal.timeout(2400),
  });
  if (!response.ok) throw new Error("Equity reference RPC HTTP " + response.status);
  const items = await response.json();
  if (!Array.isArray(items)) throw new Error("Invalid equity reference batch result");
  const results = new Map(items.filter(item => typeof item?.result === "string").map(item => [item.id, item.result]));
  if (!results.size) throw new Error("No Equity reference RPC observations");
  return results;
}

function precision(result) {
  if (typeof result !== "string" || !/^0x[\da-f]{64}$/i.test(result)) return null;
  const decimals = Number(BigInt(result));
  return decimals <= 36 ? decimals : null;
}

function roundData(result, retrievedAt, decimals) {
  if (decimals === null || typeof result !== "string" || !/^0x[\da-f]{320}$/i.test(result)) return null;
  const [round, answer, , timestamp] = result.slice(2).match(/.{64}/g).map(word => BigInt("0x" + word));
  const at = Number(timestamp) * 1000;
  if (round === 0n || round >= (1n << 80n) || answer === 0n || answer >= (1n << 255n) ||
      !Number.isSafeInteger(at) || at <= 0 || at > retrievedAt) return null;
  return { round, point: { at, value: Number(answer) / 10 ** decimals } };
}

function priorRequests(contract, id, round) {
  return offsets.flatMap(offset => {
    const previous = round - offset;
    // A proxy's round ID includes its aggregator phase. Stop at the phase boundary.
    if (previous <= 0n || previous >> 64n !== round >> 64n || BigInt.asUintN(64, previous) === 0n) return [];
    return [call(contract, id + ":" + offset, "0x9a6fc8f5" + previous.toString(16).padStart(64, "0"))];
  });
}

export function queryEquityReferences(ids = equityReferenceIds, { includeComparison = true } = {}) {
  return queryReferences(ids, contracts, primaryRpc, fallbackRpc, 56, includeComparison);
}

export async function queryAnthropicReference({ includeComparison = true } = {}) {
  const [quote] = await queryReferences(["ANT"], anthropicContracts, robinhoodRpc, robinhoodFallback, 4663, includeComparison);
  return { ...quote, sourceUrl: robinhoodSource };
}

async function queryReferences(ids, addresses, primary, fallback, chainId, includeComparison) {
  const requests = ids.flatMap(id => [
    call(addresses[id], id, "0xfeaf968c"), call(addresses[id], id + ":decimals", "0x313ce567"),
  ]);
  let endpoint = primary;
  const results = await rpc(endpoint, requests).catch(() => {
    endpoint = fallback;
    return rpc(endpoint, requests).catch(() => new Map());
  });
  const retrievedAt = Date.now();
  const decimals = new Map(ids.map(id => [id, precision(results.get(id + ":decimals"))]));
  const latest = new Map(ids.map(id => [id, roundData(results.get(id), retrievedAt, decimals.get(id))]));
  const historicalRequests = includeComparison
    ? [...latest].flatMap(([id, data]) => data ? priorRequests(addresses[id], id, data.round) : []) : [];
  const history = historicalRequests.length ? await rpc(endpoint, historicalRequests).catch(() => new Map()) : new Map();
  const missingHistory = historicalRequests.filter(request => !history.has(request.id));
  if (missingHistory.length) {
    const alternate = endpoint === primary ? fallback : primary;
    const recovered = await rpc(alternate, missingHistory).catch(() => new Map());
    for (const [id, result] of recovered) history.set(id, result);
  }

  return ids.map(id => {
    const gold = id === "XAU";
    const source = gold ? goldReferenceSource : equityReferenceSource;
    const current = latest.get(id);
    if (!current) return { id, state: "unavailable", source };
    const prior = [];
    for (const offset of offsets) {
      const older = roundData(history.get(id + ":" + offset), retrievedAt, decimals.get(id));
      if (older && older.round === current.round - offset &&
          older.point.at < (prior.at(-1)?.point.at ?? current.point.at)) prior.push(older);
    }
    const previous = prior[0]?.round === current.round - 1n ? prior[0].point : null;
    return {
      id, state: "available", source, unit: gold ? "USD/oz" : "USD", value: current.point.value,
      change: previous ? (current.point.value / previous.value - 1) * 100 : null,
      changeUnit: "%", comparison: "Previous oracle update",
      points: [...prior.toReversed().map(round => round.point), current.point],
      observation: {
        source, observedAt: current.point.at, retrievedAt, freshness: "delayed",
        isStale: retrievedAt - current.point.at > (gold ? heartbeat.gold : heartbeat.equity) + buffer,
      },
      reference: { chainId, contract: addresses[id], roundId: String(current.round) },
    };
  });
}
