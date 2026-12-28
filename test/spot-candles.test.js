import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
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
