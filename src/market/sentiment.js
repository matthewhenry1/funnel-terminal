import { alpacaBarsUrl, alpacaDelay, alpacaSessionDate, alpacaSource } from "./alpaca.js";
import { cryptoArchiveLicense, cryptoArchiveSource } from "./crypto-archive.js";
import { day, listedBarsInWindow, minute } from "./listed-history.js";
import { equityCalendarCovers } from "./us-equity-sessions.js";

const cryptoIds = ["BTC", "ETH", "SOL"];
export const sentimentEquityIds = ["SPY", "QQQ"];

const cryptoMethod = {
  id: "crypto_momentum_v1", constituents: cryptoIds,
  windowLength: 7, windowUnit: "utc_days", comparisonWindows: 28,
  source: { name: cryptoArchiveSource, url: "https://github.com/coinmetrics/data", license: cryptoArchiveLicense },
};
const equityMethod = {
  id: "us_equity_momentum_v1", constituents: sentimentEquityIds,
  windowLength: 1, windowUnit: "regular_sessions", comparisonWindows: 15,
  source: { name: alpacaSource, url: alpacaBarsUrl },
};
const bitcoinSource = { name: "Alternative.me", url: "https://alternative.me/crypto/fear-and-greed-index/" };
const weights = { momentum: 0.75, bitcoinIndex: 0.25 };
const references = [
  { name: "CoinMarketCap Crypto Fear & Greed", url: "https://coinmarketcap.com/charts/fear-and-greed-index/" },
  { name: "CNN Fear & Greed", url: "https://www.cnn.com/markets/fear-and-greed" },
];

function emptyMomentum(method, reason) {
  return {
    method: method.id, state: "unavailable", reason, value: null, observedAt: null, retrievedAt: null,
    window: null, baseline: null, components: [], breadth: null, changePct: null,
    universe: method.constituents, windowLength: method.windowLength, windowUnit: method.windowUnit, source: method.source,
  };
}

function emptyBitcoinIndex(reason) {
  return { state: "unavailable", reason, value: null, classification: null, observedAt: null,
    retrievedAt: null, source: bitcoinSource, scope: "BTC" };
}

function markUnavailable(candidate, previous) {
  if (previous?.value != null && (candidate.value == null || candidate.observedAt < previous.observedAt)) {
    return { ...previous, state: "stale", reason: candidate.reason ?? "older_observation" };
  }
  return candidate;
}

function utcMidnight(at) {
  return Math.floor(at / day) * day;
}

function readDailyFreshness(reading, now) {
  const expectedAt = utcMidnight(now - 10 * minute);
  if (reading.value == null || reading.state !== "available" || reading.observedAt >= expectedAt) return reading;
  return { ...reading, state: "stale", reason: "previous_completed_window" };
}

function scoreMomentum(method, times, marks, reason = null) {
  const required = method.windowLength + method.comparisonWindows + 1;
  const windowTimes = times.slice(-required);
  if (windowTimes.length !== required) return emptyMomentum(method, "incomplete_history");

  const inputs = method.constituents.map(id => windowTimes.map(at => marks.get(id)?.get(at)));
  if (inputs.some(series => series.some(mark => !Number.isFinite(mark?.value) || mark.value <= 0))) {
    return emptyMomentum(method, "incomplete_history");
  }

  const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const calculateReturns = index => inputs.map(prices => (prices[index].value / prices[index - method.windowLength].value - 1) * 100);
  const latestReturns = calculateReturns(required - 1);
  const samples = Array.from({ length: method.comparisonWindows }, (_, index) =>
    average(calculateReturns(index + method.windowLength)));
  const changePct = average(latestReturns);
  if (!Number.isFinite(changePct) || !samples.every(Number.isFinite)) return emptyMomentum(method, "invalid_returns");

  const rank = samples.reduce((sum, sample) => sum + (sample < changePct ? 1 : sample === changePct ? 0.5 : 0), 0);
  const observedAt = windowTimes.at(-1);
  const retrievedAt = Math.max(...inputs.flatMap(series => series.map(mark => mark.retrievedAt)));
  return {
    ...emptyMomentum(method, null), state: reason ? "stale" : "available", reason,
    value: Math.round(rank * 100 / samples.length), changePct, observedAt, retrievedAt,
    window: { from: windowTimes.at(-1 - method.windowLength), to: observedAt },
    baseline: { from: windowTimes[0], to: windowTimes.at(-2), samples: samples.length },
    components: method.constituents.map((id, index) => ({ id, changePct: latestReturns[index] })),
    breadth: { positive: latestReturns.filter(value => value > 0).length, total: latestReturns.length },
  };
}

