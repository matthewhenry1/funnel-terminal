import { completedEquitySessions } from "./us-equity-sessions.js";
import { instruments } from "./instruments.js";
import { sessionCloseComparison } from "./equity-comparison.js";

export const massiveSource = "Massive";
export const massiveEquityIds = instruments.filter(item => item.group === "equity").map(item => item.id);
const sourceUrl = "https://massive.com/docs/rest/stocks/overview";
const day = 86_400_000;
const intervals = { "1m": [1, "minute"], "5m": [5, "minute"], "30m": [30, "minute"],
  "1h": [1, "hour"], "1d": [1, "day"], "1mo": [1, "month"] };
const defaults = { "1D": "5m", "1W": "30m", "1M": "1h", ALL: "1mo" };
const sessionDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit" });
const sessionClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function massiveEnabled(env) {
  return typeof env?.MASSIVE_API_KEY === "string" && env.MASSIVE_API_KEY.length > 0;
}

const apiOrigin = "https://api.massive.com";

async function read(url, key, label) {
  let failure = "network";
  try {
    const response = await fetch(url, {
      headers: { Authorization: "Bearer " + key },
      signal: AbortSignal.timeout(5500),
      redirect: "error",
    });
    if (!response.ok) {
      failure = response.status === 429 ? "rate limit" :
        [401, 403].includes(response.status) ? "access denied" : "HTTP " + response.status;
      throw new Error(failure);
    }
    failure = "invalid response";
    const data = await response.json();
    if (!["OK", "DELAYED"].includes(data?.status)) throw new Error(failure);
    return data;
  } catch (error) {
    if (error.name === "TimeoutError") failure = "timeout";
    console.warn("Massive request failed", label, failure);
    throw new Error("Massive " + failure);
  }
}

function endpoint(path, query) {
  const url = new URL(path, apiOrigin);
  url.search = new URLSearchParams(query).toString();
  return url;
}

function positive(value) {
  return Number.isFinite(value) && value > 0;
}

function tradingDate(at) {
  // The provider's overnight session starting at 21:00 ET belongs to the next trade date.
  return sessionDate.format(at + (sessionClock.format(at) >= "21:00" ? 6 * 3_600_000 : 0));
}

export async function queryMassiveQuotes(key, now = Date.now()) {
  const from = sessionDate.format(now - 8 * day);
  const [previousSession, completedSession] = completedEquitySessions(sessionDate.format(now), sessionClock.format(now));
  const to = completedSession ?? sessionDate.format(now - day);
  const [snapshot, dailySeries] = await Promise.all([
    read(endpoint("/v2/snapshot/locale/us/markets/stocks/tickers", { tickers: massiveEquityIds.join(",") }), key, "snapshot").catch(() => ({})),
    Promise.all(massiveEquityIds.map(async id => {
      const data = await read(endpoint(`/v2/aggs/ticker/${id}/range/1/day/${from}/${to}`, { adjusted: "true", sort: "asc" }), key, id + " daily bars")
        .catch(() => null);
      const bars = new Map();
      for (const bar of Array.isArray(data?.results) ? data.results : []) {
        if (!positive(bar.c) || !Number.isSafeInteger(bar.t) || bar.t <= 0 || bar.t > now) continue;
        const date = sessionDate.format(bar.t);
        if (date >= from && date <= to) bars.set(date, { at: bar.t, value: bar.c });
      }
      if (data && !bars.size) console.info("Massive daily bars empty", id);
      return bars;
    })),
  ]);
  const rows = new Map((Array.isArray(snapshot.tickers) ? snapshot.tickers : []).map(row => [row.ticker, row]));
  return massiveEquityIds.flatMap((id, index) => {
    const row = rows.get(id);
    const tradeAt = Math.floor((row?.lastTrade?.t ?? 0) / 1_000_000);
    const lastTrade = positive(row?.lastTrade?.p) && tradeAt > 0 && tradeAt <= now;
    const snapshotValue = lastTrade ? row.lastTrade.p : row?.min?.c;
    const snapshotAt = lastTrade ? tradeAt : row?.min?.t;
    const current = positive(snapshotValue) && Number.isSafeInteger(snapshotAt) && snapshotAt > 0 && snapshotAt <= now &&
      tradingDate(snapshotAt) === tradingDate(now);

    const bars = dailySeries[index];
    const dates = [...bars.keys()].sort();
    const latestDate = dates.at(-1);
    const latestBar = bars.get(latestDate);
    const previous = bars.get(previousSession);
    const completed = bars.get(completedSession);
    const value = current ? snapshotValue : latestBar?.value;
    const observedAt = current ? snapshotAt : latestBar?.at;
    if (value === undefined || observedAt === undefined) return [];

    const comparisonWindow = previous && completed ? { from: previous.at, to: completed.at } : null;
    return [{
      id, source: massiveSource, sourceUrl, state: "available", unit: "USD", value,
      change: comparisonWindow ? (completed.value / previous.value - 1) * 100 : null,
      changeUnit: "%", comparison: sessionCloseComparison, comparisonWindow,
      sessionDate: comparisonWindow ? completedSession : current ? undefined : latestDate,
      points: current ? [{ at: observedAt, value }] : dates.map(date => bars.get(date)),
      observation: { source: massiveSource, observedAt, retrievedAt: now,
        freshness: current ? (snapshot.status === "DELAYED" ? "delayed" : "snapshot") : "daily",
        isStale: now - observedAt > (current ? day : 4 * day),
      },
    }];
  });
}

