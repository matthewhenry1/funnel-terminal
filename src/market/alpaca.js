import { canonicalArticleUrl } from "./article-url.js";
import { instruments } from "./instruments.js";
import { intradayComparison, sessionCloseComparison } from "./equity-comparison.js";
import { completedEquitySessions, equitySessionCloseTime } from "./us-equity-sessions.js";

export const alpacaSource = "Alpaca SIP (delayed)";
export const alpacaBarsUrl = "https://docs.alpaca.markets/us/reference/stockbars";
const sourceUrl = alpacaBarsUrl;
export const alpacaEquityIds = instruments.filter(item => item.unit === "USD" &&
  (item.group === "equity" || item.tracksBenchmark)).map(item => item.id);
const alpacaNewsPublishers = [
  { id: "benzinga", name: "Benzinga", provider: "benzinga",
    origins: ["https://www.benzinga.com", "https://benzinga.com"] },
  // Fiscal.ai links directly to different publishers. Terminal displays these links and never fetches them.
  { id: "fiscal-ai", name: "Fiscal.ai", provider: "fiscal.ai" },
];

export function isAlpacaPublisher(id) {
  return alpacaNewsPublishers.some(publisher => publisher.id === id);
}

export function isAlpacaNewsFilter(value) {
  return value === "alpaca" || alpacaNewsPublishers.some(publisher =>
    [publisher.id, publisher.name.toLowerCase()].includes(value));
}

export function isAlpacaArticle(id, url, source) {
  const publisher = alpacaNewsPublishers.find(item => item.id === id);
  const link = canonicalArticleUrl(url);
  return Boolean(publisher && publisher.name === source && link && (!publisher.origins || publisher.origins.includes(link.origin)));
}
const alpacaNewsSourceUrl = "https://docs.alpaca.markets/us/reference/news-3";

const day = 86_400_000;
const minute = 60_000;
export const alpacaDelay = 16 * minute;
const delay = alpacaDelay;
const timezone = "America/New_York";
const sessionDate = new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
const sessionClock = new Intl.DateTimeFormat("en-GB", { timeZone: timezone,
  hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const utcOffset = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "longOffset" });
const intervals = { "1m": ["1Min", 1], "5m": ["5Min", 5], "30m": ["30Min", 30],
  "1h": ["1Hour", 60], "1d": ["1Day", null], "1mo": ["1Month", null] };
const defaults = { "1D": "5m", "1W": "30m", "1M": "1d", ALL: "1mo" };

export function alpacaConfigured(env) {
  return Boolean(env?.ALPACA_API_KEY_ID && env.ALPACA_API_SECRET_KEY);
}

export function alpacaNewsEnabled(env) {
  return alpacaConfigured(env) && env.ALPACA_NEWS_ENABLED === "1";
}

function describeNetworkError(error) {
  const match = /internal error|invalid header|ssl|certificate|peer|tls|proxy|connection refused|network|unsupported|fetch failed|could not|disconnected|redirect|dns|no such host/i.exec(error?.message);
  return match ? "request error (" + match[0].toLowerCase() + ")" : "request or response error";
}

export function reportAlpacaFailure(operation, error) {
  const status = /^Alpaca HTTP (\d{3})$/.exec(error?.message)?.[1];
  const failure = status ? "HTTP " + status : error?.name === "TimeoutError" ? "timeout" :
    error?.name === "TypeError" ? describeNetworkError(error) : "unavailable";
  if (error?.rateLimit) console.warn("Alpaca", operation, failure, error.rateLimit);
  else console.warn("Alpaca", operation, failure);
}

