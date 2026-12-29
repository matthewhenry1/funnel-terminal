import assert from "node:assert/strict";
import test from "node:test";
import { queryCmcFearGreed } from "../src/market/sentiment-crypto-indicators.js";

const endpoint = "https://pro-api.coinmarketcap.com/v3/fear-and-greed/latest";
const providerUpdate = "2026-12-29T13:08:00.000Z";
const now = Date.parse("2026-12-29T13:25:00.000Z");
const apiKey = "test-private-key";
const latest = { value: 13, value_classification: "Extreme fear", update_time: providerUpdate };

test("CMC uses only its authenticated latest endpoint and preserves the published reading and timestamp", async () => {
  const reading = await queryCmcFearGreed({
    apiKey, clock: () => now, fetcher: async (url, init) => {
      assert.equal(url, endpoint);
      assert.equal(init.headers["X-CMC_PRO_API_KEY"], apiKey);
      assert.equal(init.redirect, "manual");
      return Response.json({ data: latest, status: { error_code: "0", timestamp: "2026-12-29T13:24:59.000Z" } });
    },
  });
  assert.deepEqual(reading, { state: "available", reason: null, value: 13, classification: "Extreme fear",
    observedAt: Date.parse(providerUpdate), retrievedAt: now,
    source: { name: "CoinMarketCap", url: "https://coinmarketcap.com/charts/fear-and-greed-index/" } });
  assert.equal(JSON.stringify(reading).includes(apiKey), false);
});

test("CMC stays unconfigured without credentials and makes no fallback calls when limited or unauthorized", async () => {
  const missing = await queryCmcFearGreed({ apiKey: " ", fetcher: () => assert.fail("unexpected upstream request") });
  assert.equal(missing.reason, "credential_unconfigured");
  assert.equal(missing.value, null);
  for (const [status, reason] of [[401, "credential_rejected"], [403, "credential_rejected"], [429, "rate_limited"], [503, "source_unavailable"]]) {
    let requests = 0;
    const result = await queryCmcFearGreed({ apiKey, fetcher: async url => {
      requests++;
      assert.equal(url, endpoint);
      return Response.json({ status: { error_message: apiKey } }, { status });
    } });
    assert.equal(result.reason, reason);
    assert.equal(result.value, null);
    assert.equal(requests, 1);
    assert.equal(JSON.stringify(result).includes(apiKey), false);
  }
});

test("CMC rejects malformed readings, invalid classification and future provider timestamps", async () => {
  for (const data of [
    { ...latest, value: 101 }, { ...latest, value: 13.5 }, { ...latest, value: "13" },
    { ...latest, update_time: null }, { ...latest, update_time: "2027-01-01T00:00:00.000Z" },
    { ...latest, value_classification: "Unknown" }, [latest],
  ]) {
    const result = await queryCmcFearGreed({ apiKey, clock: () => now,
      fetcher: async () => Response.json({ data, status: { error_code: "0" } }) });
    assert.equal(result.state, "unavailable");
    assert.equal(result.reason, "invalid_observation");
  }
});
