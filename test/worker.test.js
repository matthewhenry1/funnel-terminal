import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";

import { queryOverview } from "../src/overview/fixtures.js";
import { loadDiscoveryIndex } from "../src/market/news-discovery.js";

function request(path, method = "GET", context) {
  return worker.fetch(new Request("https://example.test" + path, { method }), {
    ASSETS: { fetch: async (request) => new Response(request.method === "HEAD" ? null : "<title>Terminal</title>") },
  }, context);
}

test("health reports Worker availability independently of feeds", async () => {
  assert.deepEqual(await request("/health").json(), { status: "ok" });
  assert.equal(request("/health", "HEAD").body, null);
});

test("unknown routes and writes are rejected", () => {
  assert.equal(request("/unknown").status, 404);
  assert.equal(request("/markets/unknown").status, 404);
  assert.equal(request("/trade/ETH").status, 404);
  assert.equal(request("/", "POST").status, 405);
  assert.equal(request("/api/trade/ant-quote?direction=buy&inputUnits=abc").status, 400);
  assert.equal(request("/api/trade/ant-quote", "POST").status, 405);
  assert.equal(request("/api/trade/quote?id=ETH&direction=buy&inputUnits=100000000").status, 404);
  assert.equal(request("/api/trade/quote?id=NVDA&direction=buy&inputUnits=abc").status, 400);
});

test("root and instrument URLs serve the Terminal shell", async () => {
  const root = await request("/");
  assert.match(await root.text(), /Terminal/);
  for (const path of ["/markets/META", "/markets/ETH", "/trade/ANT", "/trade/NVDA", "/trade/AMZN"]) {
    const response = await worker.fetch(new Request("https://example.test" + path), {
      ASSETS: { fetch: async request => new Response(new URL(request.url).pathname) },
    });
    assert.equal(await response.text(), "/");
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
  for (const response of [root, await request("/", "HEAD")]) {
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "no-store");
  }
  assert.equal((await request("/", "HEAD")).body, null);
});

test("company valuations keep issuer disclosures and dated fund marks distinct", async t => {
  const { valuations, valuationHistory, sharePrices } = await (await request("/api/company-valuations?company=stripe")).json();
  assert.equal(valuations.length, 1);
  assert.equal(valuations[0].valuationUsd, 159_000_000_000);
  assert.equal(valuations[0].publishedOn, "2026-02-24");
  assert.equal(valuations[0].basis, "employee_tender_implied");
  assert.equal(valuations[0].sharePriceUsd, null);
  assert.equal(sharePrices[0].sharePriceUsd, 67.03);
  assert.equal(sharePrices[0].shareClass, "Common stock");
  assert.equal(sharePrices[0].basis, "fund_fair_value");
  assert.deepEqual(valuationHistory.map(point => point.valuationUsd), [95e9, 50e9, 65e9, 91.5e9, 159e9]);
  assert.equal(valuationHistory.at(-1).publishedOn, valuations[0].publishedOn);

  t.mock.method(globalThis, "fetch", async () => new Response(
    '12/24/2026,ARKK,OPENAI GROUP PBC SERIES C,,PPOPENAIC,"254,476","$252,456,045.85",4.43%',
  ));
  const openAi = await (await request("/api/company-valuations?company=openai")).json();
  assert.equal(openAi.sharePrices[0].sharePriceUsd, 992.06);
  assert.equal(openAi.sharePrices[0].asOf, "2026-12-24");
  assert.deepEqual(openAi.sharePriceHistory.filter(mark => mark.shareClass === "Series C preferred")
    .map(mark => mark.sharePriceUsd), [687.69, 678.11, 979.93, 992.06]);
  assert.equal(openAi.sharePriceHistory[0].asOf, "2024-07-31");
  assert.equal(openAi.sharePriceHistory[0].priceUnit, "unit");
  assert.equal(openAi.sharePriceHistory.filter(mark => mark.asOf === "2026-04-30").length, 3);
  assert.equal(openAi.valuationHistory.at(-1).basis, "reported_funding");
  assert.equal(openAi.valuationHistory.at(-1).valuationUsd, 1.25e12);
  assert.equal(openAi.valuations[0].valuationUsd, 852e9);
  assert.deepEqual(await (await request("/api/company-valuations?company=unknown")).json(),
    { valuations: [], valuationHistory: [], sharePrices: [], sharePriceHistory: [] });
});