async function readAlpaca(path, params, env) {
  const url = new URL(path, "https://data.alpaca.markets");
  url.search = new URLSearchParams(params);
  const response = await fetch(url, {
    // Read the initial response so credentials never follow a redirect.
    headers: { "APCA-API-KEY-ID": env.ALPACA_API_KEY_ID, "APCA-API-SECRET-KEY": env.ALPACA_API_SECRET_KEY },
    signal: AbortSignal.timeout(4500), redirect: "manual",
  });
  if (!response.ok) {
    const error = new Error("Alpaca HTTP " + response.status);
    if (response.status === 429) {
      error.rateLimit = Object.fromEntries(["limit", "remaining", "reset"].flatMap(name => {
        const value = response.headers.get("X-RateLimit-" + name);
        return /^\d{1,16}$/.test(value ?? "") ? [[name, Number(value)]] : [];
      }));
    }
    throw error;
  }
  return response.json();
}

export function easternTime(date, clock) {
  const offset = utcOffset.formatToParts(Date.parse(date + "T17:00:00Z"))
    .find(part => part.type === "timeZoneName").value.slice(3);
  return Date.parse(date + "T" + clock + ":00" + offset);
}

export function sessionCloseAt(date) {
  const close = equitySessionCloseTime(date);
  return close ? easternTime(date, close) : null;
}

function normalizeBar(row) {
  const at = Date.parse(row?.t);
  if (!Number.isSafeInteger(at) || at <= 0 || ![row.o, row.h, row.l, row.c].every(n => Number.isFinite(n) && n > 0) ||
      row.h < Math.max(row.o, row.l, row.c) || row.l > Math.min(row.o, row.h, row.c) ||
      !Number.isFinite(row.v) || row.v < 0) return null;
  return { at, open: row.o, high: row.h, low: row.l, close: row.c, volume: row.v };
}

async function readBars(ids, timeframe, from, to, env) {
  const params = { symbols: ids.join(","), timeframe, start: new Date(from).toISOString(),
    end: new Date(to).toISOString(), feed: "sip", adjustment: "split", sort: "desc", limit: "10000" };
  const byId = new Map(ids.map(id => [id, new Map()]));
  const seen = new Set();
  for (let page = 0; page < 3; page++) {
    try {
      const data = await readAlpaca("/v2/stocks/bars", params, env);
      if (!data?.bars || typeof data.bars !== "object" || Array.isArray(data.bars)) throw new Error("Invalid Alpaca bar response");
      for (const [id, bars] of byId) {
        for (const row of Array.isArray(data.bars[id]) ? data.bars[id] : []) {
          const bar = normalizeBar(row);
          if (bar && bar.at >= from && bar.at <= to) bars.set(bar.at, bar);
        }
      }
      if (!data.next_page_token) return { byId, complete: true };
      if (typeof data.next_page_token !== "string" || seen.has(data.next_page_token)) break;
      seen.add(data.next_page_token);
      params.page_token = data.next_page_token;
    } catch (error) {
      if (!page || error.message === "Alpaca HTTP 429") throw error;
      break;
    }
  }
  return { byId, complete: false };
}

export function alpacaSessionDate(at) {
  return sessionDate.format(at);
}

export async function readAlpacaSeries(id, interval, from, to, env) {
  const [timeframe] = intervals[interval];
  const { byId, complete } = await readBars([id], timeframe, from, to, env);
  return { bars: [...byId.get(id).values()], complete };
}

