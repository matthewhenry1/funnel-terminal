import { queryCmcFearGreed } from "./sentiment-crypto-indicators.js";
import { stockOutlookReading } from "./sentiment-stock-survey.js";
import { collectUsFinancialStress } from "./sentiment-macro.js";

const day = 86_400_000;

const alternativeSource = { name: "Alternative.me", url: "https://alternative.me/crypto/fear-and-greed-index/" };
const cmcSource = { name: "CoinMarketCap", url: "https://coinmarketcap.com/charts/fear-and-greed-index/" };
const ofrSource = { name: "Office of Financial Research", url: "https://www.financialresearch.gov/financial-stress-index/regions/" };
const references = [
  { name: "CNN Fear & Greed", url: "https://www.cnn.com/markets/fear-and-greed" },
  { name: "AAII Investor Sentiment", url: "https://www.aaii.com/sentimentsurvey" },
];
const classifications = new Set(["Extreme Fear", "Fear", "Neutral", "Greed", "Extreme Greed"]);

function unavailable(source, reason = "pending_collection") {
  return { state: "unavailable", reason, value: null, classification: null, observedAt: null, retrievedAt: null, source };
}

function unavailableStress() {
  const { classification, ...fields } = unavailable(ofrSource);
  return { ...fields, unit: "index_points", publishedAt: null };
}

async function queryBitcoinFearGreed(now, fetcher) {
  try {
    const response = await fetcher("https://api.alternative.me/fng/?limit=1", { signal: AbortSignal.timeout(6500) });
    if (!response.ok) return unavailable(alternativeSource, response.status === 429 ? "rate_limited" : "source_unavailable");
    const item = (await response.json())?.data?.[0];
    const observedAt = /^\d{10}$/.test(item?.timestamp) ? Number(item.timestamp) * 1000 : NaN;
    const value = /^\d{1,3}$/.test(item?.value) ? Number(item.value) : NaN;
    if (!Number.isSafeInteger(observedAt) || observedAt > now || !Number.isInteger(value) || value > 100 ||
        !classifications.has(item?.value_classification)) return unavailable(alternativeSource, "invalid_observation");
    return { state: "available", reason: null, value, observedAt, retrievedAt: now,
      classification: item.value_classification, source: alternativeSource };
  } catch {
    return unavailable(alternativeSource, "source_unavailable");
  }
}

function keepLast(current, previous) {
  if (previous?.value != null && (current.value == null || current.observedAt < previous.observedAt)) {
    return { ...previous, state: "stale", reason: current.reason ?? "older_observation" };
  }
  return current;
}

function freshness(reading, now, maxAge) {
  if (reading.state !== "available" || reading.observedAt == null || now - reading.observedAt <= maxAge) return reading;
  return { ...reading, state: "stale", reason: "previous_observation" };
}

export async function collectMarketSentiment(previous, { apiKey, now = Date.now(), fetcher = fetch } = {}) {
  const [bitcoin, coinMarketCap, usFinancialStress] = await Promise.all([
    queryBitcoinFearGreed(now, fetcher),
    queryCmcFearGreed({ apiKey, fetcher, clock: () => now }),
    collectUsFinancialStress(previous?.usFinancialStress, { now, fetcher }),
  ]);
  return {
    bitcoin: keepLast(bitcoin, previous?.bitcoin),
    coinMarketCap: apiKey?.trim() ? keepLast(coinMarketCap, previous?.coinMarketCap) : coinMarketCap,
    usFinancialStress,
  };
}

export function marketSentiment(snapshot, { cmcConfigured = false, stockOutlook, now = Date.now() } = {}) {
  const coinMarketCap = cmcConfigured
    ? snapshot?.coinMarketCap ?? unavailable(cmcSource)
    : unavailable(cmcSource, "credential_unconfigured");
  return {
    schemaVersion: 3,
    bitcoin: freshness(snapshot?.bitcoin ?? unavailable(alternativeSource), now, 2 * day),
    coinMarketCap: freshness(coinMarketCap, now, 2 * day),
    usStockOutlook: stockOutlookReading(stockOutlook, now),
    usFinancialStress: freshness(snapshot?.usFinancialStress ?? unavailableStress(), now, 7 * day),
    references,
  };
}
