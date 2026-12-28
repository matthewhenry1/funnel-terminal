import assert from "node:assert/strict";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { handleMcpRequest } from "../src/mcp/server.js";
import { resourceUris } from "../src/mcp/queries.js";

const origin = "https://terminal.example";
const endpoint = new URL("/mcp", origin);
const at = 1_798_430_000_000;
const pool = "0x237609918F330ADD285b8bC5f8f2922283D1C4C5";
const fed = {
  id: "fed:monetary-example", source: "Federal Reserve Board", sourceUrl: "https://www.federalreserve.gov/newsevents/pressreleases/monetaryexample.htm",
  category: "Markets", sourceCategory: "Monetary policy", title: "Sample official release", summary: "Agency description",
  publishedAt: at - 100, observedAt: null, instruments: [],
};
const voices = {
  id: "gv:7", source: "Global Voices", sourceUrl: "https://globalvoices.org/2026/12/27/example/",
  category: null, sourceCategory: "Caribbean", sourceCategories: ["Caribbean", "Economics"],
  title: "Sample regional report", summary: "Publisher excerpt", author: "Example reporter",
  license: { name: "CC BY 3.0", url: "https://creativecommons.org/licenses/by/3.0/" },
  attributionNote: "Publisher excerpt in plain text",
  publishedAt: at - 200, observedAt: null, instruments: [],
};
const gov = {
  ...fed, id: "whitehouse:8", source: "The White House",
  sourceUrl: "https://www.whitehouse.gov/briefings-statements/example/", title: "Sample government briefing",
  publishedAt: at - 150,
};
const quote = (id, state = "available", value = 100, observedAt = at, basis = "Previous oracle update") => ({
  id, state, unit: "USD", source: "Chainlink equity reference", value, change: 4, changeUnit: "%", comparison: basis,
  points: [{ at: observedAt - 1000, value: value - 4 }, { at: observedAt, value }],
  observation: { source: "Chainlink equity reference", observedAt, retrievedAt: at + 100, freshness: "delayed", isStale: false },
  reference: { chainId: 56, contract: "0x1111111111111111111111111111111111111111", roundId: "1" },
});

function fixture() {
  const data = {
    simulated: false,
    quotes: [
      quote("NVDA"), quote("MSFT", "available", 200),
      quote("AAPL", "available", 150, at + 1000), quote("AMZN", "unavailable"),
      {
        ...quote("TENDIES", "available", 0.003), source: "Uniswap v3 · Robinhood Chain",
        observation: { ...quote("TENDIES").observation, source: "Uniswap v3 · Robinhood Chain", freshness: "snapshot" },
        reference: { chainId: 4663, blockNumber: 123 },
        market: { pool, pair: "TENDIES / WETH", liquidity: null, volume24h: null },
      },
    ],
    wire: { source: "Publisher feeds", state: "available", retrievedAt: at + 100,
      sources: [{ id: "fed", name: fed.source, state: "available" }, { id: "gv", name: voices.source, state: "available" },
        { id: "whitehouse", name: gov.source, state: "available" },
        { id: "bea", name: "U.S. Bureau of Economic Analysis", state: "unavailable" }],
      items: [voices, fed, gov, { ...voices, id: "gv:8", license: undefined }, { ...fed, id: "ap:1", sourceUrl: "https://apnews.com/example" }],
    },
  };
  const history = {
    id: "NVDA", range: "1W", kind: "oracle", state: "available", unit: "USD", source: "Chainlink equity reference",
    points: data.quotes[0].points,
    coverage: { requestedFrom: at - 86_400_000, requestedTo: at, observedFrom: at - 1000, observedTo: at },
  };
  const services = {
    marketData: async () => structuredClone(data),
    marketHistory: async () => history,
  };
  return { data, history, services };
}

async function connect(t, services, options) {
  const transport = new StreamableHTTPClientTransport(endpoint, {
    fetch: async (input, init) => handleMcpRequest(new Request(input, init), services, options),
  });
  const client = new Client({ name: "terminal-test", version: "1.0.0" }, {
    versionNegotiation: { mode: options?.legacy ? "legacy" : "auto" },
  });
  await client.connect(transport);
  t.after(async () => client.close());
  return client;
}