export async function queryAlpacaQuotes(env, now = Date.now()) {
  const end = now - delay;
  const sessions = completedEquitySessions(sessionDate.format(end), sessionClock.format(end), 0);
  if (sessions.length !== 2) return [];
  const [previousAt, latestAt] = sessions.map(sessionCloseAt);
  const today = sessionDate.format(end);
  const openAt = easternTime(today, "09:30");
  const closeAt = sessionCloseAt(today);
  const barDuration = 5 * minute;
  const inSession = closeAt !== null && end >= openAt + barDuration && end < closeAt;
  const [daily, intraday] = await Promise.all([
    readBars(alpacaEquityIds, "1Day", easternTime(sessions[0], "00:00"), end, env),
    inSession ? readBars(alpacaEquityIds, "5Min", Math.max(openAt, end - 40 * minute), end, env)
      .catch(() => null) : null,
  ]);
  const { byId } = daily;
  return [...byId].flatMap(([id, bars]) => {
    const closes = new Map([...bars.values()].map(bar => [sessionDate.format(bar.at), bar.close]));
    const latest = closes.get(sessions[1]);
    const current = [...(intraday?.byId.get(id).values() ?? [])]
      .filter(bar => bar.at >= openAt && bar.at + barDuration <= end)
      .sort((a, b) => a.at - b.at).map(bar => ({ at: bar.at + barDuration, value: bar.close }));
    const lastTradeBar = current.at(-1);
    if (!lastTradeBar && latest === undefined) return [];
    const previous = closes.get(sessions[0]);
    const comparable = latest !== undefined && previous !== undefined;
    const points = latest === undefined ? current : [
      ...(comparable ? [{ at: previousAt, value: previous }] : []), { at: latestAt, value: latest }, ...current,
    ];
    return [{ id, source: alpacaSource, sourceUrl, state: "available", unit: "USD", value: lastTradeBar?.value ?? latest,
      change: comparable ? (latest / previous - 1) * 100 : null, changeUnit: "%",
      comparison: sessionCloseComparison, comparisonWindow: comparable ? { from: previousAt, to: latestAt } : null,
      ...(comparable && { sessionDate: sessions[1] }),
      ...(lastTradeBar && latest !== undefined && {
        intradayChange: { value: (lastTradeBar.value / latest - 1) * 100,
          comparison: intradayComparison, window: { from: latestAt, to: lastTradeBar.at } },
      }),
      points,
      observation: { source: alpacaSource, observedAt: lastTradeBar?.at ?? latestAt, retrievedAt: now,
        freshness: lastTradeBar ? "delayed" : "daily", isStale: lastTradeBar ? end - lastTradeBar.at > 15 * minute : inSession },
    }];
  });
}

export async function queryAlpacaCandles(id, range, env, now = Date.now(), requestedInterval) {
  const interval = requestedInterval ?? defaults[range];
  if (!Object.hasOwn(intervals, interval)) throw new RangeError("Unsupported bar interval");
  const [timeframe, minutes] = intervals[interval];
  const to = now - delay;
  // The first month must be a complete calendar bucket. Alpaca history starts in 2016.
  const from = range === "ALL" ? easternTime("2016-01-01", "00:00") :
    easternTime(sessionDate.format(now - day * ({ "1D": 7, "1W": 7, "1M": interval === "1mo" ? 65 : 30 }[range])), "00:00");
  const { byId, complete } = await readBars([id], timeframe, from, to, env);
  const cutoffDate = sessionDate.format(to);
  let candles = [...byId.get(id).values()].filter(bar => {
    if (minutes) return bar.at + minutes * minute <= to;
    const date = sessionDate.format(bar.at);
    if (interval === "1mo") return date.slice(0, 7) < cutoffDate.slice(0, 7);
    if (date < cutoffDate) return true;
    const close = sessionCloseAt(date);
    return close !== null && close <= to;
  }).sort((a, b) => a.at - b.at);
  let requestedFrom = from;
  if (range === "1D" && candles.length) {
    const date = sessionDate.format(candles.at(-1).at);
    candles = candles.filter(bar => sessionDate.format(bar.at) === date);
    requestedFrom = easternTime(date, "00:00");
  }
  return { id, range, interval, source: alpacaSource, sourceUrl, unit: "USD", adjustedForSplits: true, candles,
    state: !candles.length ? "unavailable" : complete ? "available" : "partial",
    coverage: { requestedFrom, requestedTo: now, observedFrom: candles[0]?.at ?? null,
      observedTo: candles.at(-1)?.at ?? null },
  };
}