async function queryCryptoMomentum(now, fetcher) {
  const through = utcMidnight(now);
  const url = new URL("https://community-api.coinmetrics.io/v4/timeseries/asset-metrics");
  const count = cryptoMethod.comparisonWindows + cryptoMethod.windowLength + 4;
  url.search = new URLSearchParams({ assets: cryptoIds.join(",").toLowerCase(), metrics: "PriceUSD",
    frequency: "1d", start_time: new Date(through - count * day).toISOString(), page_size: "150" });
  const response = await fetcher(url, { signal: AbortSignal.timeout(6500) });
  if (!response.ok) return emptyMomentum(cryptoMethod, response.status === 429 ? "rate_limited" : "source_unavailable");
  const data = await response.json();
  if (!Array.isArray(data?.data) || data.next_page_url) return emptyMomentum(cryptoMethod, "incomplete_history");

  const marks = new Map(cryptoIds.map(id => [id, new Map()]));
  for (const row of data.data) {
    const series = marks.get(typeof row?.asset === "string" ? row.asset.toUpperCase() : "");
    // PriceUSD labels the start of the UTC day it prices at the following midnight.
    const at = Date.parse(row?.time) + day;
    const value = typeof row?.PriceUSD === "string" ? Number(row.PriceUSD) : NaN;
    if (!series || at % day !== 0 || at > now || !Number.isFinite(value) || value <= 0) continue;
    if (series.has(at) && series.get(at).value !== value) return emptyMomentum(cryptoMethod, "conflicting_observations");
    series.set(at, { value, retrievedAt: now });
  }
  const times = Array.from({ length: count }, (_, index) => through - (count - index - 1) * day);
  if (!cryptoIds.every(id => marks.get(id).has(through))) times.pop();
  return readDailyFreshness(scoreMomentum(cryptoMethod, times, marks), now);
}

async function queryBitcoinIndex(now, fetcher) {
  const response = await fetcher("https://api.alternative.me/fng/?limit=1", { signal: AbortSignal.timeout(6500) });
  if (!response.ok) return emptyBitcoinIndex(response.status === 429 ? "rate_limited" : "source_unavailable");
  const item = (await response.json())?.data?.[0];
  const observedAt = /^\d{10}$/.test(item?.timestamp) ? Number(item.timestamp) * 1000 : NaN;
  const value = /^\d{1,3}$/.test(item?.value) ? Number(item.value) : NaN;
  const labels = ["Extreme Fear", "Fear", "Neutral", "Greed", "Extreme Greed"];
  if (observedAt % day !== 0 || observedAt > now || !Number.isInteger(value) || value > 100 ||
      !labels.includes(item?.value_classification)) return emptyBitcoinIndex("invalid_observation");
  return readDailyFreshness({ ...emptyBitcoinIndex(null), state: "available", value,
    classification: item.value_classification, observedAt, retrievedAt: now }, now);
}

export async function collectCryptoSentiment(previous, { now = Date.now(), fetcher = fetch } = {}) {
  const [momentum, bitcoinIndex] = await Promise.all([
    queryCryptoMomentum(now, fetcher).catch(() => emptyMomentum(cryptoMethod, "source_unavailable")),
    queryBitcoinIndex(now, fetcher).catch(() => emptyBitcoinIndex("source_unavailable")),
  ]);
  return {
    momentum: markUnavailable(momentum, previous?.momentum),
    bitcoinIndex: markUnavailable(bitcoinIndex, previous?.bitcoinIndex),
  };
}

function usEquitySentiment(histories, now) {
  if (!equityCalendarCovers(alpacaSessionDate(now))) return emptyMomentum(equityMethod, "session_calendar_unavailable");
  const marks = new Map();
  for (const id of sentimentEquityIds) {
    const item = histories.find(series => series?.id === id);
    if (!item || item.source !== alpacaSource || item.interval !== "30m" || item.session !== "regular" ||
        item.adjustedForSplits !== true || item.unit !== "USD" ||
        !Array.isArray(item.candles)) return emptyMomentum(equityMethod, "source_unavailable");
    marks.set(id, new Map(item.candles.filter(candle => candle?.complete === true &&
      candle.at === candle.closeAt - 30 * minute && Number.isSafeInteger(candle.receivedAt) &&
      candle.receivedAt >= candle.closeAt && candle.receivedAt <= now && candle.closeAt <= now - alpacaDelay)
      .map(candle => [candle.closeAt, { value: candle.close, retrievedAt: candle.receivedAt }])));
  }

  const expected = listedBarsInWindow(now - 40 * day, now - alpacaDelay, "1d").map(bar => bar.closeAt);
  const through = expected.at(-1);
  if (through == null) return emptyMomentum(equityMethod, "session_calendar_unavailable");
  const latestPresent = sentimentEquityIds.every(id => marks.get(id).has(through));
  return scoreMomentum(equityMethod, latestPresent ? expected : expected.slice(0, -1), marks,
    latestPresent ? null : "previous_completed_window");
}

export function marketSentiment({ cryptoSnapshot, equityHistories = [], now = Date.now() } = {}) {
  const momentum = readDailyFreshness(cryptoSnapshot?.momentum ?? emptyMomentum(cryptoMethod, "pending_collection"), now);
  const bitcoinIndex = readDailyFreshness(cryptoSnapshot?.bitcoinIndex ?? emptyBitcoinIndex("pending_collection"), now);
  const inputsCurrent = momentum.state === "available" && bitcoinIndex.state === "available";
  const aligned = momentum.observedAt === bitcoinIndex.observedAt;
  const complete = inputsCurrent && aligned;
  const stale = momentum.state === "stale" || bitcoinIndex.state === "stale";
  const crypto = {
    method: "crypto_sentiment_v1",
    state: complete ? "available" : stale ? "stale" : "unavailable",
    reason: complete ? null : inputsCurrent ? "misaligned_observations" : "missing_current_inputs",
    value: complete ? Math.round(weights.momentum * momentum.value + weights.bitcoinIndex * bitcoinIndex.value) : null,
    observedAt: complete ? momentum.observedAt : null,
    retrievedAt: complete ? Math.min(momentum.retrievedAt, bitcoinIndex.retrievedAt) : null,
    window: complete ? momentum.window : null,
    weights, momentum,
  };
  return { schemaVersion: 1, crypto, usEquities: usEquitySentiment(equityHistories, now), bitcoinIndex, references };
}
