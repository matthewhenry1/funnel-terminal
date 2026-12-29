import assert from "node:assert/strict";
import test from "node:test";
import { checkAlphaPaperProgress, evaluateAlphaPaper, loadAlphaPaperCohort, paperReviewDayMs, paperReviewHalfHourMs, readAlphaPaperProgress } from "../src/onchain/alpha-paper-review.js";
import { paperExitResults, paperQuoteDelayMs, paperQuoteInputWei } from "../src/onchain/alpha-paper-quotes.js";

const now = 1_798_580_000_000;

function publication(cursor, { hours = 2, signal = "early_buy_flow", poolId = "pool-" + cursor,
  entryState = "finalized", entryReason, reverse = true, exitState = "finalized", exitReason,
  output = "11000000000000000", sampleState = "sampled", correctedAt = null } = {}) {
  const publishedAt = now - hours * 60 * 60_000;
  const entryDue = publishedAt + paperQuoteDelayMs;
  const entry = { minutes: 0, dueAt: entryDue, state: entryState, reason: entryReason,
    ...(entryState !== "missed" ? { block: 10, blockHash: "entry-hash", blockAt: entryDue + 7000, amountOut: "5000" } : {}),
    ...(reverse ? { reverseQuote: { amountOut: "9500000000000000" } } : {}) };
  const exit = { minutes: 60, dueAt: entryDue + 60 * 60_000, state: exitState, reason: exitReason,
    block: 20, blockHash: "exit-hash", ...(output === null ? {} : { amountOut: output }) };
  const outcome = sampleState === "sampled"
    ? { cursor, poolId, publishedAt, inWei: paperQuoteInputWei, correctedAt, observations: [entry, exit] }
    : null;
  return { cursor, id: "asset-" + cursor, poolId, publishedAt, windowThroughAt: publishedAt - 60_000,
    identity: { symbol: "TOKEN" + cursor }, signal, sampleState, correctedAt, outcome, exits: paperExitResults(outcome) };
}

test("paper review preserves the opportunity denominator and counts only finalized two-sided exits as measured", () => {
  const rows = [
    publication(1),
    publication(2, { output: "9000000000000000", signal: "net_buying", poolId: "pool-1" }),
    publication(3, { entryState: "unavailable", entryReason: "entry_exit_insufficient_liquidity" }),
    publication(4, { exitState: "unavailable", exitReason: "insufficient_pool_liquidity", output: null }),
    publication(5, { entryState: "missed" }),
    publication(6, { sampleState: "not_sampled" }),
    publication(7, { reverse: false }),
    publication(8, { sampleState: "corrected", correctedAt: now - 100 }),
    publication(9, { hours: 0.5, exitState: "pending", output: null }),
    publication(10, { hours: 25, output: paperQuoteInputWei }),
    publication(11, { exitState: "provisional", output: null }),
  ];
  const withCosts = evaluateAlphaPaper(rows, { now, roundTripCostWei: "500000000000000" });
  assert.equal(withCosts.wholeCohort.publications, 11);
  assert.equal(withCosts.wholeCohort.distinctPools, 10);
  assert.equal(withCosts.last24Hours.publications, 10);
  assert.deepEqual(withCosts.wholeCohort.observedEntrySecondsFromPublication, { count: 8, earliest: 67, latest: 67 });
  assert.deepEqual(withCosts.wholeCohort.entryStates, { two_sided: 6, blocked_by_liquidity: 1, missed: 1,
    not_sampled: 1, legacy_entry_without_sell_check: 1, corrected: 1 });
  const { primary } = withCosts.wholeCohort;
  assert.equal(primary.matured, 10);
  assert.equal(primary.measured, 3);
  assert.equal(primary.wins, 1);
  assert.equal(primary.verifiedFlat, 1);
  assert.equal(primary.totalMeasuredQuotePnlWei, "0");
  assert.equal(primary.states.illiquid, 1);
  assert.equal(primary.states.not_due, 1);
  assert.equal(primary.states.provisional, 1);
  assert.equal(primary.afterAssumedCosts.totalPnlWei, "-1500000000000000");
  assert.deepEqual(withCosts.archiveCandidates.map(item => item.cursor), [1, 2, 10]);
  assert.equal(withCosts.strategies.net_buying.primary.measured, 1);
  const none = evaluateAlphaPaper([rows[2], rows[5]], { now });
  assert.equal(none.wholeCohort.primary.totalMeasuredQuotePnlWei, null);
  assert.equal(none.wholeCohort.primary.measuredWinRate, null);
});