test("Overview snapshots match the shared query through deterministic replay", async () => {
  const snapshots = [];
  for (let cursor = 0; cursor <= 3; cursor++) {
    const snapshot = await request("/api/overview?cursor=" + cursor).json();
    assert.deepEqual(snapshot, queryOverview(cursor));
    snapshots.push(snapshot);
  }
  const spx = (cursor) => snapshots[cursor].quotes.find(({ id }) => id === "SPX");
  assert.ok(spx(1).value > spx(0).value);
  assert.ok(spx(1).points.every(({ at }, index, points) => index === 0 || at > points[index - 1].at));
  assert.equal(snapshots[2].news[0].id, "wire-4");
  assert.equal(snapshots[3].launches[0].symbol, "ORBT");
  assert.equal(snapshots[0].quotes.find(({ id }) => id === "TSLA").value, null);
  assert.equal(request("/api/overview?cursor=4", "HEAD").status, 400);
});

test("NET history returns a dated close when trade bars are unconfigured", async () => {
  const history = await (await request("/api/history?id=NET&range=1D")).json();
  assert.equal(history.state, "partial");
  assert.equal(history.kind, "daily");
  assert.deepEqual(history.points, [{ at: Date.UTC(2026, 11, 24, 18), value: 396.92 }]);
});

test("history rejects unsupported instruments and ranges at the route boundary", async () => {
  const unsupportedId = await request("/api/history?id=SPX&range=1D");
  assert.equal(unsupportedId.status, 400);
  const unsupportedRange = await request("/api/history?id=TSLA&range=2Y", "HEAD");
  assert.equal(unsupportedRange.status, 400);
  assert.equal(unsupportedRange.body, null);
});

test("a history request depends only on its instrument's provider", async t => {
  const now = Date.UTC(2026, 11, 27, 17);
  t.mock.method(Date, "now", () => now);
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(String(url));
    assert.equal(url.hostname, "fred.stlouisfed.org");
    return new Response("observation_date,DCOILWTICO\n1986-01-02,25.56\n2026-12-10,82.10\n2026-12-22,84.19\n2026-12-23,84.34");
  });

  const short = await (await request("/api/history?id=WTI&range=1W")).json();
  const all = await (await request("/api/history?id=WTI&range=ALL")).json();
  assert.deepEqual(short.points.map(point => point.value), [84.19, 84.34]);
  assert.equal(all.points[0].value, 25.56);
  assert.equal(short.unit, "USD/bbl");
  assert.equal(all.state, "available");
  assert.equal(calls.length, 2);
});

test("oracle history starts from the cached market observation without reading the latest round again", async t => {
  const now = Date.UTC(2026, 11, 27, 17);
  t.mock.method(Date, "now", () => now);
  const current = {
    id: "NVDA", state: "available", value: 141.45, source: "Chainlink equity reference",
    observation: { observedAt: now, freshness: "delayed" },
    reference: { chainId: 56, roundId: String((2n << 64n) + 100n), contract: "0x" + "a".repeat(40) },
    points: [{ at: now, value: 141.45 }],
  };
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: { default: { match: async key => new URL(key.url).pathname.startsWith("/internal-cache/market-")
      ? Response.json({ quotes: [current] }, { headers: { "X-Market-Cache-Until": String(now + 60_000) } }) : undefined } },
  });
  t.after(() => { delete globalThis.caches; });
  const rpc = t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.ok(JSON.parse(options.body).every(item => item.id !== "NVDA"));
    return Response.json([]);
  });
  const result = await (await request("/api/history?id=NVDA&range=1W")).json();
  assert.equal(rpc.mock.callCount(), 2);
  assert.deepEqual(result.points, current.points);
});

