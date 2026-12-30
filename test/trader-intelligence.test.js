import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { AlphaCollector } from "../src/events/alpha-collector.js";
import worker from "../src/index.js";
import { day, traderQueries, walletId } from "../src/research/traders/contract.js";
import { robinhoodTransferEvidence } from "../src/research/traders/providers.js";
import { scheduledTraderLane } from "../src/research/traders/readings.js";
import { erc20Transfer } from "../src/onchain/robinhood-activity.js";

const address = index => "0x" + String(index).padStart(40, "0");
const origin = "https://terminal.test";

function sqliteHarness(t) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0002_alpha_traders.sql", import.meta.url), "utf8"));
  t.after(() => db.close());
  const storage = {
    sql: { exec(text, ...args) {
      const stmt = db.prepare(text);
      if (/^\s*(SELECT|PRAGMA)/.test(text)) return { toArray: () => stmt.all(...args) };
      const result = stmt.run(...args);
      return { rowsWritten: Number(result.changes) };
    } },
    transactionSync(fn) {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
  const readModel = {
    reads: 0, fail: false,
    prepare(text) {
      return { bind: (...params) => ({
        run: async () => {
          if (readModel.fail) throw new Error("D1 temporarily unavailable");
          return db.prepare(text).run(...params);
        },
        all: async () => {
          readModel.reads++;
          return { results: db.prepare(text).all(...params) };
        },
      }) };
    },
  };
  return { db, storage, readModel };
}

test("retained trader reads share one projection and replay immutable, deduplicated fills", async t => {
  const { db, storage, readModel } = sqliteHarness(t);
  const now = Date.UTC(2026, 11, 30, 3, 25);
  let clock = now;
  t.mock.method(Date, "now", () => clock);
  let code = 200;
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    calls++;
    assert.equal(options.redirect, "manual");
    if (code !== 200) return new Response(null, { status: code, headers: { "Retry-After": "86400" } });
    const { type, user } = JSON.parse(options.body);
    if (type === "portfolio") return Response.json([["month", { pnlHistory: [[now, user === address(1) ? "110" : "90"]] }]]);
    if (type === "clearinghouseState") return Response.json({ time: now, assetPositions: [] });
    const fill = { coin: "BTC", px: "102000", sz: "1", dir: "Open Long", side: "B", startPosition: "0",
      time: now - 3000, tid: user === address(1) ? 12 : 23, closedPnl: "0", hash: "0x" + "c".repeat(64) };
    return Response.json([fill, fill]);
  });

  let collectorCalls = 0;
  let collector;
  const env = { ALPHA_BOARD: readModel, TRADER_HYPERLIQUID_WALLETS: address(1) + "," + address(2), ALPHA_COLLECTOR: {
    getByName() { collectorCalls++; return { fetch: (url, options) => collector.fetch(new Request(url, options)) }; },
  } };
  collector = new AlphaCollector({ storage }, env);
  const collect = () => collector.fetch(new Request("https://alpha/collect-traders?lane=hyperliquid", { method: "POST" }));
  await Promise.all([collect(), collect()]);
  assert.equal(calls, 8);
  assert.equal(collector.events({}).events.length, 0);

  const dispatch = (input, init) => worker.fetch(new Request(input, init), env, { waitUntil() {} });
  const client = new Client({ name: "trader-evidence-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { fetch: dispatch }));
  t.after(() => client.close());
  const definitions = (await client.listTools()).tools;
  for (const tool of Object.values(traderQueries)) {
    assert.equal(definitions.find(item => item.name === tool.name)?.annotations?.readOnlyHint, true);
  }
  const browser = (kind, args) => dispatch(origin + "/api/alpha/traders/" + kind + "?" + new URLSearchParams(args)).then(r => r.json());
  const mcp = (name, args, connection = client) => connection.callTool({ name, arguments: args }).then(result => {
    assert.equal(result.isError, undefined, JSON.stringify(result));
    return result.structuredContent;
  });
  for (const [kind, tool] of Object.entries(traderQueries)) {
    const args = ["activity", "positions", "profile"].includes(kind) ? { id: walletId("hyperliquid", address(1)) } : { network: "hyperliquid" };
    const [http, remote] = await Promise.all([browser(kind, args), mcp(tool.name, args)]);
    assert.deepEqual(remote, http);
    assert.ok(tool.output.safeParse(http).success);
  }
  const beforeBoard = readModel.reads;
  const board = await browser("board", { timeframe: "30d" });
  assert.equal(readModel.reads, beforeBoard + 1);
  assert.equal(board.cohorts[0].rows[0].positiveSnapshots, 1);
  assert.equal(board.flows[0].buyWalletCount, 2);
  assert.deepEqual(board.recentActivity.map(event => event.symbol), ["BTC", "BTC"]);
  const tape = await browser("tape", { network: "hyperliquid", side: "buy" });
  assert.deepEqual(tape.activity.map(event => event.id), board.recentActivity.map(event => event.id));
  assert.deepEqual((await browser("tape", { side: "sell" })).activity, []);
  db.exec("UPDATE alpha_trader_readings SET summary = json_remove(summary, '$.recentActivity')");
  assert.deepEqual(await browser("tape", { network: "hyperliquid", side: "buy" }), tape);
  assert.equal(calls, 8);
  assert.equal(collectorCalls, 0);

  const first = await mcp("get_alpha_events", { includeTraders: true, limit: 1 });
  assert.equal(first.events[0].kind, "trader.activity");
  assert.equal(first.events[0].block, null);
  assert.equal(first.hasMore, true);
  await client.close();
  const resumed = new Client({ name: "trader-replay-test", version: "1" });
  await resumed.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { fetch: dispatch }));
  t.after(() => resumed.close());

  clock += 2 * 3_600_000;
  collector = new AlphaCollector({ storage }, env);
  await collect();
  const next = await mcp("get_alpha_events", { includeTraders: true, after: first.nextCursor }, resumed);
  assert.equal(next.events.length, 1);
  assert.notEqual(next.events[0].evidence.id, first.events[0].evidence.id);
  assert.equal(next.hasMore, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM alpha_events").get().count, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM alpha_trader_daily").get().count, 1);

  clock += 2 * 3_600_000;
  code = 429;
  await collect();
  const quota = await browser("top", { network: "hyperliquid" });
  assert.equal(quota.coverage[0].status, "quota_exhausted");
  assert.equal(quota.cohorts[0].rows[0].performance.freshness, "stale");
  assert.equal(quota.cohorts[0].rows[0].performance.observedAt, now);
  const requestCount = calls;
  clock += 2 * 3_600_000;
  await collect();
  assert.equal(calls, requestCount);

  // Projection reads remain available through a collector outage, then expire on the original retrieval time.
  env.ALPHA_COLLECTOR = { getByName: () => { throw new Error("collector offline"); } };
  assert.ok((await browser("top", {})).cohorts.length);
  clock += 31 * day;
  assert.deepEqual((await browser("top", {})).cohorts, []);
});

