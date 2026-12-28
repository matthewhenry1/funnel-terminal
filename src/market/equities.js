// Chainlink BNB Chain directory. These are RefPrice feeds for the underlying assets.
// https://reference-data-directory.vercel.app/feeds-bsc-mainnet.json
const contracts = {
  SPY: "0xb24D1DeE5F9a3f761D286B56d2bC44CE1D02DF7e",
  QQQ: "0x9A41B56b2c24683E2f23BdE15c14BC7c4a58c3c4",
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
const lookback = [4n, 5n, 6n, 7n, 8n, 9n, 10n];
const heartbeat = { equity: 86_400_000, gold: 600_000 };
const buffer = 600_000;
const historyBatchSize = 18;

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

function priorRequests(contract, id, round, selectedOffsets = offsets) {
  return selectedOffsets.flatMap(offset => {
    const previous = round - offset;
    // A proxy's round ID includes its aggregator phase. Stop at the phase boundary.
    if (previous <= 0n || previous >> 64n !== round >> 64n || BigInt.asUintN(64, previous) === 0n) return [];
    return [call(contract, id + ":" + offset, "0x9a6fc8f5" + previous.toString(16).padStart(64, "0"))];
  });
}

// A heartbeat can republish an identical price on a closed session. Find the
// last actual value transition, walking adjacent verified rounds only.
function lastPriceMove(current, olderRounds) {
  let newer = current;
  for (const older of olderRounds) {
    if (older.round !== newer.round - 1n) break;
    if (older.point.value !== newer.point.value) return { from: older.point, to: newer.point };
    newer = older;
  }
  return null;
}

function readPrior(id, current, history, retrievedAt, decimals, selectedOffsets) {
  const prior = [];
  for (const offset of selectedOffsets) {
    const older = roundData(history.get(id + ":" + offset), retrievedAt, decimals);
    if (older && older.round === current.round - offset &&
        older.point.at < (prior.at(-1)?.point.at ?? current.point.at)) prior.push(older);
  }
  return prior;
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
  const alternate = endpoint === primary ? fallback : primary;
  const missingLatest = requests.filter(request => !results.has(request.id));
  if (missingLatest.length && results.size) {
    const recovered = await rpc(alternate, missingLatest).catch(() => new Map());
    for (const [id, result] of recovered) results.set(id, result);
  }
  const retrievedAt = Date.now();
  const decimals = new Map(ids.map(id => [id, precision(results.get(id + ":decimals"))]));
  const latest = new Map(ids.map(id => [id, roundData(results.get(id), retrievedAt, decimals.get(id))]));
  const historicalRequests = includeComparison
    ? [...latest].flatMap(([id, data]) => data ? priorRequests(addresses[id], id, data.round) : []) : [];
  const history = new Map();
  async function readHistory(requests) {
    for (let start = 0; start < requests.length; start += historyBatchSize) {
      const batch = requests.slice(start, start + historyBatchSize);
      const results = await rpc(endpoint, batch).catch(() => new Map());
      const missing = batch.filter(request => !results.has(request.id));
      const recovered = missing.length ? await rpc(alternate, missing).catch(() => new Map()) : [];
      for (const [id, result] of results) history.set(id, result);
      for (const [id, result] of recovered) history.set(id, result);
    }
  }
  await readHistory(historicalRequests);
  if (includeComparison && chainId === 56) {
    const extra = [...latest].flatMap(([id, current]) => {
      if (id === "XAU" || !current) return [];
      const prior = readPrior(id, current, history, retrievedAt, decimals.get(id), offsets);
      return prior.length === offsets.length && prior.every(round => round.point.value === current.point.value)
        ? priorRequests(addresses[id], id, current.round, lookback) : [];
    });
    await readHistory(extra);
  }

  return ids.map(id => {
    const gold = id === "XAU";
    const source = gold ? goldReferenceSource : equityReferenceSource;
    const current = latest.get(id);
    if (!current) return { id, state: "unavailable", source };
    const listed = chainId === 56 && !gold;
    const prior = readPrior(id, current, history, retrievedAt, decimals.get(id), listed ? [...offsets, ...lookback] : offsets);
    const previous = prior[0]?.round === current.round - 1n ? prior[0].point : null;
    const transition = listed ? lastPriceMove(current, prior) : previous && { from: previous, to: current.point };
    const move = transition && (!listed || retrievedAt - transition.to.at <= 7 * 86_400_000) ? transition : null;
    return {
      id, state: "available", source, unit: gold ? "USD/oz" : "USD", value: current.point.value,
      change: move ? (move.to.value / move.from.value - 1) * 100 : null,
      changeUnit: "%", comparison: listed ? "Last oracle price move" : "Previous oracle update",
      comparisonWindow: move ? { from: move.from.at, to: move.to.at } : null,
      points: [...prior.toReversed().map(round => round.point), current.point],
      observation: {
        source, observedAt: current.point.at, retrievedAt, freshness: "delayed",
        isStale: retrievedAt - current.point.at > (gold ? heartbeat.gold : heartbeat.equity) + buffer,
      },
      reference: { chainId, contract: addresses[id], roundId: String(current.round) },
    };
  });
}
