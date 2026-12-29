import assert from "node:assert/strict";
import test from "node:test";
import { collectUsFinancialStress } from "../src/market/sentiment-macro.js";

const now = Date.parse("2026-12-29T15:30:00Z");
const published = "Mon, 28 Dec 2026 15:00:15 GMT";
const csv = "Date,OFR FSI,Credit,United States\r\n2026-12-23,-2.255,-0.781,-1.087\r\n2026-12-24,-2.320,-0.784,-1.128\r\n";
const response = (body = csv, modifiedAt = published) => new Response(body, {
  headers: modifiedAt ? { "last-modified": modifiedAt, "content-type": "text/csv" } : { "content-type": "text/csv" },
});

test("OFR U.S. financial stress keeps the published regional value and separate dates", async () => {
  const value = await collectUsFinancialStress(null, { now, fetcher: async (url, options) => {
    assert.equal(url, "https://www.financialresearch.gov/financial-stress-index/data/fsi.csv");
    assert.equal(options.redirect, "manual");
    return response();
  } });
  assert.deepEqual(value, { state: "available", reason: null, value: -1.128, unit: "index_points",
    observedAt: Date.parse("2026-12-24"), publishedAt: Date.parse(published), retrievedAt: now,
    source: { name: "Office of Financial Research", url: "https://www.financialresearch.gov/financial-stress-index/regions/" } });
  const noPublicationTime = await collectUsFinancialStress(null, { now, fetcher: async () => response(csv, null) });
  assert.equal(noPublicationTime.publishedAt, null);
});

test("OFR U.S. financial stress preserves a stale reading when the source fails or regresses", async () => {
  const previous = await collectUsFinancialStress(null, { now, fetcher: async () => response() });
  const rateLimited = await collectUsFinancialStress(previous, { now: now + 1000, fetcher: async () => new Response(null, { status: 429 }) });
  assert.deepEqual(rateLimited, { ...previous, state: "stale", reason: "rate_limited" });
  const unchanged = await collectUsFinancialStress(rateLimited, { now: now + 2000, fetcher: async (url, options) => {
    assert.equal(options.headers["If-Modified-Since"], published);
    return new Response(null, { status: 304 });
  } });
  assert.deepEqual(unchanged, previous);
  const older = csv.trimEnd().split("\r\n").slice(0, 2).join("\r\n");
  const regressed = await collectUsFinancialStress(previous, { now, fetcher: async () => response(older) });
  assert.deepEqual(regressed, { ...previous, state: "stale", reason: "older_observation" });
  const delayed = await collectUsFinancialStress(null, { now: Date.parse("2027-01-04"), fetcher: async () => response() });
  assert.equal(delayed.reason, "observation_delayed");
  assert.equal(delayed.value, -1.128);
});

test("OFR U.S. financial stress rejects an altered scope, invalid date, or oversized response", async () => {
  for (const body of [csv.replace("United States", "Region"), csv.replace("2026-12-24", "2026-11-31"), "x".repeat(1024 * 1024 + 1)]) {
    const reading = await collectUsFinancialStress(null, { now, fetcher: async () => response(body) });
    assert.equal(reading.state, "unavailable");
    assert.equal(reading.reason, "invalid_observation");
    assert.equal(reading.value, null);
  }
});