test("trader lanes are staggered and provider spend stays bounded by the existing cron", () => {
  const env = { ALPHA_BOARD: {}, ALPHA_COLLECTOR: {}, TRADER_DEXTRADING: "1", TRADER_CABALSPY: "1",
    CABALSPY_API_KEY: "free-test", TRADER_SOLANA_TRACKER: "1", SOLANA_TRACKER_API_KEY: "free-test" };
  const counts = {};
  for (let minute = 0; minute < 1440; minute++) {
    const lane = scheduledTraderLane(env, minute);
    if (lane) counts[lane] = (counts[lane] ?? 0) + 1;
  }
  assert.deepEqual(counts, { cabalspy: 4, "dex-robinhood": 6, "dex-solana": 6, "dex-eth": 6, "solana-tracker": 4, hyperliquid: 12 });
  assert.equal(scheduledTraderLane({ ...env, CABALSPY_API_KEY: "demo" }, 2), null);
  assert.notEqual(walletId("eth", address(1)), walletId("robinhood", address(1)));
});

test("Robinhood evidence binds a successful finalized token receipt to the expected wallet and direction", () => {
  const blockHash = "0x" + "a".repeat(64);
  const transaction = "0x" + "b".repeat(64);
  const event = { transaction, traderId: walletId("robinhood", address(1)), assetId: walletId("robinhood", address(2)), side: "buy" };
  const topic = address => "0x" + address.slice(2).padStart(64, "0");
  const receipt = { blockNumber: "0x9", blockHash, transactionHash: transaction, status: "0x1", logs: [{
    address: address(2), topics: [erc20Transfer, topic(address(3)), topic(address(1))], data: "0x3", logIndex: "0x5",
  }] };
  const head = { hash: blockHash, number: "0xa" };
  assert.deepEqual(robinhoodTransferEvidence(event, receipt, head), { block: 9, blockHash, logIndex: 5 });
  assert.equal(robinhoodTransferEvidence({ ...event, side: "sell" }, receipt, head), null);
  assert.equal(robinhoodTransferEvidence(event, receipt, { ...head, number: "0x8" }), null);
  assert.equal(robinhoodTransferEvidence(event, { ...receipt, blockNumber: "invalid" }, head), null);
});
