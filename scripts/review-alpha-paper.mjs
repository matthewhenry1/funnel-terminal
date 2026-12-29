import { spawnSync } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { alphaPaperHistory } from "../src/mcp/contracts.js";
import { evaluateAlphaPaper, loadAlphaPaperCohort, paperReviewHalfHourMs, readAlphaPaperProgress } from "../src/onchain/alpha-paper-review.js";

const { values } = parseArgs({ options: {
  origin: { type: "string", default: "https://terminal.matthewhenry.dev" },
  state: { type: "string" },
  replay: { type: "boolean" },
  "half-hour": { type: "boolean" },
  "round-trip-cost-wei": { type: "string" },
} });
const checkedAt = Date.now();
const origin = new URL(values.origin).origin;
const roundTripCostWei = values["round-trip-cost-wei"] ?? null;
if (values["half-hour"] && (!values.state || values.replay)) {
  throw new Error("The half-hour check requires --state and uses retained history.");
}
if (values.replay && !values.state) throw new Error("Historical replay requires a --state directory to remember completed attempts.");

const read = async query => {
  const url = new URL("/api/alpha/paper-history", origin);
  url.search = new URLSearchParams(query);
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("alpha_paper_history_http_" + response.status);
  return alphaPaperHistory.parse(await response.json());
};
async function save(name, value) {
  const target = join(values.state, name);
  const temporary = target + "." + process.pid;
  await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  await rename(temporary, target);
}

async function runHalfHourCheck() {
  const name = "latest-paper-half-hour.json";
  let previous = null;
  try {
    const stored = JSON.parse(await readFile(join(values.state, name), "utf8"));
    if (stored.origin === origin && Number.isSafeInteger(stored.checkedAt) && stored.checkedAt <= checkedAt) previous = stored;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const slot = ms => Math.floor(ms / paperReviewHalfHourMs);
  if (previous && slot(previous.checkedAt) === slot(checkedAt)) return;
  const progress = await readAlphaPaperProgress(read, { now: checkedAt, previous, roundTripCostWei });
  await save(name, { origin, ...progress });
  console.log(JSON.stringify({
    checkedAt: new Date(checkedAt).toISOString(), retainedWindowCovered: progress.retainedWindowCovered,
    newPublications: progress.newPublications.length, changedPublications: progress.changedPublications.length,
    awaitingOneHour: progress.awaitingOneHour, awaitingOffPageRefresh: progress.awaitingOffPageRefresh, measuredOneHour: progress.oneHour.measured, profitableOneHour: progress.oneHour.wins,
  }));
}

if (values.state) await mkdir(values.state, { recursive: true, mode: 0o700 });
if (values["half-hour"]) {
  await runHalfHourCheck();
} else {
  await runDailyReview();
}

async function runDailyReview() {
  const { since, pages, complete, rows } = await loadAlphaPaperCohort(read, { now: checkedAt });
  const evaluation = evaluateAlphaPaper(rows, { now: checkedAt, roundTripCostWei });
  const utcDay = new Date(checkedAt).toISOString().slice(0, 10);
  let historicalControl = null;
  if (values.state) {
    const historyFile = join(values.state, "controls.json");
    let archive = {};
    try {
      archive = JSON.parse(await readFile(historyFile, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const next = evaluation.archiveCandidates.find(item => {
      const previous = archive[item.cursor];
      return !previous || (previous.transient && previous.day !== utcDay);
    });
    let reserved = false;
    if (values.replay && next) {
      try {
        await writeFile(join(values.state, "replay-" + utcDay + ".lock"), String(next.cursor),
          { flag: "wx", mode: 0o600 });
        reserved = true;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
    if (reserved) {
      const { cursor } = next;
      // Persist the day’s reservation before contacting the archive provider.
      archive[cursor] = { day: utcDay, transient: true, result: { cursor, status: "unmeasured", reason: "attempt_interrupted" } };
      await save("controls.json", archive);
      const script = fileURLToPath(new URL("./probe-alpha-paper-pair.mjs", import.meta.url));
      const child = spawnSync(process.execPath, [script, String(cursor), origin], { encoding: "utf8", timeout: 45_000 });
      let result = archive[cursor].result;
      try {
        const parsed = JSON.parse(child.stdout);
        if (parsed?.cursor === cursor && typeof parsed.status === "string") result = parsed;
      } catch {
        // The reserved day still counts if the provider or subprocess times out.
      }
      const transient = ["attempt_interrupted", "exit_not_finalized", "rpc_rate_limited", "rpc_unavailable",
        "rpc_incomplete", "catalog_coverage_incomplete", "journal_coverage_incomplete"].includes(result.reason) ||
        /_http_(429|5\d\d)$/.test(result.reason ?? "") ||
        [result.signal, result.control].some(pool => pool?.entry?.status === "quote_unavailable" || pool?.exit?.status === "quote_unavailable");
      archive[cursor] = { day: utcDay, transient, result };
      await save("controls.json", archive);
    }
    const current = new Set(evaluation.archiveCandidates.map(sample => sample.cursor));
    const controls = Object.entries(archive).filter(([cursor]) => current.has(Number(cursor))).map(([, attempt]) => attempt.result);
    historicalControl = {
      basis: "historical_same_pool_quotes",
      attempted: controls.length, pairsMeasured: controls.filter(control => control.status === "measured").length,
      controls,
    };
  }
  const report = { checkedAt, origin, window: { since, pages, complete }, ...evaluation, historicalControl };
  if (values.state) {
    await save("latest-paper-review.json", report);
    await save(utcDay + ".json", report);
  }
  const primary = report.wholeCohort.primary;
  console.log(JSON.stringify({
    checkedAt: new Date(checkedAt).toISOString(), pages, complete,
    last24Hours: report.last24Hours, last7Days: report.wholeCohort, strategies: report.strategies,
    afterAssumedCosts: primary.afterAssumedCosts, archiveCandidates: report.archiveCandidates,
    historicalControl: historicalControl && { attempted: historicalControl.attempted, pairsMeasured: historicalControl.pairsMeasured },
  }, null, 2));
}