export async function queryMassiveCandles(id, range, key, now = Date.now(), requestedInterval) {
  const interval = requestedInterval ?? defaults[range];
  if (!Object.hasOwn(intervals, interval)) throw new RangeError("Unsupported bar interval");
  const [multiple, timespan] = intervals[interval];
  const from = range === "ALL" ? "1900-01-01" : now - day * ({ "1D": 7, "1W": 7, "1M": 30 }[range]);
  const path = `/v2/aggs/ticker/${id}/range/${multiple}/${timespan}/${from}/${now}`;
  let url = endpoint(path, { adjusted: "true", sort: "asc", limit: "50000" });
  const seen = new Set();
  const bars = new Map();
  const deadline = Date.now() + 9500;
  let incomplete = false;
  for (let page = 0; url; page++) {
    if (page === 3 || seen.has(url.href) || Date.now() >= deadline) {
      incomplete = true;
      break;
    }
    seen.add(url.href);
    const data = await read(url, key, id + " candles").catch(error => {
      if (page === 0) throw error;
      return null;
    });
    if (!data || (data.results !== undefined && !Array.isArray(data.results))) {
      incomplete = true;
      break;
    }
    for (const row of data.results ?? []) {
      if (!Number.isSafeInteger(row.t) || row.t <= 0 || row.t > now ||
          ![row.o, row.h, row.l, row.c].every(positive) || row.h < Math.max(row.o, row.l, row.c) ||
          row.l > Math.min(row.o, row.c) || !Number.isFinite(row.v) || row.v < 0) continue;
      bars.set(row.t, { at: row.t, open: row.o, high: row.h, low: row.l, close: row.c, volume: row.v });
    }
    if (!data.next_url) break;
    url = URL.parse(data.next_url);
    if (url?.origin !== apiOrigin || !url.pathname.startsWith(`/v2/aggs/ticker/${id}/range/`) ||
        url.username || url.password) {
      incomplete = true;
      break;
    }
    url.searchParams.delete("apiKey");
  }
  if (!bars.size) console.info("Massive candles empty", id, range);
  let candles = [...bars.values()].sort((a, b) => a.at - b.at);
  if (range === "1D" && candles.length) {
    const latestDay = sessionDate.format(candles.at(-1).at);
    candles = candles.filter(bar => sessionDate.format(bar.at) === latestDay);
  }
  return {
    id, range, interval, source: massiveSource, sourceUrl, unit: "USD", candles,
    state: !candles.length ? "unavailable" : incomplete ? "partial" : "available",
    adjustedForSplits: true,
    coverage: { requestedFrom: typeof from === "number" ? from : null, requestedTo: now,
      observedFrom: candles[0]?.at ?? null, observedTo: candles.at(-1)?.at ?? null },
  };
}
