import { historyRanges } from "./history.js";

const krakenPairs = { BTC: "XBTUSD", ETH: "ETHUSD", SOL: "SOLUSD" };
const minutes = { "1m": 1, "5m": 5, "30m": 30, "1h": 60, "1d": 1440 };
const defaults = { "1D": "5m", "1W": "30m", "1M": "1d", ALL: "1d" };
const kraken = "Kraken spot";
const hyperliquid = "Hyperliquid spot · HYPE/USDC";
const storedBars = 700;

export function spotProvider(env, id) {
  if (id === "HYPE") return "hyperliquid";
  if (env?.KRAKEN_MARKET_DATA === "1" && Object.hasOwn(krakenPairs, id)) return "kraken";
  return null;
}

export function isSpotCandleSource(id, source) {
  return id === "HYPE" ? source === hyperliquid : Object.hasOwn(krakenPairs, id) && source === kraken;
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
    const response = await fetch("https://api.hyperliquid.xyz/info", {
      method: "POST", headers: { "content-type": "application/json" }, signal,
      body: JSON.stringify({ type: "candleSnapshot", req: { coin: "@107", interval, startTime: start, endTime: end } }),
    });
    if (!response.ok) throw new Error("Hyperliquid spot market data unavailable");
    rows = await response.json();
    if (Array.isArray(rows) && rows.some(row => row.s !== "@107" || row.i !== interval)) {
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
  now = result.through ?? now;
  const duration = minutes[interval] * 60_000;
  const requestedFrom = historyRanges[range] == null ? null : now - historyRanges[range];
  const firstBucket = requestedFrom == null ? 0 : Math.ceil(requestedFrom / duration) * duration;
  const candles = (result.candles ?? []).filter(bar => bar.at >= firstBucket && bar.at + duration <= now);
  const observedFrom = candles[0]?.at ?? null;
  const observedTo = candles.at(-1)?.at ?? null;
  const state = candles.length === 0 ? "unavailable" :
    requestedFrom == null || observedFrom > firstBucket || observedTo + duration < now || result.retainedAt ? "partial" : "available";
  return { id, range, interval, kind: "candles", state, unit: provider === "kraken" ? "USD" : "USDC",
    source: provider === "kraken" ? kraken : hyperliquid,
    sourceUrl: provider === "kraken" ? "https://docs.kraken.com/exchange/guides/general/historical-data" :
      "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot",
    adjustedForSplits: false, candles, points: candles.map(bar => ({ at: bar.at, value: bar.close })),
    coverage: { requestedFrom, requestedTo: now, observedFrom, observedTo },
    ...(result.retainedAt && { retainedAt: result.retainedAt }) };
}