test("the public quote route prevents caching the shared Worker snapshot", async t => {
  let now = Date.UTC(2026, 11, 28, 1);
  t.mock.method(Date, "now", () => now);
  const upstream = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: { default: { match: async key => {
      assert.match(key.url, /\/internal-cache\/market-/);
      return Response.json({ quotes: [{ id: "SPY", value: 740 }] }, {
        headers: { "X-Market-Cache-Until": String(Date.UTC(2026, 11, 28, 1, 1)) },
      });
    } } },
  });
  t.after(() => { delete globalThis.caches; });
  const first = await request("/api/market-data");
  assert.equal(first.headers.get("Cache-Control"), "private, no-store");
  assert.equal(first.headers.get("X-Market-Cache-Until"), null);
  assert.deepEqual((await first.json()).quotes, [{ id: "SPY", value: 740, unit: "USD" }]);
  assert.equal(upstream.mock.callCount(), 0);
  now += 61_000;
  const second = await request("/api/market-data");
  assert.ok((await second.json()).quotes.some(item => item.id === "SPY" && item.state === "unavailable"));
  assert.ok(upstream.mock.callCount() > 0);
});

test("expired chart history is served immediately and survives a failed refresh", async t => {
  let now = Date.UTC(2026, 11, 27, 17);
  t.mock.method(Date, "now", () => now);
  let cached;
  t.mock.method(globalThis, "fetch", async () => new Response(
    "observation_date,DCOILWTICO\n1986-01-02,25.56\n2026-12-23,84.34"));
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: { default: {
      match: async () => cached?.clone(),
      put: async (_key, response) => { cached = response; },
    } },
  });
  t.after(() => { delete globalThis.caches; });
  const pending = [];
  const context = { waitUntil: task => pending.push(task) };
  const path = "/api/history?id=WTI&range=ALL";
  const first = await (await request(path, "GET", context)).json();
  const savedAt = now;
  now += 181_000;
  let finishRefresh;
  globalThis.fetch = () => new Promise(resolve => { finishRefresh = resolve; });
  const stale = await request(path, "GET", context);
  const body = await stale.json();
  assert.equal(stale.headers.get("Cache-Control"), "no-store");
  assert.equal(body.retainedAt, savedAt);
  assert.deepEqual(body.points, first.points);

  finishRefresh(new Response(null, { status: 503 }));
  // WTI retries through its quote adapter after the archive fails.
  globalThis.fetch = async () => new Response(null, { status: 503 });
  await Promise.all(pending);
  assert.equal((await cached.json()).savedAt, savedAt);
});

test("company news uses verified SEC issuer IDs and includes only timestamped current reports", async t => {
  t.mock.method(Date, "now", () => Date.UTC(2026, 11, 27));
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(String(url), "https://data.sec.gov/submissions/CIK0001045810.json");
    return Response.json({
      cik: "0001045810", tickers: ["NVDA"], filings: { recent: {
        form: ["8-K", "10-Q", "8-K"],
        accessionNumber: ["0001045810-26-000123", "0001045810-26-000124", "0001045810-26-000125"],
        acceptanceDateTime: ["2026-12-23T18:00:00Z", "2026-12-22T18:00:00Z", null],
      } },
    });
  });
  const response = await request("/api/company-news?id=NVDA");
  const { items } = await response.json();
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].instruments, ["NVDA"]);
  assert.equal(items[0].publishedAt, Date.UTC(2026, 11, 23, 18));
  assert.match(items[0].sourceUrl, /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/1045810\//);
  assert.equal((await request("/api/company-news?id=BTC")).status, 400);
});

test("news discovery preserves headline and seen time without inventing a publication time", async t => {
  t.mock.method(Date, "now", () => Date.UTC(2026, 11, 27, 22, 30));
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.origin, "https://api.gdeltproject.org");
    return Response.json({ articles: [
      { url: "https://apnews.com/article/example?utm_source=unused", title: "Central bank announcement", seendate: "20261227T220000Z" },
      { url: "https://apnews.com/article/example", title: "Central bank announcement", seendate: "20261227T221000Z" },
      { url: "https://reuters.com/world/example-2026-12-27/", title: "Trade talks resume", seendate: "20261227T220500Z" },
      { url: "https://reuters.com.example.net/world/example-2026-12-27/", title: "Outside article", seendate: "20261227T220500Z" },
    ] });
  });
  const { items } = await loadDiscoveryIndex();
  assert.deepEqual(items.map(item => item.sourceUrl), [
    "https://www.reuters.com/world/example-2026-12-27",
    "https://apnews.com/article/example",
  ]);
  assert.equal(items[1].observedAt, Date.UTC(2026, 11, 27, 22));
  assert.equal(items[1].publishedAt, null);
  assert.equal(items[1].title, "Central bank announcement");
  assert.equal(items[1].summary, null);
  assert.equal(items[1].discoverySourceUrl, "https://www.gdeltproject.org/");
});