test("paper review bounds history reads and exposes truncated or invalid cursor coverage", async () => {
  const first = { state: "available", nextBefore: 8, rows: [publication(9), publication(8)] };
  const second = { state: "available", nextBefore: 6, rows: [
    publication(7), publication(6, { hours: 7 * 24 + 1 }),
  ] };
  const requests = [];
  const reader = async query => { requests.push(query); return query.before ? second : first; };
  const report = await loadAlphaPaperCohort(reader, { now });
  assert.deepEqual(requests, [{ limit: 25 }, { limit: 25, before: 8 }]);
  assert.equal(report.since, now - 7 * paperReviewDayMs);
  assert.equal(report.complete, true);
  assert.deepEqual(report.rows.map(row => row.cursor), [9, 8, 7]);
  const truncated = await loadAlphaPaperCohort(reader, { now, maxPages: 1 });
  assert.equal(truncated.complete, false);
  await assert.rejects(loadAlphaPaperCohort(async () => first, { now }), /alpha_paper_cursor_order_invalid/);
  await assert.rejects(loadAlphaPaperCohort(async () => ({ state: "unavailable" }), { now }), /alpha_paper_history_unavailable/);
});


test("half-hour check reports new launches and a later finalized return on an existing publication", () => {
  const before = now - paperReviewHalfHourMs;
  const pending = publication(7, { exitState: "provisional", output: null });
  const previous = checkAlphaPaperProgress({ rows: [pending], complete: true }, { now: before });
  assert.equal(previous.awaitingOneHour, 1);
  const fresh = publication(8, { hours: 0.25, sampleState: "not_sampled" });
  const progress = checkAlphaPaperProgress({ rows: [fresh, publication(7)], complete: false }, { now, previous });
  assert.equal(progress.retainedWindowCovered, true);
  assert.deepEqual(progress.newPublications.map(row => row.cursor), [8]);
  assert.equal(progress.changedPublications[0].oneHour.quoteProfitable, true);
  assert.equal(progress.oneHour.measured, 1);
  assert.equal(progress.awaitingOneHour, 0);
  const partial = checkAlphaPaperProgress({ rows: [fresh], complete: false }, { now, previous });
  assert.equal(partial.retainedWindowCovered, false);
});

test("half-hour follow-up keeps due entries that fell off the newest page and bounds older reads", async () => {
  const before = now - paperReviewHalfHourMs;
  const pending = [publication(7, { exitState: "provisional" }), publication(6, { exitState: "provisional" })];
  const previous = checkAlphaPaperProgress({ rows: pending, complete: true }, { now: before });
  const newest = publication(8, { hours: 0.25, sampleState: "not_sampled" });
  const calls = [];
  const review = await readAlphaPaperProgress(async query => {
    calls.push(query);
    return query.before ? { state: "available", rows: [publication(6)], nextBefore: null } :
      { state: "available", rows: [newest], nextBefore: 8 };
  }, { now, previous });
  assert.deepEqual(calls, [{ limit: 25 }, { limit: 1, before: 7 }]);
  assert.deepEqual(review.olderExitCheck, { cursor: 6, found: true });
  assert.equal(review.changedPublications[0].oneHour.quoteProfitable, true);
  assert.equal(review.awaitingOffPageRefresh, 1);
  assert.ok(review.publications.some(row => row.cursor === 7 && row.lastCheckedAt === before));
  assert.equal(review.retainedWindowCovered, false);
});