export async function queryAlpacaNews(id, env, now = Date.now(), previous) {
  if (!alpacaEquityIds.includes(id)) throw new Error("Unsupported Alpaca news symbol");
  const end = now - delay;
  const start = now - day * 7;
  const params = { symbols: id, start: new Date(start).toISOString(), end: new Date(end).toISOString(),
    limit: "50", sort: "desc", include_content: "false" };
  const seen = new Set();
  const items = new Map();
  let hasMore = false;
  let complete = true;
  for (let page = 0; page < 3; page++) {
    try {
      const data = await readAlpaca("/v1beta1/news", params, env);
      if (!Array.isArray(data?.news)) throw new Error("Invalid Alpaca news response");
      for (const article of data.news) {
        const link = canonicalArticleUrl(article?.url);
        const publishedAt = Date.parse(article?.created_at);
        const updatedAt = Date.parse(article?.updated_at);
        const publisher = alpacaNewsPublishers.find(item => item.provider ===
          (typeof article?.source === "string" ? article.source.toLowerCase() : null));
        if (!publisher || !link || (publisher.origins && !publisher.origins.includes(link.origin)) ||
            !Number.isSafeInteger(article.id) || typeof article.headline !== "string" || !article.headline.trim() ||
            !Number.isSafeInteger(publishedAt) || publishedAt < start || publishedAt > end ||
            !Array.isArray(article.symbols) || !article.symbols.includes(id)) continue;
        if (publisher.id === "benzinga") link.hostname = "www.benzinga.com";
        const itemId = publisher.id + ":" + article.id;
        const item = { id: itemId, source: publisher.name, sourceUrl: link.href,
          title: article.headline.trim(), summary: null, category: null, sourceCategory: "",
          publishedAt, observedAt: null, retrievedAt: now,
          ...(updatedAt >= publishedAt && updatedAt <= now && { updatedAt }),
          instruments: alpacaEquityIds.filter(symbol => article.symbols.includes(symbol)),
          attributionNote: publisher.name + " via Alpaca", feedUrl: alpacaNewsSourceUrl,
        };
        const duplicate = items.get(itemId);
        if (!duplicate || (item.updatedAt ?? publishedAt) > (duplicate.updatedAt ?? duplicate.publishedAt)) {
          items.set(itemId, item);
        }
      }
      hasMore = Boolean(data.next_page_token);
      if (!hasMore) break;
      if (typeof data.next_page_token !== "string" || seen.has(data.next_page_token)) break;
      seen.add(data.next_page_token);
      params.page_token = data.next_page_token;
    } catch (error) {
      if (!page) throw error;
      complete = false;
      break;
    }
  }
  const prior = new Map((previous?.items ?? []).filter(item => item.publishedAt >= start).map(item => [item.id, item]));
  if (!complete || hasMore) {
    for (const [itemId, item] of prior) if (!items.has(itemId)) items.set(itemId, item);
  }
  const priorUrls = new Map([...prior.values()].map(item => [item.sourceUrl, item]));
  const urls = new Map();
  for (const item of items.values()) {
    const existing = urls.get(item.sourceUrl);
    const previousLink = priorUrls.get(item.sourceUrl);
    const retrievedAt = Math.min(item.retrievedAt, prior.get(item.id)?.retrievedAt ?? now,
      previousLink?.retrievedAt ?? now, existing?.retrievedAt ?? now);
    const newer = !existing || (item.updatedAt ?? item.publishedAt) > (existing.updatedAt ?? existing.publishedAt);
    const current = newer ? item : existing;
    urls.set(item.sourceUrl, { ...current, id: previousLink?.id ?? current.id, retrievedAt });
  }
  return { source: "Alpaca News", state: hasMore || !complete ? "partial" : "available", retrievedAt: now,
    sources: alpacaNewsPublishers.map(({ id, name }) => ({ id, name, state: "available", hasMore: hasMore || !complete })),
    items: [...urls.values()].sort((a, b) => b.publishedAt - a.publishedAt || a.id.localeCompare(b.id)).slice(0, 150) };
}

export function unavailableAlpacaNews(previous, now = Date.now()) {
  const items = (previous?.items ?? []).filter(item => item.publishedAt >= now - day * 7);
  return { source: "Alpaca News", state: items.length ? "partial" : "unavailable",
    retrievedAt: previous?.retrievedAt ?? null, items,
    sources: alpacaNewsPublishers.map(({ id, name }) => ({ id, name, state: "unavailable",
      ...(items.length > 0 && { retainedAt: previous.retrievedAt }) })) };
}
