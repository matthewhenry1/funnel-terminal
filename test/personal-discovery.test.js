import assert from "node:assert/strict";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { NewsDiscoveryLog } from "../src/events/news-discovery-log.js";
import { parseArticleList } from "../src/market/news-discovery.js";
import { wireItemChannel } from "../src/market/wire-channels.js";
import { matchesTopic } from "../src/market/news-research.js";
import { queryAlpacaNews } from "../src/market/alpaca.js";
import worker from "../src/index.js";

const minute = 60_000;
const at = Date.UTC(2026, 11, 28, 17);
const local = "http://127.0.0.1:5173";
const market = { simulated: false, quotes: [],
  wire: { source: "Publisher feeds", state: "available", items: [], sources: [], retrievedAt: at } };

const makeItem = (title, url, date = at - minute) => `<item><title>${title}</title><link>${url}</link>
<pubDate>${new Date(date).toUTCString()}</pubDate></item>`;
const feed = `<rss><channel>
${makeItem("Reuters trade report", "https://www.reuters.com/world/trade-2026-12-28/?utm_source=feed")}
${makeItem("Reuters trade report", "https://reuters.com/world/trade-2026-12-28", at - 2 * minute)}
${makeItem("BBC trade report", "https://www.bbc.co.uk/news/articles/example")}
${makeItem("Digital ink printer maker joins index", "https://www.bloomberg.com/news/articles/2026-12-28/market-example", at - 3 * minute)}
${makeItem("Kraken’s Ink Ethereum mainnet goes live", "https://www.reuters.com/technology/ink-mainnet-2026-12-28", at - 4 * minute)}
${makeItem("Outside publisher", "https://bbc.com.example.net/news/articles/example")}
${makeItem("Index page", "https://www.bbc.com/news")}
${makeItem("Future report", "https://apnews.com/article/future", at + minute)}
</channel></rss>`;

