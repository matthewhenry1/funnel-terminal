import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";
import { tendies } from "../src/market/instruments.js";
import { selectTendiesPool, treasuryPoints } from "../src/market/sources.js";

const treasuryCsv = 'Date,"2 Yr","10 Yr"\n12/23/2026,4.05,4.21\n12/22/2026,4.01,4.18\n12/24/2026,4.10,N/A';
const pool = {
  chainId: "robinhood",
  baseToken: { address: tendies.contract.toLowerCase(), symbol: "TENDIES" },
  quoteToken: { symbol: "WETH" },
  pairAddress: "0x237609918f330add285b8bc5f8f2922283d1c4c5",
  priceUsd: "0.003250",
  liquidity: { usd: 140000 },
  priceChange: { h24: -0.05 },
  volume: { h24: 5000 },
};

test("Treasury CSV reads the 10-year column and excludes missing values", () => {
  assert.deepEqual(treasuryPoints(treasuryCsv), [
    { at: Date.UTC(2026, 11, 22), value: 4.18 },
    { at: Date.UTC(2026, 11, 23), value: 4.21 },
  ]);
  assert.throws(() => treasuryPoints("Date,2 Yr"), /missing 10-year/);
});

test("Tendies chooses the most liquid valid base pool for its chain and contract", () => {
  const richest = { ...pool, liquidity: { usd: 200000 } };
  assert.equal(selectTendiesPool([
    { ...richest, priceUsd: "" },
    { ...richest, chainId: "ethereum" },
    { ...richest, baseToken: { address: "0x9999" } },
    pool,
    richest,
  ]), richest);
  assert.equal(selectTendiesPool([]), undefined);
});

test("market endpoint supplies real-source values and represents provider failure independently", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    if (String(url).startsWith("https://home.treasury.gov/")) return new Response(treasuryCsv);
    if (String(url).includes("/latest/dex/pairs/")) return Response.json({ pairs: [pool] });
    return new Response(null, { status: 503 });
  });
  const request = () => worker.fetch(new Request("https://example.test/api/market-data"));
  const data = await (await request()).json();
  assert.equal(data.simulated, false);
  const treasury = data.quotes.find(({ id }) => id === "US10Y");
  assert.equal(treasury.change, 3);
  assert.equal(treasury.changeUnit, "bp");
  const token = data.quotes.find(({ id }) => id === tendies.id);
  assert.equal(token.value, 0.00325);
  assert.equal(token.market.liquidity, 140000);
  assert.equal(token.market.volume24h, 5000);
  assert.equal(token.change, -0.05);
  assert.equal(token.observation.observedAt, null);
  assert.ok(Number.isFinite(token.observation.retrievedAt));

  t.mock.method(globalThis, "fetch", async url => String(url).startsWith("https://api.dexscreener.com/")
    ? Response.json([]) : new Response(null, { status: 503 }));
  const failed = await request();
  assert.equal(failed.headers.get("Cache-Control"), "no-store");
  const { quotes } = await failed.json();
  assert.equal(quotes.find(({ id }) => id === "US10Y").state, "unavailable");
  assert.equal(quotes.find(({ id }) => id === tendies.id).state, "no-market");
});
