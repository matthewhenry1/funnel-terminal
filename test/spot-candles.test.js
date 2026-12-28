import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker, { MarketCollector } from "../src/index.js";
import { TendiesCandles } from "../src/events/tendies-candles.js";
import { loadSpotCandles, spotCandleSeries, spotProvider } from "../src/market/spot-candles.js";

const halfHour = 30 * 60_000;
const now = Date.UTC(2026, 11, 28, 17);

test("Kraken filters the open candle and empty buckets and preserves completed trades", async t => {
  assert.equal(spotProvider({}, "BTC"), null);
  assert.equal(spotProvider({ KRAKEN_MARKET_DATA: "1" }, "BTC"), "kraken");
  const row = (at, trades) => [at / 1000, "10", "12", "9", "11", "10", "25", trades];
  t.mock.method(globalThis, "fetch", async input => {
    const url = new URL(input);
    assert.equal(url.host, "api.kraken.com");
    assert.equal(url.searchParams.get("pair"), "XBTUSD");
    assert.equal(url.searchParams.get("interval"), "30");
    return Response.json({ result: { XXBTZUSD: [row(now - 3 * halfHour, 5), row(now - 2 * halfHour, 0),
      row(now - halfHour, 9), row(now, 10)] } });
  });
  const snapshot = await loadSpotCandles("kraken", "BTC", "30m", null, now);
  const history = spotCandleSeries(snapshot, "kraken", "BTC", "1D", "30m", now + 1000);
  assert.equal(history.coverage.requestedTo, now);
  assert.equal(history.state, "partial");
  assert.deepEqual(history.points.map(item => item.at), [now - 3 * halfHour, now - halfHour]);
});

test("HYPE uses the spot identifier and reports USDC", async t => {
  t.mock.method(globalThis, "fetch", async (_input, options) => {
    assert.equal(JSON.parse(options.body).req.coin, "@107");
    return Response.json([{ s: "@107", i: "30m", t: now - halfHour, o: "10", h: "12",
      l: "9", c: "11", v: "35", n: 4 }]);
  });
  const result = await loadSpotCandles("hyperliquid", "HYPE", "30m", null, now);
  const history = spotCandleSeries(result, "hyperliquid", "HYPE", "1W", "30m", now);
  assert.equal(history.unit, "USDC");
  assert.equal(history.candles[0].close, 11);
});

