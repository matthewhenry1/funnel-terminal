import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker from "../src/index.js";
import { MarketCollector } from "../src/events/market-collector.js";
import { alpacaSource } from "../src/market/alpaca.js";

const now = Date.parse("2026-12-28T17:00:00Z");
const cutoff = Date.parse("2026-12-28T16:44:00Z");
const env = {
  ALPACA_API_KEY_ID: "paper-fixture", ALPACA_API_SECRET_KEY: "fixture-secret",
  ALPACA_NEWS_ENABLED: "1",
};
const local = "http://127.0.0.1:5173";
const hosted = "https://terminal.example";

function testStorage(database) {
  const values = new Map();
  return {
    get: async key => Array.isArray(key) ? new Map(key.filter(id => values.has(id)).map(id => [id, values.get(id)])) : values.get(key),
    put: async (key, value) => typeof key === "string" ? values.set(key, value) :
      Object.entries(key).forEach(([id, saved]) => values.set(id, saved)),
    list: async ({ prefix }) => new Map([...values].filter(([key]) => key.startsWith(prefix))),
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
  };
}

test("configured Alpaca data matches across local, hosted browser, and MCP reads", async t => {
  t.mock.method(Date, "now", () => now);
  const instances = new Map();
  const bindings = { ...env, MARKET_COLLECTOR: { getByName(name) {
    if (!instances.has(name)) {
      const database = new DatabaseSync(":memory:");
      t.after(() => database.close());
      const storage = testStorage(database);
      instances.set(name, new MarketCollector({ storage, waitUntil: promise => void promise }, bindings));
    }
    return { fetch: url => instances.get(name).fetch(new Request(url)) };
  }} };
  let upstream = 0;
  t.mock.method(globalThis, "fetch", async (input, init) => {
    upstream++;
    const url = new URL(input);
    if (url.host === "data.sec.gov") {
      return Response.json({ cik: "0001045810", tickers: ["NVDA"], filings: { recent: {
        form: ["8-K"], accessionNumber: ["0001045810-26-000001"],
        acceptanceDateTime: ["2026-12-23T17:00:00Z"],
      } } });
    }
    if (url.host !== "data.alpaca.markets") return new Response(null, { status: 503 });
    assert.equal(init.headers["APCA-API-KEY-ID"], env.ALPACA_API_KEY_ID);
    assert.equal(init.headers["APCA-API-SECRET-KEY"], env.ALPACA_API_SECRET_KEY);
    assert.equal(Date.parse(url.searchParams.get("end")), cutoff);
    if (url.pathname === "/v1beta1/news") {
      assert.equal(url.searchParams.get("include_content"), "false");
      const article = { source: "benzinga", created_at: "2026-12-28T15:30:00Z", updated_at: "2026-12-28T16:00:00Z",
        id: 123, headline: "Sample company report", content: "<p>Article body</p>", symbols: ["NVDA"],
        url: "https://www.benzinga.com/news/sample" };
      return Response.json({ news: [article, { ...article, id: 124, url: "https://news.example.test/story" },
        { ...article, id: 125, source: "fiscal.ai", url: "https://appleosophy.com/2026/example" },
        { ...article, id: 126, source: "fiscal.ai", url: "javascript:alert(1)" }] });
    }
    assert.equal(url.searchParams.get("feed"), "sip");
    assert.equal(url.searchParams.get("adjustment"), "split");
    const bar = (t, c) => ({ t, o: c, h: c + 1, l: c - 1, c, v: 400 });
    if (url.searchParams.get("timeframe") === "1Day") {
      return Response.json({ bars: { NVDA: [
        bar("2026-12-28T05:00:00Z", 108), bar("2026-12-24T05:00:00Z", 104), bar("2026-12-23T05:00:00Z", 100),
      ] } });
    }
    const bars = [bar("2026-12-28T16:40:00Z", 108), bar("2026-12-28T16:35:00Z", 107),
      bar("2026-12-28T16:30:00Z", 106)];
    return Response.json({ bars: { NVDA: bars, SPY: bars } });
  });

  const request = path => worker.fetch(new Request(local + path), bindings);
  const coldHistory = await (await request("/api/history?id=SPY&range=1D")).json();
  assert.equal(coldHistory.emptyReason, "pending_collection");
  assert.equal(upstream, 0);
  const collect = (name, path) => bindings.MARKET_COLLECTOR.getByName(name).fetch("https://collector/" + path);
  await collect("listed-history:SPY:sip:USD:5m:regular:split", "listed-history?id=SPY&range=1D&interval=5m&collect=1");
  await collect("market:alpaca", "market?collect=1");
  const history = await request("/api/history?id=SPY&range=1D");
  assert.equal(history.headers.get("Cache-Control"), "private, no-store");
  const browser = await history.json();
  const hostedHistory = await worker.fetch(new Request(hosted + "/api/history?id=SPY&range=1D"), bindings);
  assert.deepEqual(await hostedHistory.json(), browser);
  assert.equal(browser.source, alpacaSource);
  assert.equal(browser.candles.length, 2);
  assert.equal(browser.candles.at(-1).close, 107);
  const company = await (await request("/api/company-news?id=NVDA")).json();
  await request("/api/market-data");
  const fetchedBeforeMcp = upstream;
  assert.deepEqual(company.items.map(item => item.id), ["benzinga:123", "fiscal-ai:125"]);
  assert.equal(company.items[0].summary, null);
  assert.equal(company.items[0].updatedAt, Date.parse("2026-12-28T16:00:00Z"));

  const client = new Client({ name: "personal-data-test", version: "1.0.0" });
  const endpoint = new URL("/mcp", hosted);
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    fetch: (input, init) => worker.fetch(new Request(input, init), bindings),
  }));
  t.after(() => client.close());
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result.content));
    return result.structuredContent;
  };
  const candles = await call("get_candles", { id: "SPY", range: "1D" });
  assert.deepEqual(candles.candles, browser.candles);
  assert.deepEqual(candles.coverage, browser.coverage);
  const wire = await call("get_news", { instrumentId: "NVDA" });
  assert.deepEqual(wire.items, company.items);
  const alpacaNews = await call("get_news", { instrumentId: "NVDA", publisher: "alpaca" });
  assert.deepEqual(alpacaNews.items.map(item => item.source), ["Benzinga", "Fiscal.ai"]);
  const { quotes: [quote] } = await call("get_quotes", { ids: ["NVDA"] });
  assert.equal(quote.value, 107);
  assert.equal(quote.observation.freshness, "delayed");
  assert.equal(quote.comparisonWindow.to, Date.parse("2026-12-24T18:00:00Z"));
  assert.ok(Math.abs(quote.change - 4) < 1e-8);
  assert.ok(Math.abs(quote.intradayChange.value - (107 / 104 - 1) * 100) < 1e-8);
  const cold = await call("get_candles", { id: "TSLA", range: "1D" });
  assert.equal(cold.emptyReason, "pending_collection");
  assert.equal(upstream, fetchedBeforeMcp);

  for (const id of ["SPY", "AAPL"]) {
    const before = upstream;
    const results = await Promise.all(Array.from({ length: 1000 }, (_, i) => i % 2
      ? call("get_candles", { id, range: "1D" }).then(data => data.candles)
      : request("/api/history?id=" + id + "&range=1D").then(response => response.json()).then(data => data.candles)));
    assert.ok(results.every(result => result.length === (id === "SPY" ? 2 : 0)));
    assert.equal(upstream, before);
  }
});

