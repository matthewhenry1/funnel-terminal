import assert from "node:assert/strict";
import test from "node:test";
import { collectPoolSnapshot, marketSnapshotReading, poolSnapshotInterval } from "../src/onchain/curated-pool-snapshot.js";
import { curatedMarkets } from "../src/onchain/curated-markets.js";

const market = curatedMarkets[0];
const now = 1_798_553_000_000;
const sourcePair = { chainId: "robinhood", pairAddress: market.pool.toUpperCase(),
  baseToken: { address: market.token }, quoteToken: { address: market.quoteToken },
  priceUsd: "0.002866", priceChange: { h24: -6.91 }, volume: { h24: 0 }, liquidity: { usd: 212810.29 }, fdv: 2727897 };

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
