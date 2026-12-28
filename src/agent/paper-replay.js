import { callPaperExecution, paperExecutionAccount } from "../trade/execution.js";

const strategyVersion = "nvda-filing-replay-v1";
const ticker = "NVDA";
const entryUnits = "100000000";
const runKey = "run";
const fixtureNote = "Retained SEC filing with deterministic swap prices. The filing is a replay trigger.";
const nextStep = {
  entry_quote: "entry_fill",
  entry_fill: "exit_quote",
  exit_quote: "exit_fill",
  exit_fill: "complete",
};

function reply(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function runId(cursor) {
  return `${strategyVersion}-${cursor}`;
}

export async function handlePaperReplay(request, env) {
  if (!env.PAPER_REPLAY_AGENT || !env.FILING_LOG) return reply({ error: "paper_replay_unavailable" }, 503);
  const accountId = await paperExecutionAccount(request, env);
  if (!accountId) return reply({ error: "unauthorized" }, 401);

  let id;
  let cursor;
  if (request.method === "POST") {
    try {
      ({ cursor } = await request.json());
    } catch {
      return reply({ error: "invalid_filing_cursor" }, 400);
    }
    if (!Number.isSafeInteger(cursor) || cursor < 1) return reply({ error: "invalid_filing_cursor" }, 400);
    id = runId(cursor);
  } else if (request.method === "GET") {
    id = new URL(request.url).searchParams.get("id");
    if (!/^nvda-filing-replay-v1-[1-9]\d{0,15}$/.test(id ?? "")) return reply({ error: "invalid_run_id" }, 400);
  } else {
    return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  }

  const agent = env.PAPER_REPLAY_AGENT.getByName(JSON.stringify([accountId, id]));
  return agent.fetch("https://paper-replay/run", request.method === "GET" ? undefined : {
    method: "POST", body: JSON.stringify({ cursor, accountId }),
  });
}

export class PaperReplayAgent {
  constructor(state, env) {
    this.storage = state.storage;
    this.env = env;
  }

  async fetch(request) {
    if (request.method === "GET") {
      const run = await this.storage.get(runKey);
      return run ? reply(run.report) : reply({ error: "run_not_found" }, 404);
    }

    const { cursor, accountId } = await request.json();
    let run = await this.storage.get(runKey);
    if (!run) {
      const log = this.env.FILING_LOG.getByName("sec-filings-v1");
      const source = await log.fetch("https://filing-log/read", { method: "POST", body: JSON.stringify({
        mode: "events", ids: [ticker], after: cursor - 1, limit: 1,
      }) });
      if (!source.ok) return reply({ error: "filing_log_unavailable" }, 503);
      const page = await source.json();
      if (page.state !== "ok") return reply({ error: page.state, earliestCursor: page.earliestCursor }, 409);
      const filing = page.events[0];
      if (filing?.cursor !== cursor) return reply({ error: "nvda_filing_not_found" }, 404);

      const id = runId(cursor);
      const startedAt = Date.now();
      run = await this.storage.transaction(async storage => {
        const existing = await storage.get(runKey);
        if (existing) return existing;
        const created = { accountId, report: {
          id, mode: "fixture", simulated: true, state: "running", step: "entry_quote", startedAt,
          strategyVersion, note: fixtureNote, decisionId: `${id}-decision`, traceId: crypto.randomUUID(), filing,
          entry: null, exit: null, error: null, attempts: {}, timeline: [], finishedAt: null,
        } };
        await storage.put(runKey, created);
        await storage.setAlarm(startedAt);
        return created;
      });
    }
    if (run.report.state === "running" && await this.storage.getAlarm() === null) {
      await this.storage.setAlarm(Date.now());
    }
    return reply(run.report, run.report.state === "running" ? 202 : 200);
  }

  async alarm() {
    const run = await this.storage.get(runKey);
    if (!run || run.report.state !== "running") return;
    const { report } = run;
    const { step } = report;
    const [leg, operation] = step.split("_");
    const id = `${report.id}-${leg}`;
    const evidence = {
      runId: report.id, eventId: report.filing.id, cursor: report.filing.cursor,
      decisionId: report.decisionId, strategyVersion, evidenceAt: report.startedAt,
    };
    const startedAt = Date.now();
    report.attempts[step] = (report.attempts[step] ?? 0) + 1;
    await this.storage.put(runKey, run);

    try {
      const result = operation === "quote"
        ? await callPaperExecution(this.env, run.accountId, "quote_swap", {
          ticker, mode: "fixture", direction: leg === "entry" ? "buy" : "sell",
          inputUnits: leg === "entry" ? entryUnits : report.entry.receipt.quote.output.units,
          requestId: id, evidence,
        })
        : await callPaperExecution(this.env, run.accountId, "submit_paper_swap", {
          quoteId: report[leg].quote.id, idempotencyKey: id,
        });
      if (result.error === "executor_unavailable") throw new Error("Paper executor response unavailable");

      report[leg] = { ...report[leg] };
      if (result.quote) report[leg].quote = result.quote;
      if (result.receipt) report[leg].receipt = result.receipt;
      const finishedAt = Date.now();
      const error = result.error ?? null;
      report.timeline.push({ step, startedAt, finishedAt, error });
      report.error = error;
      if (error) {
        report.state = leg === "entry" ? "abstained" : "exit_blocked";
      } else {
        report.step = nextStep[step];
        if (report.step === "complete") report.state = "complete";
      }
      if (report.state !== "running") report.finishedAt = finishedAt;
      await this.storage.transaction(async storage => {
        await storage.put(runKey, run);
        if (report.state === "running") await storage.setAlarm(finishedAt);
      });
      console.info("Paper replay step", { runId: report.id, traceId: report.traceId, step, error, elapsedMs: finishedAt - startedAt });
    } catch (error) {
      console.warn("Paper replay retry", { runId: report.id, traceId: report.traceId, step, attempt: report.attempts[step] });
      throw error;
    }
  }
}
