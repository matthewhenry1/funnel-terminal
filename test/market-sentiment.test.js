import assert from "node:assert/strict";
import test from "node:test";
import { collectMarketSentiment, marketSentiment } from "../src/market/sentiment.js";
import { marketSentimentSchema } from "../src/market/sentiment-schema.js";

const now = Date.parse("2026-12-29T14:00:00Z");
const day = 86_400_000;

test("sentiment preserves independent published readings in their native units", async () => {
  const calls = [];
  const fetcher = async (input, request) => {
    const url = new URL(input);
    calls.push(url.hostname);
    if (url.hostname === "api.alternative.me") return Response.json({
      data: [{ timestamp: "1798502400", value: "12", value_classification: "Extreme Fear" }],
    });
    if (url.hostname === "pro-api.coinmarketcap.com") {
      assert.equal(request.headers["X-CMC_PRO_API_KEY"], "test-credential");
      return Response.json({ status: { error_code: 0 },
        data: { value: 13, value_classification: "Extreme Fear", update_time: "2026-12-29T13:08:00Z" } });
    }
    assert.equal(url.hostname, "www.financialresearch.gov");
    return new Response("Date,OFR FSI,United States\n2026-12-24,-2.32,-1.128\n",
      { headers: { "Last-Modified": "Mon, 28 Dec 2026 15:00:15 GMT" } });
  };
  const cache = await collectMarketSentiment(null, { apiKey: "test-credential", now, fetcher });
  const stockOutlook = { state: "available", reason: null, value: 38, unit: "percent", observedAt: now - 20 * day,
    retrievedAt: now, publishedAt: null, attribution: "Survey of Consumer Expectations",
    source: { name: "New York Fed", url: "https://www.newyorkfed.org/microeconomics/sce" } };
  const reading = marketSentimentSchema.parse(marketSentiment(cache, { cmcConfigured: true, stockOutlook, now }));
  assert.deepEqual(reading.usStockOutlook, stockOutlook);
  assert.deepEqual(calls.sort(), ["api.alternative.me", "pro-api.coinmarketcap.com", "www.financialresearch.gov"]);
  assert.equal(reading.bitcoin.value, 12);
  assert.equal(reading.coinMarketCap.value, 13);
  assert.equal(reading.usFinancialStress.value, -1.128);
  assert.equal(reading.usFinancialStress.unit, "index_points");
  assert.equal(reading.usFinancialStress.publishedAt, Date.parse("2026-12-28T15:00:15Z"));
  assert.equal(marketSentiment(cache, { cmcConfigured: true, now: now + 3 * day }).bitcoin.state, "stale");
  assert.equal(marketSentiment(cache, { now }).coinMarketCap.reason, "credential_unconfigured");
  assert.equal(marketSentiment(cache, { now }).coinMarketCap.value, null);
});

test("sentiment exposes a missing CoinMarketCap key and retains attributed readings through outages", async () => {
  const calls = [];
  const fetcher = async input => {
    calls.push(new URL(input).hostname);
    return new Response(null, { status: 429 });
  };
  const prior = {
    bitcoin: { state: "available", value: 12, classification: "Extreme Fear", observedAt: now - day,
      retrievedAt: now - day / 2, source: { name: "Alternative.me", url: "https://alternative.me/crypto/fear-and-greed-index/" } },
  };
  const cache = await collectMarketSentiment(prior, { now, fetcher });
  const reading = marketSentimentSchema.parse(marketSentiment(cache, { now }));
  assert.deepEqual(calls.sort(), ["api.alternative.me", "www.financialresearch.gov"]);
  assert.equal(reading.bitcoin.value, 12);
  assert.equal(reading.bitcoin.state, "stale");
  assert.equal(reading.bitcoin.retrievedAt, prior.bitcoin.retrievedAt);
  assert.equal(reading.coinMarketCap.reason, "credential_unconfigured");
  assert.equal(reading.usFinancialStress.value, null);
});
