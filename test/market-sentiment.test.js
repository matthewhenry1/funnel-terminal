import assert from "node:assert/strict";
import test from "node:test";
import { alpacaDelay, alpacaSource } from "../src/market/alpaca.js";
import { day, listedBarsInWindow, minute } from "../src/market/listed-history.js";
import { collectCryptoSentiment, marketSentiment, sentimentEquityIds } from "../src/market/sentiment.js";
import { marketSentimentSchema } from "../src/market/sentiment-schema.js";

const now = Date.parse("2026-12-29T13:00:00Z");
const midnight = Date.parse("2026-12-29T00:00:00Z");

function dailyPrices() {
  return ["btc", "eth", "sol"].flatMap(asset => Array.from({ length: 39 }, (_, index) => ({
    asset, time: new Date(midnight - (39 - index) * day).toISOString(), PriceUSD: index === 38 ? "120" : "100",
  })));
}

function provider({ rows = dailyPrices(), indexAt = midnight, fail = false } = {}) {
  return async url => {
    const endpoint = new URL(url);
    if (fail) return Response.json({}, { status: 429 });
    if (endpoint.hostname === "community-api.coinmetrics.io") {
      assert.equal(endpoint.searchParams.get("assets"), "btc,eth,sol");
      assert.equal(endpoint.searchParams.get("metrics"), "PriceUSD");
      return Response.json({ data: rows });
    }
    assert.equal(endpoint.hostname, "api.alternative.me");
    return Response.json({ data: [{ value: "20", value_classification: "Extreme Fear",
      timestamp: String(indexAt / 1000) }] });
  };
}

function equityHistory(asOf = now) {
  const closes = listedBarsInWindow(asOf - 30 * day, asOf - alpacaDelay, "1d").map(bar => bar.closeAt);
  return sentimentEquityIds.map((id, index) => ({
    id, source: alpacaSource, interval: "30m", session: "regular", adjustedForSplits: true, unit: "USD",
    coverage: { lastSuccessAt: asOf - minute },
    candles: closes.map((at, atIndex) => ({
      at: at - 30 * minute, closeAt: at, complete: true, receivedAt: asOf - minute,
      close: atIndex < closes.length - 1 ? 100 : index === 0 ? 120 : 90,
    })),
  }));
}

test("crypto score aligns PriceUSD period end with BTC sentiment and exposes both measurements", async () => {
  const cryptoSnapshot = await collectCryptoSentiment(null, { now, fetcher: provider() });
  const payload = marketSentiment({ cryptoSnapshot, now });
  assert.equal(marketSentimentSchema.safeParse(payload).success, true);
  assert.equal(payload.crypto.value, 80);
  assert.equal(payload.crypto.momentum.value, 100);
  assert.equal(payload.crypto.observedAt, midnight);
  assert.equal(payload.crypto.window.from, midnight - 7 * day);
  assert.equal(payload.crypto.momentum.baseline.samples, 28);
  assert.deepEqual(payload.crypto.momentum.breadth, { positive: 3, total: 3 });
  assert.equal(payload.bitcoinIndex.value, 20);
  assert.deepEqual(payload.bitcoinIndex.source, {
    name: "Alternative.me", url: "https://alternative.me/crypto/fear-and-greed-index/",
  });
  assert.equal(payload.bitcoinIndex.scope, "BTC");
  assert.equal(payload.usEquities.value, null);
});

test("U.S. equity score uses the receipt time of the bars it actually incorporates", () => {
  const equityHistories = equityHistory();
  const lastSuccessAt = Date.parse("2026-12-28T20:35:00Z");
  const receivedAt = Date.parse("2026-12-28T21:17:00Z");
  for (const history of equityHistories) {
    history.state = "partial";
    history.coverage.lastSuccessAt = lastSuccessAt;
    for (const candle of history.candles) candle.receivedAt = candle.closeAt === Date.parse("2026-12-28T21:00:00Z")
      ? receivedAt : Math.min(candle.closeAt + 16 * minute, lastSuccessAt);
  }
  const { usEquities } = marketSentiment({ equityHistories, now });
  assert.equal(usEquities.state, "available");
  assert.equal(usEquities.retrievedAt, receivedAt);
  assert.equal(usEquities.observedAt, Date.parse("2026-12-28T21:00:00Z"));
});