test("GDELT shares preferred publishers across browser and MCP and retains last-known results through outages", async t => {
  let now = at;
  t.mock.method(Date, "now", () => now);
  const stored = new Map();
  const background = [];
  const log = new NewsDiscoveryLog({
    storage: { get: async key => stored.get(key), put: async (key, value) => stored.set(key, value) },
    waitUntil: promise => background.push(promise),
  });
  let polls = 0;
  let quotesPending = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(String(url), "https://data.gdeltproject.org/gdeltv3/gal/feed.rss");
    polls++;
    if (polls === 1) return new Response(feed, { headers: { ETag: '"sample"' } });
    assert.equal(options.headers["If-None-Match"], '"sample"');
    if (polls === 2) return new Response(null, { status: 304 });
    return new Response(null, { status: 429, headers: { "Retry-After": "600" } });
  });
  const bindings = {
    NEWS_DISCOVERY: { getByName(name) {
      assert.equal(name, "article-list");
      return { fetch: url => log.fetch(new Request(url)) };
    }},
    MARKET_COLLECTOR: { getByName: () => ({ fetch: async url => new URL(url).pathname === "/wire"
      ? Response.json(market.wire) : quotesPending ? new Response(null, { status: 404 }) : Response.json(market) }) },
  };
  const env = bindings;
  const browser = async () => (await worker.fetch(new Request(local + "/api/market-data"), env)).json();
  const first = (await Promise.all(Array.from({ length: 5 }, browser)))[0].wire;
  assert.equal(polls, 1);
  assert.deepEqual(first.items.map(item => item.source), ["BBC", "Reuters", "Bloomberg", "Reuters"]);
  const reuters = first.items[1];
  assert.equal(reuters.publishedAt, null);
  assert.equal(reuters.observedAt, at - 2 * minute);
  assert.equal(reuters.retrievedAt, at);
  assert.equal(new URL(reuters.sourceUrl).search, "");
  assert.equal(reuters.summary, null);
  assert.equal(parseArticleList("<rss><channel/></rss>", now).length, 0);

  const endpoint = new URL("/mcp", local);
  const client = new Client({ name: "gdelt-fixture", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
  }));
  t.after(() => client.close());
  const query = async args => {
    const response = await client.callTool({ name: "get_news", arguments: args });
    assert.equal(response.isError, undefined, JSON.stringify(response.content));
    return response.structuredContent;
  };
  const world = await query({ channel: "world" });
  assert.deepEqual(world.items, first.items.slice(0, 2));
  assert.deepEqual((await query({ channel: "markets" })).items, first.items.slice(2, 3));
  const crypto = first.items.filter(item => wireItemChannel(item) === "crypto");
  assert.deepEqual(crypto, [first.items[3]]);
  assert.equal(matchesTopic(crypto[0], "launches"), true);
  assert.deepEqual((await query({ channel: "crypto" })).items, crypto);
  assert.deepEqual((await query({ channel: "crypto", publisher: "Reuters" })).items, crypto);
  assert.deepEqual((await query({ channel: "crypto", publisher: "Bloomberg" })).items, []);
  const cryptoRead = await client.readResource({ uri: "market://wire/crypto" });
  assert.deepEqual(JSON.parse(cryptoRead.contents[0].text).items, crypto);
  assert.equal(polls, 1);
  const byDiscoveryTime = await query({ publisher: "gdelt", timeBasis: "observed", until: at - 90_000 });
  assert.deepEqual(byDiscoveryTime.items, first.items.slice(1));
  assert.deepEqual((await query({ publisher: "gdelt", since: at - 5 * minute })).items, []);
  quotesPending = true;
  const cold = await worker.fetch(new Request(local + "/api/market-data"), env);
  assert.equal(cold.status, 404);
  const partial = await cold.json();
  assert.equal(partial.quoteState, "pending_collection");
  assert.deepEqual(partial.wire.items, first.items);
  assert.deepEqual((await query({ channel: "world" })).items, first.items.slice(0, 2));
  quotesPending = false;
  assert.deepEqual((await query({ channel: "world", instrumentId: "NVDA" })).items, []);

  now += 2 * minute;
  await browser();
  await Promise.all(background);
  assert.equal(polls, 2);
  assert.equal((await browser()).wire.items[0].retrievedAt, at);
  now += 2 * minute;
  await browser();
  await Promise.all(background);
  assert.equal(polls, 3);
  assert.equal((await query({ publisher: "gdelt" })).state, "partial");
  now += 3 * minute;
  await browser();
  assert.equal(polls, 3);
  const publicResponse = await worker.fetch(new Request("https://example.test/api/news-discovery"), bindings);
  assert.deepEqual((await publicResponse.json()).items, first.items);
  const external = await worker.fetch(new Request("https://example.test/api/market-data?personal=1"), env);
  assert.deepEqual((await external.json()).wire.items, first.items);

});

test("Alpaca polls the requested symbol, deduplicates pages by identity and link, and preserves first retrieval", async t => {
  const article = { source: "benzinga", created_at: new Date(at - 30 * minute).toISOString(),
    updated_at: new Date(at - 25 * minute).toISOString(), id: 42, symbols: ["MSFT"], headline: "First headline",
    url: "https://www.benzinga.com/news/updates/example?utm_source=first" };
  let calls = 0;
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.searchParams.get("symbols"), "MSFT");
    assert.equal(url.searchParams.get("include_content"), "false");
    calls++;
    if (calls === 1) return Response.json({ news: [article, { ...article, id: 43, symbols: ["NVDA"] }],
      next_page_token: "next" });
    if (calls === 2) {
      assert.equal(url.searchParams.get("page_token"), "next");
      return Response.json({ news: [{ ...article, id: 44 }] });
    }
    return Response.json({ news: [{ ...article, headline: "Corrected headline", updated_at: new Date(at).toISOString() }] });
  });
  const first = await queryAlpacaNews("MSFT", {}, at);
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].retrievedAt, at);
  assert.deepEqual(first.items[0].instruments, ["MSFT"]);
  const next = await queryAlpacaNews("MSFT", {}, at + 5 * minute, first);
  assert.equal(next.items[0].title, "Corrected headline");
  assert.equal(next.items[0].retrievedAt, at);
});
