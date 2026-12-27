import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWtiPoints, wtiQuote, wtiSource } from "../src/market/macro.js";

test("EIA WTI CSV skips missing periods and keeps valid zero and negative observations", () => {
  assert.deepEqual(parseWtiPoints([
    "observation_date,DCOILWTICO",
    "2020-04-22,13.64",
    "2020-04-21,",
    "2020-04-20,-36.98",
    "2020-02-31,1.99",
    "2020-04-17,0.00",
  ].join("\n")), [
    { at: Date.UTC(2020, 3, 17), value: 0 },
    { at: Date.UTC(2020, 3, 20), value: -36.98 },
    { at: Date.UTC(2020, 3, 22), value: 13.64 },
  ]);
  assert.throws(() => parseWtiPoints("observation_date,OTHER\n2026-12-22,86.64"), /Unexpected WTI/);
});

test("WTI tracks observation date independently from retrieval and compares adjacent observations", async t => {
  const currentTime = Date.UTC(2026, 11, 27, 18);
  t.mock.method(Date, "now", () => currentTime);
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.searchParams.get("id"), "DCOILWTICO");
    assert.equal(url.searchParams.get("cosd"), "2026-10-18");
    return new Response("observation_date,DCOILWTICO\n2026-12-21,84.00\n2026-12-22,86.10");
  });

  const quote = await wtiQuote();
  assert.deepEqual(quote.observation, {
    source: wtiSource, observedAt: Date.UTC(2026, 11, 22), retrievedAt: currentTime,
    freshness: "daily", isStale: false,
  });
  assert.equal(quote.id, "WTI");
  assert.equal(quote.value, 86.1);
  assert.equal(quote.unit, "USD/bbl");
  assert.ok(Math.abs(quote.change - 2.5) < 1e-10);
});

test("WTI attributes the public-domain mirror after a primary feed error", async t => {
  t.mock.method(Date, "now", () => Date.UTC(2026, 11, 27));
  t.mock.method(globalThis, "fetch", async url => String(url).startsWith("https://fred.stlouisfed.org/")
    ? new Response(null, { status: 503 })
    : new Response("Date,Price\r\n2026-12-21,84.47\r\n2026-12-22,86.64"));
  const quote = await wtiQuote();
  assert.match(quote.source, /via DataHub/);
  assert.equal(quote.observation.source, quote.source);
  assert.equal(quote.value, 86.64);
});
