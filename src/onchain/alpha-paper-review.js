import { paperQuoteDelayMs, paperQuoteHorizons, paperQuoteInputWei } from "./alpha-paper-quotes.js";

export const paperReviewHalfHourMs = 30 * 60_000;
export const paperReviewDayMs = 86_400_000;
export const paperReviewPageLimit = 4;
const primaryMinutes = 60;
const input = BigInt(paperQuoteInputWei);

function entryState(row) {
  if (row.correctedAt !== null || row.sampleState === "corrected" || row.outcome?.correctedAt != null) return "corrected";
  if (!row.outcome) return row.sampleState === "outside_sample_retention" ? "aged_out" : "not_sampled";
  if (row.outcome.poolId !== row.poolId || row.outcome.cursor !== row.cursor ||
      row.outcome.publishedAt !== row.publishedAt || row.outcome.inWei !== paperQuoteInputWei) return "mismatched_sample";
  const entry = row.outcome.observations.find(quote => quote.minutes === 0);
  if (!entry) return "unavailable";
  if (entry.state === "orphaned") return "orphaned";
  if (entry.state === "provisional" || entry.finality === "provisional") return "provisional";
  if (entry.state === "finalized" && entry.amountOut) {
    return BigInt(entry.reverseQuote?.amountOut ?? "0") > 0n ? "two_sided" : "legacy_entry_without_sell_check";
  }
  if (entry.reason === "entry_exit_insufficient_liquidity" || entry.reason === "insufficient_pool_liquidity") {
    return "blocked_by_liquidity";
  }
  return entry.state === "unavailable" && entry.reason === "entry_exit_quote_unavailable" ? "sell_quote_unavailable" : entry.state;
}

function exitResult(row, entry, minutes, now, roundTripCost) {
  const dueAt = row.publishedAt + paperQuoteDelayMs + minutes * 60_000;
  const observation = row.outcome?.observations.find(quote => quote.minutes === minutes);
  if (entry !== "two_sided") return { minutes, dueAt, state: "no_two_sided_entry", quotePnlWei: null };
  const status = row.exits.find(exit => exit.minutes === minutes)?.status;
  if (now < dueAt) return { minutes, dueAt, state: "not_due", quotePnlWei: null };
  if (status !== "quoted" || observation?.state !== "finalized" || !observation.amountOut ||
      observation.dueAt !== dueAt) return { minutes, dueAt, state: status === "quoted" ? "unavailable" : status ?? "unavailable", quotePnlWei: null };
  const gross = BigInt(observation.amountOut) - input;
  const costed = roundTripCost === null ? null : gross - roundTripCost;
  return { minutes, dueAt, state: "measured", quotePnlWei: gross.toString(),
    quoteProfitable: gross > 0n, breakEvenCostWei: gross > 0n ? gross.toString() : null,
    paperPnlAfterAssumedCostsWei: costed?.toString() ?? null, paperProfitableAfterAssumedCosts: costed === null ? null : costed > 0n };
}

function counts(values) {
  const totals = {};
  for (const value of values) totals[value] = (totals[value] ?? 0) + 1;
  return totals;
}

function summarizeHorizon(decisions, minutes, now) {
  const outcomes = decisions.map(decision => decision.exits.find(exit => exit.minutes === minutes));
  const matured = outcomes.filter(exit => exit.dueAt <= now).length;
  const measured = outcomes.filter(exit => exit.state === "measured");
  const wins = measured.filter(exit => exit.quoteProfitable).length;
  const pnl = measured.reduce((sum, exit) => sum + BigInt(exit.quotePnlWei), 0n);
  const costed = measured.filter(exit => exit.paperPnlAfterAssumedCostsWei !== null);
  return { minutes, matured, measured: measured.length, wins, verifiedFlat: measured.filter(exit => exit.quotePnlWei === "0").length,
    measuredWinRate: measured.length ? wins / measured.length : null,
    totalMeasuredQuotePnlWei: measured.length ? pnl.toString() : null,
    meanMeasuredQuoteReturnPercent: measured.length ? Number(pnl) / Number(input * BigInt(measured.length)) * 100 : null,
    afterAssumedCosts: costed.length ? { measured: costed.length, wins: costed.filter(exit => exit.paperProfitableAfterAssumedCosts).length,
      totalPnlWei: costed.reduce((sum, exit) => sum + BigInt(exit.paperPnlAfterAssumedCostsWei), 0n).toString() } : null,
    states: counts(outcomes.map(exit => exit.state)) };
}

