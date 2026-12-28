import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker from "../src/index.js";
import { filingsUri } from "../src/events/filing-contract.js";
import { FilingLog } from "../src/events/filing-log.js";
import { snapshotEventBus } from "../src/mcp/events.js";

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

test("scheduled SEC collection survives restart and MCP replays filings and amendments in order", async t => {
  const dir = await mkdtemp(join(tmpdir(), "terminal-filings-"));
  const databasePath = join(dir, "filings.sqlite");
  let database = new DatabaseSync(databasePath);
  t.after(async () => {
    database.close();
    await rm(dir, { recursive: true });
  });

  const now = Date.parse("2026-12-23T20:00:00Z");
  t.mock.method(Date, "now", () => clock);
  let clock = now;
  let appleUnavailable = false;
  let shouldAcknowledge = false;
  const deliveries = [];
  const originals = [["8-K", "0001045810-26-000001", now - 30_000]];
  const apple = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    if (String(input) === "https://agent.example.test/filings") {
      assert.equal(init.headers.Authorization, "Bearer local-test");
      deliveries.push(JSON.parse(init.body));
      return new Response(null, { status: shouldAcknowledge ? 204 : 503 });
    }
    const cik = String(input).match(/CIK(\d+)\.json$/)?.[1];
    assert.ok(["0001045810", "0000320193"].includes(cik));
    const isNvidia = cik === "0001045810";
    if (!isNvidia && appleUnavailable) return new Response(null, { status: 503 });
    const records = [
      ...(isNvidia ? originals : apple),
      ["4", "0001045810-26-000002", now - 300_000],
    ];
    return Response.json({ cik, tickers: [isNvidia ? "NVDA" : "AAPL"], filings: { recent: {
      form: records.map(record => record[0]),
      accessionNumber: records.map(record => record[1]),
      acceptanceDateTime: records.map(record => new Date(record[2]).toISOString()),
      items: records.map(() => "2.02,9.01"),
    } } });
  });

  let log;
  const env = {
    FILING_LOG: { getByName: () => ({ fetch: (url, init) => log.fetch(new Request(url, init)) }) },
    FILING_WEBHOOK_URL: "https://agent.example.test/filings", FILING_WEBHOOK_TOKEN: "local-test",
  };
  log = new FilingLog(durableState(database), env);
  const runCron = () => worker.scheduled({}, env);
  const endpoint = new URL("https://terminal.example.test/mcp");
  const connect = async () => {
    const client = new Client({ name: "filing-test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
    await client.connect(new StreamableHTTPClientTransport(endpoint, {
      fetch: (input, init) => worker.fetch(new Request(input, init), env),
    }));
    return client;
  };
  const call = async (client, name, args) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result.content));
    return result.structuredContent;
  };

  await runCron();
  await runCron();
  const first = await connect();
  const snapshot = await call(first, "get_filing_snapshot", { ids: ["nvda"] });
  assert.equal(snapshot.head, snapshot.events[0].cursor);
  assert.equal(snapshot.events.length, 1);
  assert.deepEqual(snapshot.events[0].itemCodes, ["2.02", "9.01"]);
  assert.equal(JSON.parse((await first.readResource({ uri: filingsUri })).contents[0].text).head, snapshot.head);
  await first.close();

  clock += 120_000;
  originals.push(["8-K/A", "0001045810-26-000003", clock - 2_000]);
  apple.push(["8-K", "0000320193-26-000004", clock - 1_000]);
  await runCron();
  assert.equal(deliveries.length, 1);
  database.close();
  database = new DatabaseSync(databasePath);
  log = new FilingLog(durableState(database), env);
  shouldAcknowledge = true;
  clock += 60_000;
  await runCron();
  assert.equal(deliveries.length, 2);
  assert.deepEqual(deliveries[1], deliveries[0]);
  assert.deepEqual(deliveries[1].events.map(event => event.form), ["8-K/A"]);
  await runCron();
  assert.equal(deliveries.length, 2);

  const resumed = await connect();
  t.after(() => resumed.close());
  const firstPage = await call(resumed, "get_events", { ids: ["NVDA"], limit: 1 });
  assert.equal(firstPage.hasMore, true);
  assert.equal(firstPage.events[0].id, snapshot.events[0].id);
  const next = await call(resumed, "get_events", { ids: ["NVDA"], after: firstPage.nextCursor, limit: 1 });
  assert.equal(next.hasMore, false);
  assert.equal(next.events[0].form, "8-K/A");
  assert.equal(next.events[0].amendsAccession, null);
  assert.equal(next.nextCursor, next.head);
  const pointInTime = await call(resumed, "get_filing_snapshot", { ids: ["NVDA"], asOf: snapshot.nextCursor });
  assert.deepEqual(pointInTime.events, snapshot.events);

  appleUnavailable = true;
  await assert.rejects(runCron, /SEC issuer/);
  const outage = await call(resumed, "get_filing_snapshot", { ids: ["AAPL"] });
  assert.equal(outage.coverage[0].state, "unavailable");
  assert.equal(outage.events.length, 1);
  assert.equal(outage.head, next.head);

  clock += 91 * 86_400_000;
  await assert.rejects(runCron, /SEC issuer/);
  const expired = await call(resumed, "get_events", { after: snapshot.nextCursor });
  assert.equal(expired.state, "cursor_expired");
  assert.equal(expired.earliestCursor, next.head);
  assert.equal(expired.events.length, 0);
});

test("filing notifications follow cursor changes even during a market data outage", { timeout: 2000 }, async () => {
  let head = 0;
  let reads = 0;
  const events = snapshotEventBus({
    marketData: () => { throw new Error("Market source offline"); },
    filingLog: () => {
      reads++;
      return { head, earliestCursor: 0, coverage: [{ instrumentId: "NVDA", state: "available", lastAttemptAt: reads }] };
    },
  }, { pollMs: 5, lifetimeMs: 1000 });
  const received = [];
  const stop = events.subscribe(event => received.push(event));
  try {
    while (reads < 2) await delay(5);
    assert.deepEqual(received, []);
    head++;
    while (reads < 4) await delay(5);
    assert.deepEqual(received, [{ kind: "resource_updated", uri: filingsUri }]);
  } finally {
    stop();
  }
});
