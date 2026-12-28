import { historyRanges } from "./history.js";

const krakenPairs = { BTC: "XBTUSD", ETH: "ETHUSD", SOL: "SOLUSD" };
// HyperCore spot IDs use the pair index from spotMeta, not the token index or perpetual symbol.
const hyperliquidPairs = {
  BTC: { coin: "@142", base: "UBTC" },
  ETH: { coin: "@151", base: "UETH" },
  SOL: { coin: "@156", base: "USOL" },
  HYPE: { coin: "@107", base: "HYPE" },
};
const hyperliquidSource = pair => "Hyperliquid spot · " + pair.base + "/USDC";
const minutes = { "1m": 1, "5m": 5, "30m": 30, "1h": 60, "1d": 1440 };
const defaults = { "1D": "5m", "1W": "30m", "1M": "1d", ALL: "1d" };
const kraken = "Kraken spot";
const storedBars = 700;

export function spotProvider(env, id) {
  if (id === "HYPE" || (env?.HYPERLIQUID_SPOT_DATA === "1" && Object.hasOwn(hyperliquidPairs, id))) {
    return "hyperliquid";
  }
  if (env?.KRAKEN_MARKET_DATA === "1" && Object.hasOwn(krakenPairs, id)) return "kraken";
  return null;
}

export function isSpotCandleSource(id, source) {
  return (Object.hasOwn(hyperliquidPairs, id) && source === hyperliquidSource(hyperliquidPairs[id])) ||
    (Object.hasOwn(krakenPairs, id) && source === kraken);
}

export function spotInterval(range, requested) {
  if (!requested) return defaults[range];
  return Object.hasOwn(minutes, requested) ? requested : null;
}

function normalize(row, provider) {
  const values = provider === "kraken"
    ? [row?.[0] * 1000, row?.[1], row?.[2], row?.[3], row?.[4], row?.[6], row?.[7]]
    : [row?.t, row?.o, row?.h, row?.l, row?.c, row?.v, row?.n];
  const [at, open, high, low, close, volume, trades] = values.map(value => value == null || value === "" ? NaN : Number(value));
  if (!Number.isSafeInteger(at) || at <= 0 || ![open, high, low, close, volume, trades].every(Number.isFinite) ||
      low <= 0 || low > Math.min(open, close) || high < Math.max(open, close) || volume <= 0 || trades <= 0) return null;
  return { at, open, high, low, close, volume };
}

export async function loadSpotCandles(provider, id, interval, previous, now = Date.now()) {
  const duration = minutes[interval] * 60_000;
  const end = Math.floor(now / duration) * duration;
  const priorEnd = previous?.through ?? end - storedBars * duration;
  const start = Math.max(end - storedBars * duration, priorEnd - duration);
  const signal = AbortSignal.timeout(6500);
  let rows;
  if (provider === "kraken") {
    const query = new URLSearchParams({ pair: krakenPairs[id], interval: minutes[interval], since: start / 1000 });
    const response = await fetch("https://api.kraken.com/0/public/OHLC?" + query, { signal });
    if (!response.ok) throw new Error("Kraken market data unavailable");
    const data = await response.json();
    if (data.error?.length) throw new Error("Kraken returned a market data error");
    rows = Object.entries(data.result ?? {}).find(([key]) => key !== "last")?.[1];
  } else {
    const pair = Object.hasOwn(hyperliquidPairs, id) && hyperliquidPairs[id];
    if (!pair) throw new Error("Unsupported Hyperliquid spot market");
    const response = await fetch("https://api.hyperliquid.xyz/info", {
      method: "POST", headers: { "content-type": "application/json" }, signal,
      body: JSON.stringify({ type: "candleSnapshot", req: { coin: pair.coin, interval, startTime: start, endTime: end } }),
    });
    if (!response.ok) throw new Error("Hyperliquid spot market data unavailable");
    rows = await response.json();
    if (Array.isArray(rows) && rows.some(row => row?.s !== pair.coin || row?.i !== interval)) {
      throw new Error("Unexpected Hyperliquid spot market");
    }
  }
  if (!Array.isArray(rows)) throw new Error("Missing spot candle data");
  const candles = new Map((previous?.candles ?? []).map(item => [item.at, item]));
  for (const row of rows) {
    const item = normalize(row, provider);
    if (item && item.at % duration === 0 && item.at >= start && item.at + duration <= end) candles.set(item.at, item);
  }
  return { candles: [...candles.values()].sort((a, b) => a.at - b.at).slice(-storedBars), through: end };
}

export function spotCandleSeries(result, provider, id, range, interval, now = Date.now()) {
  const duration = minutes[interval] * 60_000;
  now = result.through ?? Math.floor(now / duration) * duration;
  const requestedFrom = historyRanges[range] == null ? null : now - historyRanges[range];
  const firstBucket = requestedFrom == null ? 0 : Math.ceil(requestedFrom / duration) * duration;
  const expectedBars = requestedFrom === null ? null : Math.max(0, Math.floor((now - firstBucket) / duration));
  const candles = (result.candles ?? []).filter(bar => bar.at >= firstBucket && bar.at + duration <= now);
  const observedFrom = candles[0]?.at ?? null;
  const observedTo = candles.at(-1)?.at ?? null;
  const missingBars = expectedBars === null ? null : Math.max(0, expectedBars - candles.length);
  const state = candles.length === 0 ? "unavailable" :
    missingBars === null || missingBars > 0 || result.retainedAt ? "partial" : "available";
  const pair = provider === "hyperliquid" ? hyperliquidPairs[id] : null;
  return { id, range, interval, kind: "candles", state, unit: pair ? "USDC" : "USD",
    source: pair ? hyperliquidSource(pair) : kraken,
    seriesId: pair ? `hyperliquid:spot:${pair.coin}:${interval}` : `kraken:spot:${krakenPairs[id]}:${interval}`,
    ...(pair && { volumeUnit: pair.base }),
    sourceUrl: provider === "kraken" ? "https://docs.kraken.com/exchange/guides/general/historical-data" :
      "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot",
    adjustedForSplits: false, candles, points: candles.map(bar => ({ at: bar.at, value: bar.close })),
    coverage: { requestedFrom, requestedTo: now, observedFrom, observedTo,
      ...(expectedBars !== null && { expectedBars, missingBars }) },
    ...(result.retainedAt && { retainedAt: result.retainedAt }) };
}