test("official MCP client discovers typed read-only tools and reads a shared market snapshot", async t => {
  const { data, services } = fixture();
  const client = await connect(t, services);
  const tools = await client.listTools();
  assert.equal(tools.tools.length, 10);
  assert.ok(tools.tools.every(tool => tool.annotations.readOnlyHint && tool.outputSchema.type === "object"));
  const resultValuation = await client.callTool({ name: "get_company_valuations", arguments: { companyId: "stripe" } });
  assert.equal(resultValuation.isError, undefined);
  assert.equal(resultValuation.structuredContent.valuations[0].valuationUsd, 159_000_000_000);
  assert.equal(resultValuation.structuredContent.valuations[0].sharePriceUsd, null);
  assert.equal(resultValuation.structuredContent.sharePrices[0].sharePriceUsd, 67.03);
  assert.equal(resultValuation.structuredContent.sharePrices[0].asOf, "2026-10-31");
  assert.deepEqual(resultValuation.structuredContent.valuationHistory.map(point => point.valuationUsd),
    [95e9, 50e9, 65e9, 91.5e9, 159e9]);

  const result = await client.callTool({ name: "get_market_overview", arguments: { trackedIds: ["nvda", "AAPL"] } });
  assert.equal(result.isError, undefined);
  const snapshot = result.structuredContent;
  assert.equal(snapshot.simulated, false);
  assert.ok(snapshot.revision.length === 64);
  assert.ok(!snapshot.quotes.some(item => item.id === "MSFT"));
  const reported = snapshot.quotes.find(item => item.id === "NVDA");
  assert.equal(reported.id, data.quotes[0].id);
  assert.equal(reported.value, data.quotes[0].value);
  assert.deepEqual(reported.observation, data.quotes[0].observation);
  assert.equal(snapshot.quotes.find(item => item.id === "SPX").reason, "source_not_connected");
  assert.deepEqual(snapshot.wire.items.map(item => item.id), [fed.id]);
  const world = await client.callTool({ name: "get_news", arguments: { channel: "world" } });
  assert.deepEqual(world.structuredContent.items.map(item => item.id), [gov.id, voices.id]);
  assert.equal(world.structuredContent.items[1].author, voices.author);
  assert.equal(snapshot.wire.state, "partial");
});

test("reads defend against rights gaps, missing values, and incomparable market windows", async t => {
  const { history, services } = fixture();
  const client = await connect(t, services);
  const { structuredContent: quotes } = await client.callTool({ name: "get_quotes", arguments: { ids: ["NDX", "TENDIES", "AMZN"] } });
  assert.equal(quotes.quotes[0].value, null);
  assert.equal(quotes.quotes[0].reason, "source_not_connected");
  assert.equal(quotes.quotes[1].source, "Uniswap v3 · Robinhood Chain");
  assert.equal(quotes.quotes[1].market.volume24h, null);
  assert.ok(!JSON.stringify(quotes).includes("DEX Screener"));
  assert.equal(quotes.quotes[2].state, "unavailable");

  const { structuredContent: search } = await client.callTool({name:"search_instruments", arguments:{query:"nasdaq"}});
  assert.deepEqual(search.instruments.map(item => [item.id, item.connected, item.tracksBenchmark]), [
    ["NDX", false, undefined], ["QQQ", true, "NDX"],
  ]);
  const { structuredContent: series } = await client.callTool({ name: "get_history", arguments: { id: "NVDA", range: "1W" } });
  assert.deepEqual(series, history);
  const { structuredContent: candles } = await client.callTool({ name: "get_candles", arguments: { id: "NVDA", range: "1W" } });
  assert.deepEqual(candles.candles, []);
  assert.equal(candles.reason, "ohlc_feed_not_connected");

  const { structuredContent: movers } = await client.callTool({ name: "get_movers", arguments: { trackedIds: ["NVDA", "MSFT", "AAPL"] } });
  assert.equal(movers.groups.length, 1);
  assert.deepEqual(movers.groups[0].gainers.map(item => item.id), ["MSFT", "NVDA"]);
  assert.deepEqual(movers.excluded, [{ id: "AAPL", reason: "no_comparable_peer" }]);

  const { structuredContent: news } = await client.callTool({ name: "get_news", arguments: { publisher: "gv", category: "economics" } });
  assert.deepEqual(news.items.map(item => item.id), [voices.id]);
  const { structuredContent: empty } = await client.callTool({ name: "get_news", arguments: { instrumentId: "AAPL" } });
  assert.deepEqual(empty.items, []);
  const { structuredContent: launches } = await client.callTool({ name: "get_token_launches" });
  assert.equal(launches.state, "unavailable");
  const { structuredContent: activity } = await client.callTool({ name: "get_token_activity" });
  assert.equal(activity.state, "partial");
  assert.ok(activity.unavailableMetrics.includes("buyerCount"));
});