test("an incomplete Alpaca key pair falls back without contacting Alpaca", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    assert.notEqual(new URL(url).hostname, "data.alpaca.markets");
    return new Response(null, { status: 503 });
  });
  const response = await worker.fetch(new Request(hosted + "/api/history?id=NVDA&range=1D"), { ...env, ALPACA_API_SECRET_KEY: undefined });
  assert.notEqual((await response.json()).source, alpacaSource);
});

test("stored bars retain corrections, enforce session hours and survive a collector restart", async t => {
  const { ListedHistory } = await import("../src/events/listed-history.js");
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const storage = testStorage(db);
  let clock = Date.parse("2026-12-24T18:17:00Z");
  const initial = clock;
  t.mock.method(Date, "now", () => clock);
  let revision = 100;
  let failure = 0;
  const starts = [];
  t.mock.method(globalThis, "fetch", async input => {
    const url = new URL(input);
    starts.push(Date.parse(url.searchParams.get("start")));
    if (failure === 408) throw new DOMException("fixture timeout", "TimeoutError");
    if (failure) return new Response(null, { status: failure });
    const prices = [
      ["2026-12-24T14:00:00Z", 110], ["2026-12-24T14:30:00Z", revision],
      ["2026-12-24T17:55:00Z", 99], ["2026-12-24T18:00:00Z", 120],
      ["2026-12-25T14:30:00Z", 130],
    ];
    return Response.json({ bars: { NVDA: prices.map(([t, c]) => ({ t, o: c, h: c + 1, l: c - 1, c, v: 40 })) } });
  });
  let collector = new ListedHistory(storage, env);
  await Promise.all([collector.collect("NVDA", "5m"), collector.collect("NVDA", "5m")]);
  assert.equal(starts.length, 1);
  const first = collector.read("NVDA", "1D", "5m");
  assert.equal(first.coverage.expectedBars, 42);
  assert.equal(first.coverage.missingBars, 40);
  assert.equal(first.candles.length, 2);
  assert.equal(first.candles.at(-1).closeAt, Date.parse("2026-12-24T18:00:00Z"));
  assert.equal(first.candles[0].receivedAt, initial);
  assert.equal(first.emptyReason, "missing_bars");

  clock = Date.parse("2026-12-28T14:55:00Z");
  revision = 105;
  collector = new ListedHistory(storage, env);
  await collector.collect("NVDA", "5m");
  const current = collector.read("NVDA", "1W", "5m");
  assert.equal(current.candles[0].close, 105);
  assert.equal(current.candles[0].receivedAt, clock);
  assert.equal(current.candles[1].receivedAt, initial);
  assert.deepEqual(collector.read("NVDA", "1D", "5m", initial).candles, first.candles);
  assert.equal(collector.read("NVDA", "1D", "5m", initial - 1).emptyReason, "as_of_outside_retention");

  clock += 4 * 60_000;
  failure = 429;
  await collector.collect("NVDA", "5m");
  assert.ok(starts.at(-1) > starts[0]);
  const limited = collector.read("NVDA", "1W", "5m");
  assert.equal(limited.emptyReason, "rate_limited");
  assert.deepEqual(limited.candles, current.candles);
  assert.equal(limited.coverage.nextUpdateAt, clock + 5 * 60_000);
  clock = limited.coverage.nextUpdateAt + 1;
  failure = 408;
  await collector.collect("NVDA", "5m");
  assert.equal(collector.read("NVDA", "1W", "5m").emptyReason, "provider_timeout");
});