test("licensed equities surface NET with provider close comparisons and split-adjusted bars", async t => {
  const now = Date.UTC(2026, 11, 28, 2, 30);
  const barAt = Date.UTC(2026, 11, 24, 18);
  t.mock.method(Date, "now", () => now);
  const env = { MASSIVE_API_KEY: "test-only" };
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input);
    if (url.host !== "api.massive.com") return new Response(null, { status: 503 });
    assert.equal(init.headers.Authorization, "Bearer test-only");
    assert.equal(url.searchParams.has("apiKey"), false);
    if (url.pathname.includes("/snapshot/")) {
      assert.match(url.searchParams.get("tickers"), /\bNET\b/);
      assert.ok(url.searchParams.get("tickers").split(",").includes("ANT"));
      return Response.json({ status: "DELAYED", tickers: [
        { ticker: "NET", min: { t: barAt, c: 220 }, prevDay: { c: 200 } },
        { ticker: "ANT", min: { t: now - 60_000, c: 35 }, prevDay: { c: 29 } },
        { ticker: "MSFT", min: { t: now - 60_000, c: 102 }, prevDay: { c: 100 } },
      ] });
    }
    if (url.pathname.includes("/range/1/day/")) {
      const closes = {
        NET: [{ t: barAt - 86_400_000, c: 200 }, { t: barAt, c: 220 }],
        ANT: [{ t: barAt - 86_400_000, c: 25 }, { t: barAt, c: 30 }, { t: now - 60_000, c: 36 }],
        MSFT: [{ t: barAt - 2 * 86_400_000, c: 100 }, { t: barAt, c: 103 }],
      };
      const id = url.pathname.split("/")[4];
      return Response.json({ status: "OK", results: closes[id] ?? [] });
    }
    assert.match(url.pathname, /\/v2\/aggs\/ticker\/NET\/range\/5\/minute\//);
    assert.equal(url.searchParams.get("adjusted"), "true");
    return Response.json({ status: "DELAYED", results: [
      { t: barAt - 86_400_000, o: 206, h: 222, l: 205, c: 210, v: 400 },
      { t: barAt, o: 210, h: 225, l: 209, c: 220, v: 450 },
    ] });
  });
  const request = path => worker.fetch(new Request("https://example.test" + path), env);
  const market = await (await request("/api/market-data")).json();
  const net = market.quotes.find(quote => quote.id === "NET");
  assert.equal(net.value, 220);
  assert.equal(net.source, "Massive");
  assert.equal(net.observation.freshness, "daily");
  assert.equal(net.comparison, "Regular-session closes");
  assert.ok(Math.abs(net.change - 10) < 1e-10);
  const ant = market.quotes.find(quote => quote.id === "ANT");
  assert.equal(ant.value, 35);
  assert.equal(ant.observation.observedAt, now - 60_000);
  assert.equal(ant.sessionDate, "2026-12-24");
  assert.deepEqual(ant.comparisonWindow, net.comparisonWindow);
  assert.ok(Math.abs(ant.change - 20) < 1e-10);
  const msft = market.quotes.find(quote => quote.id === "MSFT");
  assert.equal(msft.value, 102);
  assert.equal(msft.change, null);
  const history = await (await request("/api/history?id=NET&range=1D")).json();
  assert.equal(history.kind, "candles");
  assert.deepEqual(history.points, [{ at: barAt, value: 220 }]);
  assert.deepEqual(history.candles, [{ at: barAt, open: 210, high: 225, low: 209, close: 220, volume: 450 }]);
  assert.equal(history.adjustedForSplits, true);
});

test("listed-stock fallbacks publish provenance without presenting their moves as session returns", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const market = await (await request("/api/market-data")).json();
  const net = market.quotes.find(quote => quote.id === "NET");
  assert.equal(net.value, 396.92);
  assert.equal(net.change, null);
  assert.equal(net.comparison, "Regular-session closes");
  assert.equal(net.referenceChange.comparison, "Reported regular-session close");
  assert.ok(Math.abs(net.referenceChange.value - 0.39203783797456815) < 1e-10);
});
