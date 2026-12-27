import { queryTendiesHistory } from "./tendies-history.js";
import { tendies } from "./instruments.js";

const day = 86_400_000;

export const historyRanges = { "1D": day, "1W": 7 * day, "1M": 30 * day };

const endpoints = {
  56: ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.binance.org"],
  999: ["https://rpc.hyperliquid.xyz/evm"],
};
const roundSelector = "0x9a6fc8f5";
const decimalsSelector = "0x313ce567";
// HyperEVM accepts at most 20 calls per batch.
const oracleSampleCount = 20;
const probeOffsets = [
  1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 256, 512,
  1024, 2048, 4096, 8192,
];

function call(to, id, data) {
  return { jsonrpc: "2.0", id, method: "eth_call", params: [{ to, data }, "latest"] };
}

async function rpc(endpoint, requests) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requests),
    signal: AbortSignal.timeout(2500),
  });
  if (!response.ok) throw new Error("Historical RPC request failed");
  const payload = await response.json();
  if (!Array.isArray(payload)) throw new Error("Invalid historical RPC batch");
  return new Map(payload.filter(item => typeof item?.result === "string").map(item => [item.id, item.result]));
}

function roundCall(contract, round) {
  return call(contract, String(round), roundSelector + round.toString(16).padStart(64, "0"));
}

function readRound(round, result, latestAt, decimals) {
  if (typeof result !== "string" || !/^0x[\da-f]{320}$/i.test(result)) return null;
  const [roundId, answer, , timestamp] = result.slice(2).match(/.{64}/g).map(word => BigInt("0x" + word));
  const at = Number(timestamp) * 1000;
  if (roundId !== round || answer === 0n || answer >= (1n << 255n) ||
      !Number.isSafeInteger(at) || at <= 0 || at > latestAt) return null;
  return { round, at, value: Number(answer) / 10 ** decimals };
}

function probeRounds(latestRound) {
  const phaseStart = (latestRound >> 64n << 64n) + 1n;
  return [...new Set(probeOffsets.map(offset => {
    const round = latestRound - BigInt(offset);
    return round < phaseStart ? phaseStart : round;
  }))].filter(round => round < latestRound);
}

// An estimated round ID only selects another RPC query. Returned timestamps and values
// always come from getRoundData, including around irregular update intervals.
function sampleRounds(probes, from, to) {
  const rounds = new Set();
  const have = new Set(probes.map(({ round }) => round));
  for (let index = 0; index < oracleSampleCount; index++) {
    const target = from + (to - from) * index / (oracleSampleCount - 1);
    const nextIndex = probes.findIndex(({ at }) => at >= target);
    if (nextIndex <= 0) continue;
    const newer = probes[nextIndex];
    const older = probes[nextIndex - 1];
    if (older.at === newer.at || older.round >= newer.round) continue;
    const fraction = (target - older.at) / (newer.at - older.at);
    const round = older.round + BigInt(Math.round(Number(newer.round - older.round) * fraction));
    if (!have.has(round)) rounds.add(round);
  }
  return [...rounds];
}

async function oraclePoints(quote, requestedFrom, requestedTo) {
  const reference = quote.reference;
  if (!endpoints[reference.chainId] || !/^0x[\da-f]{40}$/i.test(reference.contract) ||
      !/^\d{1,25}$/.test(reference.roundId)) return quote.points;

  const currentRound = BigInt(reference.roundId);
  if (currentRound <= 0n || currentRound >= (1n << 80n) || !BigInt.asUintN(64, currentRound)) {
    return quote.points;
  }

  const current = { round: currentRound, at: quote.observation?.observedAt, value: quote.value };
  if (!Number.isFinite(current.at) || !Number.isFinite(current.value)) return quote.points;

  const rounds = probeRounds(current.round);
  const requests = [call(reference.contract, "decimals", decimalsSelector),
    ...rounds.map(round => roundCall(reference.contract, round))];

  for (const endpoint of endpoints[reference.chainId]) {
    const response = await rpc(endpoint, requests).catch(() => null);
    const precision = response?.get("decimals");
    if (typeof precision !== "string" || !/^0x[\da-f]{64}$/i.test(precision)) continue;
    const decimals = Number(BigInt(precision));
    if (decimals > 36) continue;
    const probes = rounds.map(round => readRound(round, response.get(String(round)), current.at, decimals))
      .filter(Boolean).concat(current).sort((first, second) => first.at - second.at);
    if (probes.length < 2) continue;

    const end = Math.min(current.at, requestedTo);
    const sampled = end > requestedFrom ? sampleRounds(probes, requestedFrom, end) : [];
    const history = sampled.length ? await rpc(endpoint,
      sampled.map(round => roundCall(reference.contract, round))).catch(() => new Map()) : new Map();
    return [...quote.points, ...probes,
      ...sampled.map(round => readRound(round, history.get(String(round)), current.at, decimals)).filter(Boolean)];
  }
  return quote.points;
}

export async function queryMarketHistory(id, range, quote, now = Date.now()) {
  if (!Object.hasOwn(historyRanges, range)) throw new RangeError("Unsupported history range");
  const requestedFrom = now - historyRanges[range];
  const coverage = { requestedFrom, requestedTo: now, observedFrom: null, observedTo: null };
  if (id === tendies.id) {
    const { source, unit, points, complete } = await queryTendiesHistory(requestedFrom, now);
    return historyResult({ id, range, source, unit }, "swap", points, coverage, complete);
  }
  const base = { id, range, unit: quote?.unit ?? (id === "US10Y" ? "%" : null), source: quote?.source ?? null };
  if (quote?.state !== "available" || quote.id !== id) {
    return { ...base, state: "unavailable", kind: null, points: [], coverage };
  }

  const kind = quote.observation?.freshness === "daily" ? "daily" : quote.reference?.roundId ? "oracle" : null;
  const observations = kind === "oracle" ? await oraclePoints(quote, requestedFrom, now) : quote.points;
  const hasStart = observations.some(({ at }) => Number.isFinite(at) && at <= requestedFrom);
  return historyResult(base, kind, observations, coverage, hasStart);
}

function historyResult(base, kind, observations, coverage, complete) {
  const { requestedFrom, requestedTo } = coverage;
  const valid = observations.filter(point => Number.isFinite(point.at) && Number.isFinite(point.value));
  const distinct = new Map(valid.filter(({ at }) => at >= requestedFrom && at <= requestedTo)
    .map(({ at, value }) => [at, { at, value }]));
  const points = [...distinct.values()].sort((first, second) => first.at - second.at);
  coverage.observedFrom = points.at(0)?.at ?? null;
  coverage.observedTo = points.at(-1)?.at ?? null;
  const state = points.length === 0 ? "unavailable" : points.length >= 2 && complete ? "available" : "partial";
  return { ...base, state, kind, points, coverage };
}
