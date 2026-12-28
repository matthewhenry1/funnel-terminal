import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker, { FilingLog, PaperExecutor, PaperReplayAgent } from "../src/index.js";

const origin = "https://terminal.example.test";
const operator = "test_operator_token_for_paper_only_01";
const other = "test_another_account_for_paper_only_02";

function sqliteStorage(db) {
  return {
    sql: { exec(statement, ...args) {
      const query = db.prepare(statement);
      if (query.columns().length) return { toArray: () => query.all(...args) };
      query.run(...args);
      return { toArray: () => [] };
    } },
    transactionSync(callback) {
      db.exec("BEGIN");
      try {
        const result = callback();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function alarmStorage() {
  let value;
  let alarm;
  return {
    get: async () => structuredClone(value),
    put: async (_key, incoming) => { value = structuredClone(incoming); },
    getAlarm: async () => alarm ?? null,
    setAlarm: async at => { alarm = at; },
    transaction(callback) { return callback(this); },
  };
}

test("a closed-browser filing replay recovers a committed paper fill and reconciles over HTTP and MCP", async t => {
  const executorDb = new DatabaseSync(":memory:");
  const filingDb = new DatabaseSync(":memory:");
  t.after(() => { executorDb.close(); filingDb.close(); });
  let executor = new PaperExecutor({ storage: sqliteStorage(executorDb) });
  const agents = new Map();
  let failAfterFirstCommit = true;
  const bind = service => ({ fetch: (url, init) => service.fetch(new Request(url, init)) });
  const env = {
    PAPER_EXECUTOR_ACCOUNTS: JSON.stringify({ operator, other }),
    FILING_LOG: { getByName: () => bind(log) },
    PAPER_EXECUTOR: { getByName(account) {
      assert.equal(account, "operator");
      return { async fetch(url, init) {
        const response = await executor.fetch(new Request(url, init));
        if (url.endsWith("/submit_paper_swap") && failAfterFirstCommit) {
          failAfterFirstCommit = false;
          assert.equal((await response.json()).receipt.state, "filled");
          throw new Error("test response lost after commit");
        }
        return response;
      } };
    } },
    PAPER_REPLAY_AGENT: { getByName(name) {
      if (!agents.has(name)) agents.set(name, alarmStorage());
      return bind(new PaperReplayAgent({ storage: agents.get(name) }, env));
    } },
  };
  const log = new FilingLog({ storage: sqliteStorage(filingDb) }, env);
  const receivedAt = Date.now() - 2000;
  const filing = { id: "sec:0001045810-26-000001", instrumentId: "NVDA", topic: "sec.filing",
    schemaVersion: 1, source: "SEC EDGAR", cik: "0001045810", accession: "0001045810-26-000001",
    form: "8-K", publishedAt: receivedAt - 60_000, receivedAt, itemCodes: ["2.02"],
    sourceUrl: "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000001/", amendsAccession: null };
  log.commit([{ instrumentId: "NVDA", receivedAt, filings: [filing] }], receivedAt);

  const call = (path, body, token = operator) => worker.fetch(new Request(origin + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
  const start = await call("/api/trade/paper-runs", { cursor: 1 });
  assert.equal(start.status, 202);
  const { id } = await start.json();
  const storage = agents.get(JSON.stringify(["operator", id]));
  assert.ok(await storage.getAlarm());

  let agent = new PaperReplayAgent({ storage }, env);
  await agent.alarm();
  await assert.rejects(agent.alarm(), /response unavailable/);
  executor = new PaperExecutor({ storage: sqliteStorage(executorDb) });
  agent = new PaperReplayAgent({ storage }, env);
  await agent.alarm();
  await agent.alarm();
  await agent.alarm();

  const report = await (await call(`/api/trade/paper-runs?id=${id}`)).json();
  assert.equal(report.state, "complete");
  assert.equal(report.filing.id, filing.id);
  assert.equal(report.attempts.entry_fill, 2);
  assert.equal(report.timeline.length, 4);
  assert.equal(report.exit.receipt.quote.input.units, report.entry.receipt.quote.output.units);
  assert.equal(report.exit.receipt.balancesAfter.NVDA, "0");
  assert.equal(report.exit.receipt.balancesAfter.USDG, "999073231");
  assert.equal((await call(`/api/trade/paper-runs?id=${id}`, undefined, other)).status, 404);
  assert.deepEqual(await (await call("/api/trade/paper-runs", { cursor: 1 })).json(), report);

  const args = { ticker: "NVDA", mode: "fixture" };
  const browser = await (await call("/api/trade/paper", { operation: "get_positions", args })).json();
  assert.deepEqual(browser.activity.map(row => row.id), [report.entry.receipt.id, report.exit.receipt.id]);
  const client = new Client({ name: "paper-replay-test", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp/execution`), {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
    requestInit: { headers: { Authorization: `Bearer ${operator}` } },
  }));
  const positions = await client.callTool({ name: "get_positions", arguments: args });
  assert.deepEqual(positions.structuredContent, browser);
  for (const { receipt } of [report.entry, report.exit]) {
    const status = await client.callTool({ name: "get_trade_status", arguments: { intentId: receipt.id } });
    assert.deepEqual(status.structuredContent.receipt, receipt);
  }
});