test("resource reads are first-class and legacy clients do not negotiate subscriptions", async t => {
  const { services } = fixture();
  const client = await connect(t, services, { legacy: true });
  assert.equal(client.getServerCapabilities().resources.subscribe, undefined);
  const list = await client.listResources();
  assert.ok(list.resources.some(entry => entry.uri === resourceUris.news));
  const templates = await client.listResourceTemplates();
  assert.equal(templates.resourceTemplates.length, 2);
  const read = await client.readResource({ uri: resourceUris.quote("NVDA") });
  assert.equal(JSON.parse(read.contents[0].text).quotes[0].value, 100);
  await assert.rejects(client.readResource({ uri: resourceUris.quote("UNKNOWN") }), /resource/i);
  const invalid = await client.callTool({ name: "get_quotes", arguments: { ids: ["not a ticker"] } });
  assert.equal(invalid.isError, true);
});

test("rejects cross-origin and wrong-port browser access before reaching providers", async () => {
  const { services } = fixture();
  for (const browserOrigin of ["https://evil.example", "http://terminal.example", "https://terminal.example:8443", "null", ""]) {
    const request = new Request(endpoint, { headers: { Origin: browserOrigin } });
    assert.equal((await handleMcpRequest(request, services)).status, 403);
  }
  const request = new Request(endpoint, { headers: { Origin: origin } });
  assert.notEqual((await handleMcpRequest(request, services)).status, 403);
});

test("modern subscription emits observed deltas, filters other URIs and stops after closing", { timeout: 5000 }, async t => {
  const { data, services } = fixture();
  let reads = 0;
  const original = services.marketData;
  services.marketData = async () => {
    reads++;
    const snapshot = await original();
    snapshot.wire.retrievedAt += reads;
    return snapshot;
  };
  const client = await connect(t, services, { pollMs: 15, lifetimeMs: 600 });
  const subscribed = resourceUris.quote("NVDA");
  const subscription = await client.listen({ resourceSubscriptions: [subscribed] });
  assert.deepEqual(subscription.honoredFilter.resourceSubscriptions, [subscribed]);
  const notifications = [];
  client.setNotificationHandler("notifications/resources/updated", notification => { notifications.push(notification); });
  await new Promise(resolve => setTimeout(resolve, 55));
  data.quotes[1].value++;
  await new Promise(resolve => setTimeout(resolve, 45));
  data.quotes[0].value++;
  await new Promise(resolve => setTimeout(resolve, 45));
  assert.deepEqual(notifications.map(notification => notification.params.uri), [subscribed]);
  assert.equal(JSON.parse((await client.readResource({ uri: subscribed })).contents[0].text).quotes[0].value, 101);
  await subscription.close();
  await new Promise(resolve => setTimeout(resolve, 20));
  const stopped = reads;
  await new Promise(resolve => setTimeout(resolve, 45));
  assert.equal(reads, stopped);

  data.quotes[0].value++;
  const reconnected = await client.listen({ resourceSubscriptions: [subscribed] });
  const reread = await client.readResource({ uri: subscribed });
  assert.equal(JSON.parse(reread.contents[0].text).quotes[0].value, 102);
  await new Promise(resolve => setTimeout(resolve, 45));
  assert.equal(notifications.length, 1);
  await reconnected.close();
});

test("authorized equity coverage exposes Massive quotes and OHLCV to MCP", async t => {
  const { data, services } = fixture();
  services.equityProviderEnabled = true;
  const net = { ...data.quotes.find(item => item.id === "NVDA"), id: "NET", source: "Massive",
    sourceUrl: "https://massive.com/docs/rest/stocks/overview", reference: null };
  data.quotes.push(net);
  const bar = { at: at, open: 151, high: 158, low: 150, close: 157, volume: 400 };
  services.marketHistory = async () => ({
    id: "NET", range: "1W", kind: "candles", state: "available", source: "Massive",
    sourceUrl: net.sourceUrl, unit: "USD", interval: "30m", adjustedForSplits: true,
    candles: [bar], points: [{ at: at, value: bar.close }],
    coverage: { requestedFrom: at - 1000, requestedTo: at + 1000, observedFrom: at, observedTo: at },
  });
  const client = await connect(t, services);
  const searched = await client.callTool({ name: "search_instruments", arguments: { query: "NET", connectedOnly: true } });
  assert.equal(searched.structuredContent.instruments[0].connected, true);
  const quotes = await client.callTool({ name: "get_quotes", arguments: { ids: ["NET"] } });
  assert.equal(quotes.structuredContent.quotes[0].source, "Massive");
  const result = await client.callTool({ name: "get_candles", arguments: { id: "NET", range: "1W" } });
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent.candles, [bar]);
});
