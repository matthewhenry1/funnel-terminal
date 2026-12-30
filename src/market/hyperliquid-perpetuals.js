import { perpetualMarket } from "./venue-markets.js";

export const perpetualRanges = { "1D": ["5m", 300_000, 288], "1W": ["1h", 3_600_000, 168], "1M": ["1d", 86_400_000, 30] };
export const perpetualSource = "Hyperliquid · trade[XYZ]";

function finite(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function positive(value) {
  const number = finite(value);
  return number > 0 ? number : null;
}

export async function hyperliquidInfo(body, fetcher = fetch, read = null) {
  const url = "https://api.hyperliquid.xyz/info";
  const options = {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(6_500),
  };
  if (read) return read(fetcher, url, options);
  const response = await fetcher(url, options);
  if (!response.ok) throw new Error("Hyperliquid info HTTP " + response.status);
  return response.json();
}

async function readContext({ coin, dex }) {
  const result = await hyperliquidInfo({ type: "metaAndAssetCtxs", dex });
  const index = result?.[0]?.universe?.findIndex(item => item.name === coin && !item.isDelisted) ?? -1;
  const market = result?.[1]?.[index];
  const mark = positive(market?.markPx);
  if (mark === null) throw new Error("Hyperliquid mark unavailable");
  return { mark, oracle: positive(market.oraclePx), fundingRate: finite(market.funding), receivedAt: Date.now() };
}

export function normalizeBook(book, coin, now = Date.now(), skew = 0) {
  const bid = positive(book?.levels?.[0]?.[0]?.px);
  const ask = positive(book?.levels?.[1]?.[0]?.px);
  if (book?.coin !== coin || !Number.isSafeInteger(book.time) || book.time <= 0 ||
      book.time > now + skew || bid === null || ask === null || bid > ask) return null;
  function depth(rows, direction) {
    if (!Array.isArray(rows) || rows.length > 20) return null;
    const levels = new Map();
    for (const row of rows) {
      const price = positive(row?.px);
      const size = positive(row?.sz);
      if (price === null || size === null || levels.has(price)) return null;
      levels.set(price, { price, size });
    }
    return [...levels.values()].sort((a, b) => direction * (a.price - b.price));
  }
  const bids = depth(book.levels[0], -1);
  const asks = depth(book.levels[1], 1);
  return {
    bid, ask, observedAt: book.time,
    ...(bids?.[0]?.price === bid && asks?.[0]?.price === ask ? { bids, asks } : {}),
  };
}

async function readBook({ coin }) {
  const book = normalizeBook(await hyperliquidInfo({ type: "l2Book", coin }), coin);
  if (!book) throw new Error("Hyperliquid book unavailable");
  return book;
}

async function readCandles({ coin }, interval, duration, start, end) {
  const payload = await hyperliquidInfo({ type: "candleSnapshot", req: { coin, interval, startTime: start, endTime: end } });
  if (!Array.isArray(payload) || payload.some(row => row?.s !== coin || row?.i !== interval)) {
    throw new Error("Unexpected Hyperliquid perpetual candle series");
  }
  const candles = new Map();
  for (const row of payload) {
    if (!Number.isSafeInteger(row.t) || row.t < start || row.t + duration > end || row.t % duration !== 0) continue;
    const [open, high, low, close, volume] = [row.o, row.h, row.l, row.c, row.v].map(positive);
    if ([open, high, low, close, volume].some(value => value === null) || positive(row.n) === null ||
        low > Math.min(open, close) || high < Math.max(open, close)) continue;
    candles.set(row.t, { at: row.t, open, high, low, close, volume });
  }
  return [...candles.values()].sort((left, right) => left.at - right.at);
}

export async function queryPerpetual(ticker, range, now = Date.now()) {
  const market = perpetualMarket(ticker);
  if (!market) throw new RangeError("Unsupported Hyperliquid perpetual");
  if (!Object.hasOwn(perpetualRanges, range)) throw new RangeError("Unsupported Hyperliquid perpetual range");
  const [interval, duration, expectedBars] = perpetualRanges[range];
  const end = Math.floor(now / duration) * duration;
  const start = end - expectedBars * duration;
  const [contextResult, bookResult, candleResult] = await Promise.allSettled([readContext(market), readBook(market), readCandles(market, interval, duration, start, end)]);
  const quote = contextResult.status === "fulfilled" ? contextResult.value : null;
  const book = bookResult.status === "fulfilled" ? bookResult.value : null;
  const candles = candleResult.status === "fulfilled" ? candleResult.value : [];
  if (!quote && !book && !candles.length) throw new Error("Hyperliquid perpetual unavailable");
  const missingBars = expectedBars - candles.length;
  return {
    id: ticker, market: market.coin, source: market.dex ? perpetualSource : "Hyperliquid · BTC perpetual", kind: "perpetual", unit: "USD", settlementAsset: market.settlementAsset,
    range, interval, state: quote && book && missingBars === 0 ? "available" : "partial", quote, book, candles,
    coverage: { requestedFrom: start, requestedTo: end, expectedBars, missingBars },
  };
}
