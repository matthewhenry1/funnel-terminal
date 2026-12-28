import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { PaperExecutor } from "../src/events/paper-executor.js";
import worker from "../src/index.js";

const origin = "https://terminal.example.test";
const endpoint = new URL("/mcp/execution", origin);
const api = origin + "/api/trade/paper";
const ownerToken = "A".repeat(40);
const otherToken = "B".repeat(40);
const initialTime = Date.UTC(2026, 11, 28, 16);
const pair = { ticker: "NVDA", mode: "fixture" };

function durableState(database) {
  return { storage: {
    sql: { exec(statement, ...args) {
      const query = database.prepare(statement);
      if (query.columns().length) return { toArray: () => query.all(...args) };
      query.run(...args);
      return { toArray: () => [] };
    } },
    transactionSync(callback) {
      database.exec("BEGIN");
      try {
        const result = callback();
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  } };
}

async function harness(t) {
  const dir = await mkdtemp(join(tmpdir(), "terminal-paper-"));
  const instances = new Map();
  const open = name => {
    const database = new DatabaseSync(join(dir, name + ".sqlite"));
    const result = { database, executor: new PaperExecutor(durableState(database)) };
    instances.set(name, result);
    return result;
  };
  const restart = name => {
    instances.get(name)?.database.close();
    open(name);
  };
  t.after(async () => {
    for (const { database } of instances.values()) database.close();
    await rm(dir, { recursive: true });
  });
  let loseAcknowledgement = false;
  const config = {
    PAPER_EXECUTOR_ACCOUNTS: JSON.stringify({ owner: ownerToken, other: otherToken }),
    PAPER_EXECUTOR: { getByName: name => ({ fetch: async (url, init) => {
      const current = instances.get(name) ?? open(name);
      const response = await current.executor.fetch(new Request(url, init));
      if (loseAcknowledgement && new URL(url).pathname === "/submit_paper_swap") {
        loseAcknowledgement = false;
        restart(name);
        throw new Error("Lost acknowledgement after commit");
      }
      return response;
    } }) },
  };
  return {
    loseNextConfirmation: () => { loseAcknowledgement = true; },
    browser: async (operation, args, token = ownerToken, browserOrigin = origin) => {
      const request = new Request(api, { method: "POST", headers: {
        "Content-Type": "application/json", Authorization: "Bearer " + token, Origin: browserOrigin,
      }, body: JSON.stringify({ operation, args }) });
      const response = await worker.fetch(request, config);
      return { status: response.status, record: await response.json() };
    },
    connect: async token => {
      const client = new Client({ name: "paper-exec-test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
      const transport = new StreamableHTTPClientTransport(endpoint, { fetch: (input, init) => {
        const request = new Request(input, init);
        request.headers.set("Authorization", "Bearer " + token);
        return worker.fetch(request, config);
      } });
      await client.connect(transport);
      t.after(() => client.close());
      return client;
    },
  };
}

test("the independent MCP client recovers a paper fill from the browser after lost acknowledgement and SQLite restart", async t => {
  const runtime = await harness(t);
  let now = initialTime;
  t.mock.method(Date, "now", () => now);
  const owner = await runtime.connect(ownerToken);
  const discovered = await owner.listTools();
  assert.deepEqual(discovered.tools.map(tool => tool.name), ["quote_swap", "submit_paper_swap", "get_positions", "get_trade_status"]);
  assert.ok(discovered.tools.every(tool => tool.outputSchema.type === "object"));
  async function mcp(name, args) {
    const result = await owner.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result));
    return result.structuredContent;
  }

  const evidence = { runId: "run:1", eventId: "sec:001", cursor: 3, decisionId: "entry:1", strategyVersion: "fixture-v1", evidenceAt: now - 500 };
  const entryRequest = { ...pair, requestId: "quote:entry:1", direction: "buy", inputUnits: "100000000", evidence };
  const buy = (await runtime.browser("quote_swap", entryRequest)).record;
  assert.deepEqual(buy, await mcp("quote_swap", entryRequest));
  assert.equal(buy.quote.source, "synthetic");
  assert.equal(buy.quote.exit.input.units, buy.quote.output.units);
  assert.equal((await mcp("quote_swap", { ...entryRequest, inputUnits: "200000000" })).error, "idempotency_conflict");

  const confirmation = { quoteId: buy.quote.id, idempotencyKey: "confirm:entry:1" };
  runtime.loseNextConfirmation();
  assert.equal((await runtime.browser("submit_paper_swap", confirmation)).record.error, "executor_unavailable");
  now += 31_000;
  const filled = await mcp("submit_paper_swap", confirmation);
  assert.equal(filled.receipt.state, "filled");
  assert.equal(filled.receipt.recordedAt, initialTime);
  assert.deepEqual(filled.receipt.evidence, evidence);
  assert.deepEqual(filled, (await runtime.browser("get_trade_status", { intentId: filled.receipt.id })).record);
  assert.equal((await mcp("submit_paper_swap", { ...confirmation, idempotencyKey: "confirm:duplicate:1" })).error, "quote_consumed");

  const sale = await mcp("quote_swap", { ...entryRequest, requestId: "quote:exit:1", direction: "sell", inputUnits: filled.receipt.quote.output.units,
    evidence: { ...evidence, decisionId: "exit:1" } });
  const closed = await mcp("submit_paper_swap", { quoteId: sale.quote.id, idempotencyKey: "confirm:exit:1" });
  assert.equal(closed.receipt.state, "filled");
  assert.equal(closed.receipt.balancesAfter.USDG, "999073231");
  assert.equal(closed.receipt.balancesAfter.NVDA, "0");
  assert.equal(closed.receipt.balancesAfter.ETH, "49950000000000000");
  assert.equal((await mcp("submit_paper_swap", { quoteId: sale.quote.id, idempotencyKey: confirmation.idempotencyKey })).error, "idempotency_conflict");
  const positions = await mcp("get_positions", pair);
  assert.deepEqual(positions, (await runtime.browser("get_positions", pair)).record);
  assert.deepEqual(positions.activity.filter(receipt => receipt.state === "filled").map(receipt => receipt.id), [filled.receipt.id, closed.receipt.id]);
  assert.equal((await runtime.browser("get_trade_status", { intentId: filled.receipt.id }, otherToken)).record.error, "not_found");
  assert.equal((await runtime.browser("get_positions", pair, otherToken)).record.balances.USDG, "1000000000");
});

test("expired quotes and unauthenticated requests cannot change a shared paper balance", async t => {
  const runtime = await harness(t);
  let now = initialTime;
  t.mock.method(Date, "now", () => now);
  assert.equal((await runtime.browser("get_positions", pair, "bad")).status, 401);
  assert.equal((await runtime.browser("get_positions", pair, ownerToken, "https://other.example.test")).status, 403);
  assert.equal((await runtime.browser("get_positions", { ...pair, accountId: "other" })).status, 400);
  const expired = (await runtime.browser("quote_swap", { ...pair, requestId: "expiry", direction: "buy", inputUnits: "100000000" })).record.quote;
  now = expired.expiresAt;
  const request = { quoteId: expired.id, idempotencyKey: "expired-confirmation" };
  const result = (await runtime.browser("submit_paper_swap", request)).record;
  assert.equal(result.error, "quote_expired");
  assert.equal(result.receipt.state, "rejected");
  assert.deepEqual(result, (await runtime.browser("submit_paper_swap", request)).record);
  const balances = (await runtime.browser("get_positions", pair)).record.balances;
  assert.equal(balances.USDG, "1000000000");
  assert.equal(balances.NVDA, "0");
});
