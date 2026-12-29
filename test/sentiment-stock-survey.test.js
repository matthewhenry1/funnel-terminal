import assert from "node:assert/strict";
import test from "node:test";
import { collectStockOutlook, readStockOutlookRows, stockOutlookReading } from "../src/market/sentiment-stock-survey.js";

const now = Date.parse("2026-12-29T14:00:00Z");
const attribution = "Survey of Consumer Expectations. FRBNY disclaims responsibility.";
const rows = [
  [attribution], ["Expectations of higher stock prices"], [],
  [null, "Mean probability that U.S. stock prices will be higher one year from now"],
  [202611, 38.39], [202613, 22], [202612, 41], [202610, 40], [202608, 101],
];

test("stock outlook preserves the newest completed survey month and publisher credit", () => {
  assert.deepEqual(readStockOutlookRows(rows, now), {
    value: 38.39, observedAt: Date.parse("2026-11-01T00:00:00Z"), attribution,
  });
  assert.equal(readStockOutlookRows(rows.slice(1), now), null);
  assert.equal(stockOutlookReading({ state: "available", observedAt: now - 65 * 86_400_000 }, now).state, "stale");
});

test("stock outlook conditional reads preserve the prior observation and mark outages", async () => {
  const previous = { state: "available", value: 38.39, observedAt: Date.parse("2026-11-01T00:00:00Z"),
    publishedAt: now - 3600_000, retrievedAt: now - 1000 };
  const unchanged = await collectStockOutlook(previous, { now, fetcher: async (_url, { headers }) => {
    assert.equal(headers["If-Modified-Since"], new Date(previous.publishedAt).toUTCString());
    return new Response(null, { status: 304 });
  } });
  assert.equal(unchanged.value, previous.value);
  assert.equal(unchanged.retrievedAt, previous.retrievedAt);
  const stale = await collectStockOutlook(previous, { now, fetcher: async () => new Response(null, { status: 503 }) });
  assert.equal(stale.state, "stale");
  assert.equal(stale.observedAt, previous.observedAt);
});
