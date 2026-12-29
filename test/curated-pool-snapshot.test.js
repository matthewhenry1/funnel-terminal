import assert from "node:assert/strict";
import test from "node:test";
import { collectPoolSnapshot, marketSnapshotReading, poolSnapshotInterval, refreshMarketSnapshot } from "../src/onchain/curated-pool-snapshot.js";
import { curatedMarkets } from "../src/onchain/curated-markets.js";

const market = curatedMarkets[0];
const now = 1_798_553_000_000;
const sourcePair = { chainId: "robinhood", pairAddress: market.pool.toUpperCase(),
  baseToken: { address: market.token }, quoteToken: { address: market.quoteToken },
  priceUsd: "0.002866", priceChange: { h24: -6.91 }, volume: { h24: 0 }, liquidity: { usd: 212810.29 }, marketCap: 2300000, fdv: 2727897 };

test("published exact pool data preserves zero activity and rejects a different venue or token direction", async () => {
  const fetcher = async url => {
    assert.equal(url, "https://api.dexscreener.com/latest/dex/pairs/robinhood/" + market.pool);
    return Response.json({ pairs: [
      { ...sourcePair, pairAddress: market.token, priceUsd: "100" },
      { ...sourcePair, baseToken: sourcePair.quoteToken, quoteToken: sourcePair.baseToken, priceUsd: "99" },
      sourcePair,
    ] });
  };
  const result = await collectPoolSnapshot(market, null, { fetcher, now: () => now });
  const reading = marketSnapshotReading(result, now);
  assert.equal(reading.state, "available");
  assert.equal(reading.priceUsd, 0.002866);
  assert.equal(reading.change24hPercent, -6.91);
  assert.equal(reading.volume24hUsd, 0);
  assert.equal(reading.liquidityUsd, 212810.29);
  assert.equal(reading.marketCapUsd, 2300000);
  assert.equal(reading.fdvUsd, 2727897);
});

test("invalid identity and rate limits leave the last reading visibly stale", async () => {
  const previous = await collectPoolSnapshot(market, null, { fetcher: async () => Response.json({ pairs: [sourcePair] }),
    now: () => now });
  const bad = await collectPoolSnapshot(market, previous, {
    fetcher: async () => Response.json({ pairs: [{ ...sourcePair, chainId: "ethereum" }] }), now: () => now + 2000,
  });
  assert.equal(bad.reason, "pool_identity_unverified");
  assert.equal(marketSnapshotReading(bad, now + 2000).state, "stale");
  assert.equal(marketSnapshotReading(bad, now + 2000).retrievedAt, now);
  const limited = await collectPoolSnapshot(market, null, {
    fetcher: async () => new Response(null, { status: 429 }), now: () => now,
  });
  assert.equal(limited.reason, "rate_limited");
  assert.equal(marketSnapshotReading(limited, now), null);
  assert.equal(marketSnapshotReading(previous, now + 4 * poolSnapshotInterval).state, "stale");
});

test("provider throttling uses a bounded CoinMarketCap fallback with exact reversed-pair semantics", async () => {
  let at = now;
  let recovered = false;
  const requests = [];
  const fetcher = async (url, options) => {
    requests.push(url);
    if (url.includes("dexscreener")) return recovered ? Response.json({ pairs: [sourcePair] }) : new Response(null, { status: 429 });
    assert.equal(options.headers["X-CMC_PRO_API_KEY"], "fixture");
    const query = new URL(url).searchParams;
    assert.equal(query.get("network_id"), "300");
    return Response.json({ status: { error_code: "0" }, data: [
      { network_id: "300", contract_address: market.pool, base_asset_contract_address: market.quoteToken,
        quote_asset_contract_address: market.token, quote: [{ convert_id: "2781", price: 1600,
          price_by_quote_asset: 500_000, last_updated: new Date(at).toISOString(),
          volume_24h: 10, liquidity: 100, percent_change_price_24h: 0.25, fully_diluted_value: 60 }] },
    ] });
  };
  const options = { apiKey: "fixture", fetcher, now: () => at };
  const first = await refreshMarketSnapshot(market, null, options);
  assert.equal(first.dexReason, "rate_limited");
  assert.equal(first.snapshot.priceUsd, 0.0032);
  assert.equal(first.snapshot.change24hPercent, null);
  assert.equal(first.snapshot.fdvUsd, null);
  assert.equal(first.snapshot.marketCapUsd ?? null, null);
  assert.equal(first.snapshot.baseAssetMetrics, "provider_pair_reversed");
  assert.equal(first.snapshot.liquidityUsd, 100);
  at += 10 * 60_000;
  const second = await refreshMarketSnapshot(market, first, options);
  assert.equal(requests.length, 3);
  assert.equal(second.snapshot.retrievedAt, now);
  assert.equal(marketSnapshotReading(second, at).state, "available");
  at += 10 * 60_000;
  const next = await refreshMarketSnapshot(market, second, options);
  assert.equal(requests.length, 5);
  assert.equal(next.snapshot.retrievedAt, at);
  const freshFallback = next.snapshot;
  recovered = true;
  at += 10 * 60_000;
  const direct = await refreshMarketSnapshot(market, next, options);
  assert.equal(direct.snapshot.source, "DEX Screener");
  recovered = false;
  at += poolSnapshotInterval;
  const throttledAgain = await refreshMarketSnapshot(market, direct, options);
  assert.deepEqual(throttledAgain.snapshot, freshFallback);
  assert.equal(marketSnapshotReading(throttledAgain, at).state, "available");
  assert.equal(requests.length, 7);
});
