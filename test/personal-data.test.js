import assert from "node:assert/strict";
import test from "node:test";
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

test("configured Alpaca data matches across local, hosted browser, and MCP reads", async t => {
  t.mock.method(Date, "now", () => now);
  const instances = new Map();
  const bindings = { ...env, MARKET_COLLECTOR: { getByName(name) {
    if (!instances.has(name)) {
      const values = new Map();
      const storage = {
        get: async key => Array.isArray(key) ? new Map(key.flatMap(id => values.has(id) ? [[id, values.get(id)]] : [])) : values.get(key),
        put: async (key, value) => values.set(key, value),
      };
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
  assert.equal(cold.reason, "ohlc_feed_unavailable");
  assert.equal(upstream, fetchedBeforeMcp);
});

test("an incomplete Alpaca key pair falls back without contacting Alpaca", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    assert.notEqual(new URL(url).hostname, "data.alpaca.markets");
    return new Response(null, { status: 503 });
  });
  const response = await worker.fetch(new Request(hosted + "/api/history?id=NVDA&range=1D"), { ...env, ALPACA_API_SECRET_KEY: undefined });
  assert.notEqual((await response.json()).source, alpacaSource);
});