test("Hyperliquid pilot shares spot candles through the browser and MCP without replacing the USD archive", async t => {
  t.mock.method(Date, "now", () => now);
  const env = { HYPERLIQUID_SPOT_DATA: "1", KRAKEN_MARKET_DATA: "1" };
  const collectors = new Map();
  env.MARKET_COLLECTOR = { getByName(name) {
    if (!collectors.has(name)) {
      const data = new Map();
      const storage = {
        get: async key => data.get(key),
        put: async (key, value) => data.set(key, value),
      };
      collectors.set(name, new MarketCollector({ storage }, env));
    }
    return { fetch: url => collectors.get(name).fetch(new Request(url)) };
  } };
  const origin = "https://terminal.example";
  const handle = (url, init) => worker.fetch(new Request(new URL(url, origin), init), env);
  const fetch = t.mock.method(globalThis, "fetch", async (url, init) => {
    if (new URL(url).hostname === "community-api.coinmetrics.io") {
      return Response.json({ data: [{ asset: "sol", time: "2020-04-10T00:00:00Z", PriceUSD: "0.5" }] });
    }
    assert.equal(url, "https://api.hyperliquid.xyz/info");
    const { type, req } = JSON.parse(init.body);
    assert.equal(type, "candleSnapshot");
    assert.equal(req.coin, "@156");
    const day = 86_400_000;
    const duration = req.interval === "1d" ? day : 300_000;
    assert.ok(["5m", "1d"].includes(req.interval));
    const count = req.interval === "1d" ? 2 : 288;
    const rows = Array.from({ length: count }, (_, index) => ({
      s: req.coin, i: req.interval, t: req.endTime - (count - index) * duration,
      o: "65", h: "66", l: "64", c: "65.5", v: "35.1", n: 4,
    })).filter((_, index) => index !== 20);
    return Response.json(rows);
  });

  assert.equal(spotProvider(env, "SOL"), "hyperliquid");
  const cold = await handle("/api/market-data");
  assert.equal(cold.status, 404);
  assert.deepEqual((await cold.json()).spotHistoryIds, ["BTC", "ETH", "SOL", "HYPE"]);
  const browser = await (await handle("/api/history?id=SOL&range=1D")).json();
  const archive = await (await handle("/api/history?id=SOL&range=ALL")).json();
  const dailyBars = await (await handle("/api/history?id=SOL&range=ALL&interval=1d")).json();
  assert.equal(browser.kind, "candles");
  assert.equal(browser.source, "Hyperliquid spot · USOL/USDC");
  assert.equal(browser.unit, "USDC");
  assert.equal(browser.volumeUnit, "USOL");
  assert.equal(browser.state, "partial");
  assert.equal(browser.coverage.expectedBars, 288);
  assert.equal(browser.coverage.missingBars, 1);
  assert.equal(archive.kind, "daily");
  assert.equal(archive.unit, "USD");
  assert.equal(dailyBars.kind, "candles");
  assert.equal(dailyBars.unit, "USDC");

  const client = new Client({ name: "spot-parity-test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { fetch: handle }));
  t.after(() => client.close());
  const argumentsFor = range => ({ id: "SOL", range });
  const { structuredContent: candles } = await client.callTool({ name: "get_candles", arguments: argumentsFor("1D") });
  for (const key of ["source", "state", "unit", "seriesId", "volumeUnit", "coverage", "candles"]) {
    assert.deepEqual(candles[key], browser[key]);
  }
  const { structuredContent: all } = await client.callTool({ name: "get_history", arguments: argumentsFor("ALL") });
  assert.deepEqual(all.points, archive.points);
  assert.equal(all.unit, "USD");
  const { structuredContent: allCandles } = await client.callTool({ name: "get_candles", arguments: argumentsFor("ALL") });
  assert.deepEqual(allCandles.candles, dailyBars.candles);
  assert.equal(allCandles.unit, "USDC");
  assert.equal(fetch.mock.callCount(), 3);
});

test("Hyperliquid rejects a perpetual symbol returned to a spot candle request", async t => {
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(JSON.parse(options.body).req.coin, "@142");
    return Response.json([{ s: "BTC", i: "30m" }]);
  });
  await assert.rejects(loadSpotCandles("hyperliquid", "BTC", "30m", null, now), /Unexpected Hyperliquid spot market/);
});

test("Tendies candles aggregate ordered swaps and preserve intervals with no swaps", () => {
  const database = new DatabaseSync(":memory:");
  try {
    const sql = { exec: (query, ...params) => {
      const prepared = database.prepare(query);
      if (prepared.columns().length) return { toArray: () => prepared.all(...params).map(row => ({ ...row })) };
      prepared.run(...params);
    }};
    const log = new TendiesCandles({ storage: { sql } });
    sql.exec("INSERT INTO tendies_scan VALUES (1, 100, ?, 200, ?)", now - 86_400_000, now);
    for (const trade of [[121, 2, now - 3 * halfHour + 5200, 4, 2], [121, 1, now - 3 * halfHour + 5200, 6, 3],
      [125, 1, now - halfHour + 9200, 8, 1], [200, 1, now + 1000, 9, 8]]) {
      sql.exec("INSERT INTO tendies_swaps VALUES (?, ?, ?, ?, ?)", ...trade);
    }
    const history = log.series("1D", "30m", now);
    assert.equal(history.unit, "WETH");
    assert.deepEqual(history.candles, [
      { at: now - 3 * halfHour, open: 6, high: 6, low: 4, close: 4, volume: 5 },
      { at: now - halfHour, open: 8, high: 8, low: 8, close: 8, volume: 1 },
    ]);
  } finally {
    database.close();
  }
});
