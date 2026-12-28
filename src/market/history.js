import { queryTendiesHistory } from "./tendies-history.js";
import { instruments, liveSources, tendies, treasuryIds } from "./instruments.js";
import { oilQuoteIds, queryOilHistory } from "./macro.js";
import { queryHistoryAnchor, queryTreasuryHistory } from "./sources.js";
import { cryptoArchiveIds, cryptoArchiveLicense, cryptoArchiveSource, queryCryptoArchive } from "./crypto-archive.js";

const day = 86_400_000;

export const historyRanges = { "1D": day, "1W": 7 * day, "1M": 30 * day, ALL: null };

const endpoints = {
  4663: ["https://robinhood.rpc.pinax.network", "https://rpc.mainnet.chain.robinhood.com"],
  56: ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.binance.org"],
  999: ["https://rpc.hyperliquid.xyz/evm"],
};
const roundSelector = "0x9a6fc8f5";
const decimalsSelector = "0x313ce567";
// HyperEVM accepts at most 20 calls per batch.
const oracleSampleCount = 20;
const probeOffsets = [
  1, 2, 3, 4, 8, 16, 24, 32, 48, 64, 96, 128, 256, 512,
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

function probeRounds(latestRound, all) {
  const phaseStart = (latestRound >> 64n << 64n) + 1n;
  const rounds = probeOffsets.map(offset => {
    const round = latestRound - BigInt(offset);
    return round < phaseStart ? phaseStart : round;
  });
  if (all) rounds.push(phaseStart);
  return [...new Set(rounds)].filter(round => round < latestRound);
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
  const fallback = { points: quote.points, complete: false };
  if (!Object.hasOwn(endpoints, reference.chainId) || !/^0x[\da-f]{40}$/i.test(reference.contract) ||
      !/^\d{1,25}$/.test(reference.roundId)) return fallback;

  const currentRound = BigInt(reference.roundId);
  if (currentRound <= 0n || currentRound >= (1n << 80n) || !BigInt.asUintN(64, currentRound)) {
    return fallback;
  }

  const current = { round: currentRound, at: quote.observation?.observedAt, value: quote.value };
  if (!Number.isFinite(current.at) || !Number.isFinite(current.value)) return fallback;

  const rounds = probeRounds(current.round, requestedFrom === null);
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

    const start = requestedFrom ?? probes[0].at;
    const end = Math.min(current.at, requestedTo);
    const sampled = end > start ? sampleRounds(probes, start, end) : [];
    const history = sampled.length ? await rpc(endpoint,
      sampled.map(round => roundCall(reference.contract, round))).catch(() => new Map()) : new Map();
    const extra = sampled.map(round => readRound(round, history.get(String(round)), current.at, decimals)).filter(Boolean);
    return { points: [...quote.points, ...probes, ...extra], complete: extra.length === sampled.length };
  }
  return fallback;
}

export async function queryMarketHistory(id, range, quote, now = Date.now()) {
  if (!Object.hasOwn(historyRanges, range)) throw new RangeError("Unsupported history range");
  const duration = historyRanges[range];
  const requestedFrom = duration === null ? null : now - duration;
  const coverage = { requestedFrom, requestedTo: now, observedFrom: null, observedTo: null };
  if (id === tendies.id) {
    const { source, sourceUrl, unit, points, complete, retainedAt, samplingFrom } = await queryTendiesHistory(requestedFrom, now);
    return historyResult({ id, range, source, sourceUrl, unit, retainedAt }, "swap", points,
      { ...coverage, samplingFrom }, complete);
  }
  const instrument = instruments.find(item => item.id === id);
  const unit = instrument?.unit ?? null;
  if (range === "ALL" && cryptoArchiveIds.includes(id)) {
    const archive = await queryCryptoArchive(id, now).catch(() => null);
    return historyResult({
      id, range, unit, source: cryptoArchiveSource, sourceUrl: "https://github.com/coinmetrics/data",
      license: cryptoArchiveLicense,
    }, "daily", sampleDailyPoints(archive?.points ?? []), coverage, archive?.complete === true);
  }
  if (requestedFrom === null && (treasuryIds.includes(id) || oilQuoteIds.includes(id))) {
    const daily = await (treasuryIds.includes(id) ? queryTreasuryHistory(now, id) : queryOilHistory(id, now)).catch(() => null);
    if (daily?.points.length) {
      const { source, sourceUrl, points, complete } = daily;
      return historyResult({ id, range, unit, source, sourceUrl }, "daily", sampleDailyPoints(points), coverage, complete);
    }
  }
  if (quote === undefined) quote = await queryHistoryAnchor(id);
  const base = { id, range, unit, source: quote?.source ?? (Object.hasOwn(liveSources, id) ? liveSources[id] : null),
    sourceUrl: quote?.sourceUrl };
  if (quote?.state !== "available" || quote.id !== id) {
    return { ...base, state: "unavailable", kind: null, points: [], coverage, emptyReason: "feed" };
  }

  const kind = quote.observation?.freshness === "daily" ? "daily" : quote.reference?.roundId ? "oracle" : null;
  if (kind === "daily" && range === "1D") {
    const latest = quote.points.findLast(point => Number.isFinite(point.at) && Number.isFinite(point.value) && point.at <= now);
    if (latest) {
      return historyResult(base, kind, [latest], {
        ...coverage, requestedFrom: latest.at, requestedTo: Math.min(now, latest.at + day - 1),
      }, !quote.observation.isStale);
    }
  }
  const { points: observations, complete } = kind === "oracle" ? await oraclePoints(quote, requestedFrom, now) :
    { points: quote.points, complete: true };
  const hasStart = requestedFrom !== null && observations.some(({ at }) => Number.isFinite(at) && at <= requestedFrom);
  return historyResult(base, kind, observations, coverage, hasStart && complete && !quote.observation?.isStale,
    kind === "daily" || hasStart ? "range" : "feed");
}

function sampleDailyPoints(observations) {
  const points = observations.toSorted((left, right) => left.at - right.at);
  const limit = 560;
  if (points.length <= limit) return points;
  const result = [points[0]];
  const window = Math.ceil((points.length - 2) / ((limit - 2) / 2));
  for (let offset = 1; offset < points.length - 1; offset += window) {
    const batch = points.slice(offset, Math.min(offset + window, points.length - 1));
    const low = batch.reduce((best, point) => point.value < best.value ? point : best);
    const high = batch.reduce((best, point) => point.value > best.value ? point : best);
    result.push(low, high);
  }
  result.push(points.at(-1));
  return result;
}

function historyResult(base, kind, observations, coverage, complete, emptyReason = "feed") {
  const { requestedFrom, requestedTo } = coverage;
  const valid = observations.filter(point => Number.isFinite(point.at) && Number.isFinite(point.value));
  const distinct = new Map(valid.filter(({ at }) => (requestedFrom === null || at >= requestedFrom) && at <= requestedTo)
    .map(({ at, value }) => [at, { at, value }]));
  const points = [...distinct.values()].sort((first, second) => first.at - second.at);
  coverage.observedFrom = points.at(0)?.at ?? null;
  coverage.observedTo = points.at(-1)?.at ?? null;
  const state = points.length === 0 ? "unavailable" : complete && (points.length >= 2 || kind === "daily") ? "available" : "partial";
  return { ...base, state, kind, points, coverage, ...(points.length ? {} : { emptyReason }) };
}
