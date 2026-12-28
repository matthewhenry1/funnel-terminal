import { alpacaDelay, alpacaSessionDate, easternTime, sessionCloseAt } from "./alpaca.js";

export const listedPilotIds = ["NVDA", "AAPL", "SPY"];
export const listedIntervals = { "1D": "5m", "1W": "30m", "1M": "1d" };
export const day = 86_400_000;
export const minute = 60_000;
const minutesByInterval = { "5m": 5, "30m": 30, "1d": null };

export function listedInterval(range, requested) {
  const defaultInterval = Object.hasOwn(listedIntervals, range) ? listedIntervals[range] : null;
  const interval = requested ?? defaultInterval;
  return defaultInterval && Object.hasOwn(minutesByInterval, interval) ? interval : null;
}

export function listedSeriesId(id, interval) {
  const session = interval === "1d" ? "provider-daily" : "regular";
  return [id, "sip", "USD", interval, session, "split"].join(":");
}

export function listedBarsInWindow(from, to, interval) {
  const bars = [];
  const startDate = Date.parse(alpacaSessionDate(from));
  const endDate = Date.parse(alpacaSessionDate(to));
  const duration = minutesByInterval[interval] * minute;
  for (let dateMs = startDate; dateMs <= endDate; dateMs += day) {
    const date = new Date(dateMs).toISOString().slice(0, 10);
    const closeAt = sessionCloseAt(date);
    if (closeAt === null) continue;
    if (!duration) {
      const at = easternTime(date, "00:00");
      if (at >= from && closeAt <= to) bars.push({ at, closeAt });
      continue;
    }
    const openAt = easternTime(date, "09:30");
    for (let at = openAt; at + duration <= Math.min(closeAt, to); at += duration) {
      if (at >= from) bars.push({ at, closeAt: at + duration });
    }
  }
  return bars;
}

export function listedWindow(range, interval, now) {
  const to = now - alpacaDelay;
  if (range === "1D") {
    const candidates = listedBarsInWindow(to - 10 * day, to, interval);
    const date = alpacaSessionDate(candidates.at(-1)?.at ?? to);
    return { from: easternTime(date, interval === "1d" ? "00:00" : "09:30"), to };
  }
  const date = alpacaSessionDate(to - (range === "1W" ? 7 : 30) * day);
  return { from: easternTime(date, "00:00"), to };
}