export function evaluateAlphaPaper(rows, { now, roundTripCostWei = null }) {
  if (!Number.isSafeInteger(now) || now <= 0 || (roundTripCostWei !== null && (typeof roundTripCostWei !== "string" || !/^\d+$/.test(roundTripCostWei)))) {
    throw new Error("invalid_paper_review_options");
  }
  const cost = roundTripCostWei === null ? null : BigInt(roundTripCostWei);
  const decisions = rows.map(row => {
    const state = entryState(row);
    const primary = row.outcome?.observations.find(quote => quote.minutes === primaryMinutes);
    const entry = row.outcome?.observations.find(quote => quote.minutes === 0);
    const archiveReady = state === "two_sided" && Boolean(entry?.blockHash && primary?.blockHash) &&
      ["finalized", "unavailable"].includes(primary.state) &&
      (primary.state === "finalized" || primary.finality === "finalized") && primary.block > entry.block;
    return { cursor: row.cursor, symbol: row.identity.symbol ?? row.identity.name, id: row.id, poolId: row.poolId,
      signal: row.signal, publishedAt: row.publishedAt, evidenceLagMs: row.publishedAt - row.windowThroughAt,
      entryState: state, entryOffsetMs: entry?.blockAt == null ? null : entry.blockAt - row.publishedAt,
      archiveReady, exits: paperQuoteHorizons.slice(1).map(minutes => exitResult(row, state, minutes, now, cost)) };
  });
  const summarize = selected => {
    const offsets = selected.flatMap(row => row.entryOffsetMs === null ? [] : [row.entryOffsetMs]);
    return { publications: selected.length, distinctPools: new Set(selected.map(row => row.poolId)).size,
      entryStates: counts(selected.map(row => row.entryState)),
      observedEntrySecondsFromPublication: offsets.length ? {
        count: offsets.length, earliest: Math.min(...offsets) / 1000, latest: Math.max(...offsets) / 1000,
      } : null,
      primary: summarizeHorizon(selected, primaryMinutes, now) };
  };
  const strategies = Object.fromEntries([...new Set(decisions.map(row => row.signal))].sort().map(signal =>
    [signal, summarize(decisions.filter(row => row.signal === signal))]));
  return { inputWei: paperQuoteInputWei, quoteUnit: "ETH", primaryMinutes, entryDelayMs: paperQuoteDelayMs,
    roundTripCostWei, wholeCohort: summarize(decisions),
    last24Hours: summarize(decisions.filter(row => row.publishedAt >= now - paperReviewDayMs)),
    strategies, horizons: paperQuoteHorizons.slice(1).map(minutes => summarizeHorizon(decisions, minutes, now)),
    archiveCandidates: decisions.filter(row => row.archiveReady).map(({ cursor, symbol }) => ({ cursor, symbol })),
    decisions };
}

function awaitingPrimary(row) {
  return ["not_due", "pending", "provisional"].includes(row.oneHour.state) ||
    ["pending", "provisional"].includes(row.entryState);
}

