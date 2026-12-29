import assert from "node:assert/strict";
import test from "node:test";
import { alphaDiscoveryOutput, collectAlphaDiscovery, discoveryReading } from "../src/onchain/alpha-discovery.js";

const now = Date.parse("2026-12-29T14:00:00Z");
const token = {
  id: "ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe", symbol: "FOO", name: "Foo", tags: ["meme"],
  firstPool: { createdAt: "2026-12-29T13:00:00Z" }, liquidity: 50000,
  stats1h: { priceChange: -2, buyVolume: 2000, sellVolume: 1000 },
  mcap: 320_000, fdv: 500_000, stats24h: { priceChange: 5, buyVolume: 20000, sellVolume: 10000 },
};

test("discovery uses provider order, verifies mint and isolates age and missing data", async () => {
  const next = await collectAlphaDiscovery("trending", null, { now, fetcher: async url => {
    assert.equal(url, "https://api.jup.ag/tokens/v2/toptrending/1h");
    return Response.json([token, { ...token, symbol: "Duplicate" }, { id: "invalid", symbol: "SPAM" },
      { ...token, id: "DSUWVVKK8sdVYzdabQCEfk7qkxZVYXyZ8KPXbHSXpump", stats1h: { buyVolume: 12 }, tags: [],
        mcap: undefined, stats24h: { priceChange: 0, buyVolume: 0, sellVolume: 0 } }]);
  } });
  const result = alphaDiscoveryOutput.parse(discoveryReading("trending", next, now));
  assert.equal(result.tokens.length, 2);
  assert.equal(result.tokens[0].symbol, "FOO");
  assert.equal(result.tokens[0].meme, true);
  assert.equal(result.tokens[0].volume1hUsd, 3000);
  assert.equal(result.tokens[1].volume1hUsd, null);
  assert.equal(result.tokens[0].marketCapUsd, 320_000);
  assert.equal(result.tokens[0].fdvUsd, 500_000);
  assert.equal(result.tokens[0].volume24hUsd, 30_000);
  assert.equal(result.tokens[0].change24hPercent, 5);
  assert.equal(result.tokens[1].marketCapUsd, null);
  assert.equal(result.tokens[1].fdvUsd, 500_000);
  assert.equal(result.tokens[1].change24hPercent, 0);
  assert.equal(result.tokens[1].volume24hUsd, 0);
  const legacy = structuredClone(result);
  for (const record of legacy.tokens) {
    for (const field of ["marketCapUsd", "fdvUsd", "change24hPercent", "volume24hUsd"]) delete record[field];
  }
  assert.deepEqual(alphaDiscoveryOutput.parse(legacy), legacy);
  assert.equal(discoveryReading("trending", next, now + 9 * 60_000).state, "stale");
});

test("recent has first-pool coverage and retains prior values through a rate limit", async () => {
  const next = await collectAlphaDiscovery("recent", null, { now, key: "sample-key", fetcher: async (url, init) => {
    assert.equal(url, "https://api.jup.ag/tokens/v2/recent");
    assert.equal(init.headers["x-api-key"], "sample-key");
    assert.equal(init.redirect, "manual");
    return Response.json([{ ...token, firstPool: null }, token]);
  } });
  const delayed = await collectAlphaDiscovery("recent", next, { now: now + 60_000,
    fetcher: async () => new Response(null, { status: 429 }) });
  assert.equal(next.tokens.length, 1);
  assert.equal(delayed.reason, "rate_limited");
  assert.equal(delayed.retrievedAt, now);
  assert.deepEqual(delayed.tokens, next.tokens);
});

test("Jupiter credentials stay on the documented host if its endpoint redirects", async () => {
  const result = await collectAlphaDiscovery("trending", null, { now, key: "sample-key", fetcher: async (url, init) => {
    assert.equal(new URL(url).hostname, "api.jup.ag");
    assert.equal(init.redirect, "manual");
    return new Response(null, { status: 307, headers: { Location: "https://example.org/"} });
  } });
  assert.equal(result.state, "unavailable");
  assert.deepEqual(result.tokens, []);
});
