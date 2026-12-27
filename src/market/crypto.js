// Official Chainlink HyperEVM Mainnet reference-price feeds, all denominated in USD.
// https://reference-data-directory.vercel.app/feeds-hyperliquid-mainnet.json
const contracts = {
  BTC: "0x71A2017296De30F4597B36FBD90b7e8Ec6E97A82",
  ETH: "0x017151e74fB3a393673B5B5149F53578c0Fa55B0",
  SOL: "0x20935EE640be2F556E6f45F7C9092364C464224D",
  HYPE: "0xa5a72eF19F82A579431186402425593a559ed352",
};

export const cryptoIds = Object.keys(contracts);
export const cryptoSource = "Chainlink · HyperEVM";

const rpcUrl = "https://rpc.hyperliquid.xyz/evm";
const staleAfterMs = (86_400 + 600) * 1000; // Documented heartbeat plus a publication buffer.
const priorRounds = 3;
const decimalsSelector = "0x313ce567";
const latestRoundSelector = "0xfeaf968c";
const getRoundSelector = "0x9a6fc8f5";

function call(id, requestId, data) {
  return { jsonrpc: "2.0", id: requestId, method: "eth_call",
    params: [{ to: contracts[id], data }, "latest"] };
}

async function rpc(requests) {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requests),
    signal: AbortSignal.timeout(3_000),
  });
  if (!response.ok) throw new Error("HyperEVM RPC HTTP " + response.status);
  const items = await response.json();
  if (!Array.isArray(items)) throw new Error("Invalid HyperEVM RPC batch result");
  return new Map(items.map(item => [item.id, item.result]));
}

function decodeDecimals(result) {
  if (typeof result !== "string" || !/^0x[\da-f]{64}$/i.test(result)) return null;
  const decimals = Number(BigInt(result));
  return decimals <= 36 ? decimals : null;
}

function decodeRound(result, retrievedAt, decimals) {
  if (decimals === null || typeof result !== "string" || !/^0x[\da-f]{320}$/i.test(result)) return null;
  const [round, answer, , updatedAt] = result.slice(2).match(/.{64}/g).map(word => BigInt("0x" + word));
  const at = Number(updatedAt) * 1000;
  if (round === 0n || round >= (1n << 80n) || answer === 0n || answer >= (1n << 255n) ||
      !Number.isSafeInteger(at) || at <= 0 || at > retrievedAt) return null;
  return { round, point: { at, value: Number(answer) / 10 ** decimals } };
}

function priorRoundRequests(ids, latest) {
  return ids.flatMap(id => {
    const current = latest.get(id);
    if (!current) return [];
    const requests = [];
    for (let offset = 1; offset <= priorRounds; offset++) {
      const round = current.round - BigInt(offset);
      // The proxy stores the phase in the high bits. Do not query across a phase boundary.
      if (round <= 0n || round >> 64n !== current.round >> 64n || BigInt.asUintN(64, round) === 0n) break;
      requests.push(call(id, id + ":" + offset, getRoundSelector + round.toString(16).padStart(64, "0")));
    }
    return requests;
  });
}

export async function queryCryptoQuotes(ids = cryptoIds, { includeComparison = true } = {}) {
  const requests = ids.flatMap(id => [
    call(id, id, latestRoundSelector), call(id, id + ":decimals", decimalsSelector),
  ]);
  const results = await rpc(requests).catch(() => new Map());
  const retrievedAt = Date.now();
  const precision = new Map(ids.map(id => [id, decodeDecimals(results.get(id + ":decimals"))]));
  const latest = new Map(ids.map(id => [id, decodeRound(results.get(id), retrievedAt, precision.get(id))]));
  const historicalRequests = includeComparison ? priorRoundRequests(ids, latest) : [];
  const history = historicalRequests.length ? await rpc(historicalRequests).catch(() => new Map()) : new Map();

  return ids.map(id => {
    const current = latest.get(id);
    if (!current) return { id, state: "unavailable", source: cryptoSource };
    const prior = [];
    for (let offset = 1; offset <= priorRounds; offset++) {
      const older = decodeRound(history.get(id + ":" + offset), retrievedAt, precision.get(id));
      if (older && older.round === current.round - BigInt(offset) &&
          older.point.at < (prior.at(-1)?.point.at ?? current.point.at)) prior.push(older);
    }
    const previous = prior[0]?.round === current.round - 1n ? prior[0].point : null;
    return {
      id, state: "available", source: cryptoSource, unit: "USD", value: current.point.value,
      change: previous ? (current.point.value / previous.value - 1) * 100 : null,
      changeUnit: "%", comparison: "Previous oracle update",
      points: [...prior.toReversed().map(round => round.point), current.point],
      observation: {
        source: cryptoSource, observedAt: current.point.at, retrievedAt, freshness: "delayed",
        isStale: retrievedAt - current.point.at > staleAfterMs,
      },
      reference: { chainId: 999, contract: contracts[id], roundId: String(current.round) },
    };
  });
}