test("U.S. equity score withholds outside the verified exchange-calendar years", () => {
  const future = Date.parse("2029-01-03T22:00:00Z");
  const equityHistories = equityHistory(future);
  assert(equityHistories[0].candles.length >= 17);
  const { usEquities } = marketSentiment({ equityHistories, now: future });
  assert.equal(usEquities.state, "unavailable");
  assert.equal(usEquities.reason, "session_calendar_unavailable");
  assert.equal(usEquities.value, null);
});

test("crypto blend withholds on incompatible dates or failed refresh while retaining attributed components", async () => {
  const atOpen = midnight + minute;
  const inputs = await collectCryptoSentiment(null, {
    now: atOpen, fetcher: provider({ indexAt: midnight - day }),
  });
  const outOfSync = marketSentiment({ cryptoSnapshot: inputs, now: atOpen });
  assert.equal(outOfSync.crypto.reason, "misaligned_observations");
  assert.equal(outOfSync.crypto.value, null);
  const stale = marketSentiment({ cryptoSnapshot: inputs, now });
  assert.equal(stale.crypto.value, null);
  assert.equal(stale.bitcoinIndex.state, "stale");

  const prior = await collectCryptoSentiment(null, { now, fetcher: provider() });
  const retained = await collectCryptoSentiment(prior, { now: now + minute, fetcher: provider({ fail: true }) });
  const payload = marketSentiment({ cryptoSnapshot: retained, now: now + minute });
  assert.equal(payload.crypto.value, null);
  assert.equal(payload.crypto.state, "stale");
  assert.equal(payload.crypto.momentum.reason, "rate_limited");
  assert.equal(payload.crypto.momentum.retrievedAt, now);
  assert.equal(payload.bitcoinIndex.value, 20);
});

test("crypto score requires every sample, rejecting gaps or contradictory marks", async () => {
  const rows = dailyPrices();
  for (const next of [
    rows.filter((row, index) => index !== 25),
    rows.concat({ ...rows[25], PriceUSD: "80" }),
  ]) {
    const cryptoSnapshot = await collectCryptoSentiment(null, { now, fetcher: provider({ rows: next }) });
    const payload = marketSentiment({ cryptoSnapshot, now });
    assert.equal(payload.crypto.momentum.state, "unavailable");
    assert.equal(payload.crypto.value, null);
    assert.equal(payload.bitcoinIndex.value, 20);
  }
});

test("U.S. equity score ranks synchronized regular-session closes and preserves the holiday window", () => {
  const equityHistories = equityHistory();
  const { usEquities } = marketSentiment({ equityHistories, now });
  assert.equal(usEquities.value, 100);
  assert.equal(usEquities.state, "available");
  assert.deepEqual(usEquities.breadth, { positive: 1, total: 2 });
  assert.equal(Math.round(usEquities.changePct), 5);
  assert.deepEqual(usEquities.window, {
    from: Date.parse("2026-12-24T18:00:00Z"),
    to: Date.parse("2026-12-28T21:00:00Z"),
  });
  assert.equal(usEquities.baseline.samples, 15);
  assert.equal(marketSentimentSchema.safeParse(marketSentiment({ equityHistories, now })).success, true);
});

test("equity scope refuses daily or incomplete bars and distinguishes delayed completed coverage", () => {
  const equityHistories = equityHistory();
  const other = { ...equityHistories[1], interval: "1d", session: "provider-daily" };
  assert.equal(marketSentiment({ equityHistories: [equityHistories[0], other], now }).usEquities.value, null);
  equityHistories[1].candles.at(-1).complete = false;
  const result = marketSentiment({ equityHistories, now }).usEquities;
  assert.equal(result.state, "stale");
  assert.equal(result.value, 50);
  assert.equal(result.observedAt, Date.parse("2026-12-24T18:00:00Z"));
  assert.equal(result.reason, "previous_completed_window");
});
