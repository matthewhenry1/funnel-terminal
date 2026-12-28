import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";
import { tendies } from "../src/market/instruments.js";
import { treasuryPoints } from "../src/market/sources.js";
import { tendiesPoolSource } from "../src/market/tendies.js";

const treasuryCsv = 'Date,"2 Yr","10 Yr"\n12/23/2026,4.05,4.21\n12/22/2026,4.01,4.18\n12/24/2026,4.10,N/A';

test("Treasury CSV reads the 10-year column and excludes missing values", () => {
  assert.deepEqual(treasuryPoints(treasuryCsv), [
    { at: Date.UTC(2026, 11, 22), value: 4.18 },
    { at: Date.UTC(2026, 11, 23), value: 4.21 },
  ]);
  assert.throws(() => treasuryPoints("Date,2 Yr"), /missing 10-year/);
});

test("market endpoint supplies real-source values and represents provider failure independently", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    assert.doesNotMatch(String(url), /dexscreener/);
    if (String(url).startsWith("https://home.treasury.gov/")) return new Response(treasuryCsv);
    return new Response(null, { status: 503 });
  });
  const request = () => worker.fetch(new Request("https://example.test/api/market-data"));
  const data = await (await request()).json();
  assert.equal(data.simulated, false);
  const treasury = data.quotes.find(({ id }) => id === "US10Y");
  assert.equal(treasury.change, 3);
  assert.equal(treasury.changeUnit, "bp");
  const token = data.quotes.find(({ id }) => id === tendies.id);
  assert.equal(token.source, tendiesPoolSource);
  assert.equal(token.state, "unavailable");

  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const failed = await request();
  assert.equal(failed.headers.get("Cache-Control"), "private, no-store");
  const { quotes } = await failed.json();
  assert.equal(quotes.find(({ id }) => id === "US10Y").state, "unavailable");
  assert.equal(quotes.find(({ id }) => id === tendies.id).state, "unavailable");
});
