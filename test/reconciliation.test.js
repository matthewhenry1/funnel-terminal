import assert from "node:assert/strict";
import test from "node:test";
import { MarketCollector, shouldRetainHistory } from "../src/events/market-collector.js";
import { NewsDiscoveryLog } from "../src/events/news-discovery-log.js";
import { queryMassiveCandles, queryMassiveQuotes } from "../src/market/massive-equities.js";
import { completedEquitySessions } from "../src/market/us-equity-sessions.js";
import { wireChannel } from "../src/market/wire-channels.js";
import { loadDiscoveryIndex } from "../src/market/news-discovery.js";

function stateForTest() {
  const data = new Map();
  const background = [];
  return { background, storage: {
    get: async key => data.get(key),
    put: async (key, value) => data.set(key, value),
  }, waitUntil: promise => background.push(promise) };
}

test("concurrent history readers share a cold load and stale readers share one background refresh", async t => {
  let now = Date.UTC(2026, 11, 28, 0);
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  let complete;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Promise(resolve => { complete = resolve; });
  });
  const csv = "observation_date,DCOILWTICO\n2026-12-20,80\n2026-12-22,82\n2026-12-23,84";
  const state = stateForTest();
  const collector = new MarketCollector(state, {});
  const read = () => collector.fetch(new Request("https://collector/history?id=WTI&range=1W"));
  const first = Array.from({ length: 12 }, read);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  complete(new Response(csv));
  const responses = await Promise.all(first.map(async response => (await response).json()));
  assert.ok(responses.every(result => result.points.length === 2));
  now += 181_000;
  const stale = await Promise.all(Array.from({ length: 12 }, read));
  assert.equal(calls, 2);
  assert.equal((await stale[0].json()).state, "partial");
  complete(new Response("observation_date,DCOILWTICO\n2026-12-22,82"));
  await Promise.all(state.background);
  const retained = await (await read()).json();
  assert.equal(calls, 2);
  assert.equal(retained.coverage.observedTo, responses[0].coverage.observedTo);
  assert.equal(retained.retainedAt, Date.UTC(2026, 11, 28, 0));
});

test("AP and Reuters collection shares one budget and retains discovery through index rate limiting", async t => {
  let now = Date.UTC(2026, 11, 28, 2);
  t.mock.method(Date, "now", () => now);
  const fetch = t.mock.method(globalThis, "fetch", async url => {
    if (String(url).startsWith("https://api.gdeltproject.org")) {
      return new Response(null, { status: 429, headers: { "Retry-After": "1800" } });
    }
    return new Response(`<rss><channel><item><title>AP headline</title>
<link>https://apnews.com/article/test?ref=feed</link><pubDate>28 Dec 2026 01:59:00 +0000</pubDate></item>
<item><title>Reuters headline</title><link>https://www.reuters.com/markets/test-2026-12-28/</link>
<pubDate>28 Dec 2026 01:58:00 +0000</pubDate></item></channel></rss>`);
  });
  const state = stateForTest();
  const log = new NewsDiscoveryLog(state);
  const results = await Promise.all(Array.from({ length: 12 }, async () => (await log.fetch(new Request("https://collector/collect"))).json()));
  assert.equal(fetch.mock.callCount(), 2);
  assert.ok(results.every(data => data.items.length === 2));
  assert.equal(results[0].items[0].publishedAt, null);
  assert.equal(wireChannel("reuters", results[0].items[1].sourceUrl), "markets");
  now += 11 * 60_000;
  await log.fetch(new Request("https://collector/collect"));
  await Promise.all(state.background);
  assert.equal(fetch.mock.callCount(), 3);
});

test("GDELT reports an empty article list differently from a malformed response", async t => {
  for (const [body, available] of [["{}", false], ["<html/>", false], ['{"articles":[]}', true]]) {
    const mock = t.mock.method(globalThis, "fetch", async () => new Response(body));
    assert.equal((await loadDiscoveryIndex()).available, available);
    mock.mock.restore();
  }
});

test("regular-session dates observe early closes, holidays, and Eastern time", () => {
  assert.deepEqual(completedEquitySessions("2026-12-24", "13:14"), ["2026-12-22", "2026-12-23"]);
  assert.deepEqual(completedEquitySessions("2026-12-24", "13:15"), ["2026-12-23", "2026-12-24"]);
  assert.deepEqual(completedEquitySessions("2026-12-27", "15:00"), ["2026-12-23", "2026-12-24"]);
  assert.deepEqual(completedEquitySessions("2027-01-01", "19:00"), ["2026-12-30", "2026-12-31"]);
});

test("equity comparisons do not fall back to an older pair when the latest bar is missing across the watchlist", async t => {
  const now = Date.UTC(2026, 11, 27, 23);
  t.mock.method(globalThis, "fetch", async url => {
    if (url.pathname.includes("/snapshot/")) return new Response(null, { status: 429 });
    assert.equal(url.searchParams.get("adjusted"), "true");
    const t = Date.UTC(2026, 11, 23, 5);
    return Response.json({ status: "OK", results: [{ t: t - 86_400_000, c: 100 }, { t, c: 100 }] });
  });
  const quotes = await queryMassiveQuotes("test", now);
  assert.equal(quotes.length, 10);
  assert.ok(quotes.some(item => item.id === "SPCX"));
  assert.ok(quotes.every(item => item.change === null && item.sessionDate === "2026-12-23"));
});

test("equity history deduplicates pages and keeps partial data when the next page fails", async t => {
  const day = 86_400_000;
  const now = Date.UTC(2026, 11, 27, 23);
  const bar = at => ({ t: at, o: 100, h: 105, l: 95, c: 101, v: 500 });
  const next = "https://api.massive.com/v2/aggs/ticker/NET/range/30/minute/0/1?cursor=next";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async url => {
    calls++;
    if (calls === 1) return Response.json({ status: "OK", results: [bar(now - 4 * day)], next_url: next });
    if (calls === 2) return Response.json({ status: "OK", results: [bar(now - 4 * day), bar(now - day)],
      next_url: next.replace("cursor=next", "cursor=last") });
    assert.equal(url.searchParams.get("cursor"), "last");
    return new Response(null, { status: 503 });
  });
  const series = await queryMassiveCandles("NET", "1W", "test", now);
  assert.equal(calls, 3);
  assert.equal(series.state, "partial");
  assert.deepEqual(series.candles.map(item => item.at), [now - 4 * day, now - day]);
});

test("delayed exchange candles replace newer fallback reference points", () => {
  const earlier = Date.parse("2026-12-28T16:00:00Z");
  const later = earlier + 600_000;
  const saved = { kind: "oracle", source: "Chainlink equity reference", points: [{ at: later, value: 100 }],
    coverage: { observedTo: later } };
  const candles = { kind: "candles", source: "Alpaca SIP (delayed)", points: [{ at: earlier, value: 99 }],
    coverage: { observedTo: earlier } };
  assert.equal(shouldRetainHistory(saved, candles), false);
  assert.equal(shouldRetainHistory(candles, saved), true);
});
