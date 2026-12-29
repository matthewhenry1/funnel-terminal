import { activityMethod, activityWindowMs } from "./robinhood-activity.js";
import { robinhoodChain } from "./robinhood-launches.js";

export const defaultAlphaCandidateLimit = 15;
export const maxAlphaCandidateLimit = 30;
export const alphaCandidateLookbackMs = 60 * 60_000;
const criteria = { windowMs: activityWindowMs, minCountedBuys: 2, minNetWei: "1000000000000000",
  minGrossGrowthBps: 5000, maxComparisonGapMs: 3 * 60_000 };
const minNet = BigInt(criteria.minNetWei);
const growthDenominator = 10_000n;
const growthNumerator = growthDenominator + BigInt(criteria.minGrossGrowthBps);
const { maxComparisonGapMs } = criteria;
export const alphaCandidateHistoryMs = alphaCandidateLookbackMs + activityWindowMs + maxComparisonGapMs;
const method = "pons_native_eth_buy_flow_v1";
const signalOrder = { accelerating_buy_flow: 0, new_buy_flow: 1, early_buy_flow: 1, net_buying: 2 };

function evidenceWindow(activity) {
  if (activity?.fromAt == null || activity.throughAt == null || activity.observedAt == null ||
      activity.fromBlock == null || activity.throughBlock == null || activity.rpcSource == null) return null;
  const { fromAt, throughAt, observedAt, fromBlock, throughBlock, rpcSource, complete } = activity;
  return { fromAt, throughAt, observedAt, fromBlock, throughBlock, rpcSource, complete };
}

export function emptyAlphaCandidates(reason, limit = defaultAlphaCandidateLimit) {
  return { schemaVersion: 1, method, chain: robinhoodChain, quoteUnit: "ETH", status: "unavailable", reason, criteria,
    limit, lookbackMs: alphaCandidateLookbackMs, poolsReviewed: 0, eligibleCount: 0, currentWindow: null, candidates: [] };
}

function comparableWindow(activity) {
  return activity.status === "observed" && activity.basis === activityMethod && activity.complete &&
    activity.throughAt - activity.fromAt === activityWindowMs && evidenceWindow(activity) !== null;
}

function hasUnambiguousFlow(row) {
  return row && (row.unrankedReason === null || row.unrankedReason === "fewer_than_two_buys" || row.unrankedReason === "no_positive_flow");
}

function grossVolume(row) {
  return BigInt(row.buyWei) + BigInt(row.sellWei);
}

function earlierPoolObservation(latest, row, windows) {
  for (const window of windows) {
    if (window.throughAt > latest.fromAt || window.throughBlock >= latest.fromBlock || latest.fromAt - window.throughAt > maxComparisonGapMs ||
        row.launchedAt > window.fromAt || !comparableWindow(window)) continue;
    const earlier = window.rows.find(item => item.poolId === row.poolId && item.token === row.token);
    if (hasUnambiguousFlow(earlier)) return { window: evidenceWindow(window), grossWei: grossVolume(earlier).toString() };
  }
  return null;
}

function signalFor(row, window, comparison, gross) {
  if (comparison) {
    const earlier = BigInt(comparison.grossWei);
    if (earlier === 0n) return "new_buy_flow";
    if (gross * growthDenominator >= earlier * growthNumerator) return "accelerating_buy_flow";
  }
  return row.launchedAt >= window.fromAt ? "early_buy_flow" : "net_buying";
}

export function alphaCandidates(current, retained, identityFor, now, limit = defaultAlphaCandidateLimit) {
  const response = { ...emptyAlphaCandidates(current.reason, limit), status: current.status, currentWindow: evidenceWindow(current) };
  if (current.status !== "observed") return response;
  if (!comparableWindow(current)) return { ...response, status: "partial", reason: current.reason ?? "incomplete_current_window" };
  const windows = retained.toSorted((left, right) => right.throughBlock - left.throughBlock || right.observedAt - left.observedAt);
  const seenPools = new Set();
  const seenTokens = new Set();
  const candidates = [];
  for (const activity of windows) {
    if (activity.throughAt == null || now - activity.throughAt > alphaCandidateLookbackMs) continue;
    for (const row of activity.rows) {
      if (seenPools.has(row.poolId)) continue;
      seenPools.add(row.poolId);
      if (!comparableWindow(activity) || row.unrankedReason !== null || row.buys < criteria.minCountedBuys || BigInt(row.netWei) < minNet) continue;
      const identity = identityFor(row);
      if (!identity?.name && !identity?.symbol) continue;
      const previous = earlierPoolObservation(activity, row, windows);
      const gross = grossVolume(row);
      candidates.push({ id: row.token, contract: row.contract, poolId: row.poolId, identity, launchedAt: row.launchedAt,
        signal: signalFor(row, activity, previous, gross), window: evidenceWindow(activity), comparison: previous,
        grossWei: gross.toString(), buys: row.buys, sells: row.sells, buyWei: row.buyWei, sellWei: row.sellWei,
        netWei: row.netWei, excluded: row.excluded, swaps: row.swaps });
    }
  }
  candidates.sort((left, right) => {
    const priority = signalOrder[left.signal] - signalOrder[right.signal];
    const window = right.window.throughAt - left.window.throughAt || right.window.throughBlock - left.window.throughBlock ||
      right.window.fromBlock - left.window.fromBlock;
    const flow = BigInt(right.netWei) - BigInt(left.netWei);
    return priority || window || (flow ? (flow > 0n ? 1 : -1) : left.id.localeCompare(right.id));
  });
  const distinct = candidates.filter(item => {
    if (seenTokens.has(item.id)) return false;
    seenTokens.add(item.id);
    return true;
  });
  return { ...response, poolsReviewed: seenPools.size, eligibleCount: distinct.length, candidates: distinct.slice(0, limit) };
}