export async function readAlphaPaperProgress(read, options) {
  const { now, previous } = options;
  const latest = await loadAlphaPaperCohort(read, { now, maxPages: 1 });
  const onPage = new Set(latest.rows.map(row => row.cursor));
  const offPage = (previous?.publications ?? []).filter(row =>
    row.publishedAt >= latest.since && !onPage.has(row.cursor) && awaitingPrimary(row));
  const due = offPage.filter(row => row.oneHour.dueAt <= now)
    .toSorted((a, b) => (a.lastCheckedAt ?? previous.checkedAt) - (b.lastCheckedAt ?? previous.checkedAt) || a.cursor - b.cursor)[0];
  let followUp = null;
  if (due) {
    const args = { limit: 1, before: due.cursor + 1 };
    const page = await read(args).catch(() => null);
    followUp = {
      cursor: due.cursor,
      row: page?.state === "available" ? page.rows.find(row => row.cursor === due.cursor) : null,
    };
  }
  return checkAlphaPaperProgress(latest, { ...options, offPage, followUp });
}

export function checkAlphaPaperProgress(cohort, { now, previous = null, roundTripCostWei = null, offPage = [], followUp = null }) {
  const { decisions, primaryMinutes, inputWei, quoteUnit, entryDelayMs, wholeCohort } =
    evaluateAlphaPaper(followUp?.row ? [...cohort.rows, followUp.row] : cohort.rows, { now, roundTripCostWei });
  const since = previous?.checkedAt ?? now - paperReviewHalfHourMs;
  const prior = new Map((previous?.publications ?? []).map(row => [row.cursor, row]));
  const publications = decisions.map(({ cursor, symbol, id, poolId, signal, publishedAt, entryState, entryOffsetMs, exits }) => ({
    cursor, symbol, id, poolId, signal, publishedAt, entryState, entryOffsetMs, lastCheckedAt: now,
    oneHour: exits.find(exit => exit.minutes === primaryMinutes),
  }));
  const oldest = cohort.rows.at(-1)?.publishedAt ?? null;
  const changes = publications.filter(row => {
    const old = prior.get(row.cursor);
    return old && (old.entryState !== row.entryState || old.oneHour.state !== row.oneHour.state ||
      old.oneHour.quotePnlWei !== row.oneHour.quotePnlWei ||
      old.oneHour.paperPnlAfterAssumedCostsWei !== row.oneHour.paperPnlAfterAssumedCostsWei);
  });
  const carried = offPage.filter(row => row.cursor !== followUp?.row?.cursor)
    .map(row => row.cursor === followUp?.cursor ? { ...row, lastCheckedAt: now } : row);
  return {
    checkedAt: now, previousCheckedAt: previous?.checkedAt ?? null, since, quoteUnit, inputWei, entryDelayMs,
    primaryMinutes, roundTripCostWei, retainedWindowCovered: cohort.complete || (oldest !== null && oldest <= since),
    newPublications: publications.filter(row => row.publishedAt > since),
    changedPublications: changes,
    awaitingOneHour: publications.filter(awaitingPrimary).length + carried.length,
    awaitingOffPageRefresh: carried.length,
    olderExitCheck: followUp && { cursor: followUp.cursor, found: Boolean(followUp.row) },
    oneHour: wholeCohort.primary, publications: [...publications, ...carried],
  };
}

export async function loadAlphaPaperCohort(read, { now, maxPages = paperReviewPageLimit }) {
  const since = now - 7 * paperReviewDayMs;
  let before;
  let pages = 0;
  const rows = [];
  while (pages < maxPages) {
    const page = await read({ limit: 25, ...(before === undefined ? {} : { before }) });
    pages++;
    if (page.state !== "available") throw new Error("alpha_paper_history_unavailable");
    if (page.rows.some((row, index) => row.cursor >= (index ? page.rows[index - 1].cursor : before ?? Infinity))) {
      throw new Error("alpha_paper_cursor_order_invalid");
    }
    rows.push(...page.rows.filter(row => row.publishedAt >= since && row.publishedAt <= now));
    if (page.nextBefore === null || page.rows.some(row => row.publishedAt < since)) return { since, pages, complete: true, rows };
    if (!page.rows.length || page.nextBefore !== page.rows.at(-1).cursor) throw new Error("alpha_paper_cursor_invalid");
    before = page.nextBefore;
  }
  return { since, pages, complete: false, rows };
}
