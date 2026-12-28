import { alpacaBarsUrl, alpacaDelay, alpacaSource, readAlpacaSeries, reportAlpacaFailure } from "../market/alpaca.js";
import { day, listedBarsInWindow, listedSeriesId, listedWindow, minute } from "../market/listed-history.js";

const retention = 45 * day;
const overlap = 2 * day;
const refresh = 3 * minute;

export class ListedHistory {
  constructor(storage, env) {
    this.env = env;
    this.storage = storage;
    this.sql = storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS listed_bar_versions (
      at INTEGER NOT NULL, received_at INTEGER NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY (at, received_at)
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS listed_checks (
      checked_at INTEGER PRIMARY KEY, payload TEXT NOT NULL
    )`);
  }

  rows(query, ...bindings) {
    return this.sql.exec(query, ...bindings).toArray();
  }

  checkpoint(asOf) {
    const row = this.rows("SELECT payload FROM listed_checks WHERE checked_at <= ? ORDER BY checked_at DESC LIMIT 1", asOf)[0];
    return row ? JSON.parse(row.payload) : null;
  }

  collect(id, interval) {
    this.pending ??= this.refresh(id, interval).finally(() => { this.pending = null; });
    return this.pending;
  }

  async refresh(id, interval) {
    const now = Date.now();
    const prior = this.checkpoint(now);
    if (prior?.nextUpdateAt > now) return;
    const to = now - alpacaDelay;
    const full = !prior?.lastFullAt || now - prior.lastFullAt >= day;
    const from = listedWindow("1M", interval, full ? now : prior.lastSuccessAt).from;
    const start = full ? from : Math.max(from, prior.lastSuccessAt - alpacaDelay - overlap);
    let batch;
    let retry = minute;
    let reason = "provider_incomplete";
    try {
      batch = await readAlpacaSeries(id, interval, start, to, this.env);
    } catch (error) {
      reportAlpacaFailure("history", error);
      reason = error.message === "Alpaca HTTP 429" ? "rate_limited" :
        error.name === "TimeoutError" ? "provider_timeout" : "provider_failed";
      if (reason === "rate_limited") retry = 5 * minute;
    }

    const receivedAt = Date.now();
    const expected = new Map(listedBarsInWindow(start, to, interval).map(bar => [bar.at, bar.closeAt]));
    const nextBar = listedBarsInWindow(to - day, to + 10 * day, interval).find(bar => bar.closeAt > to);
    const lastFullAt = full && batch?.complete ? now : prior?.lastFullAt ?? null;
    const lastSuccessAt = batch?.complete ? receivedAt : prior?.lastSuccessAt ?? null;
    const nextUpdateAt = batch?.complete
      ? Math.min(lastFullAt + day, Math.max(receivedAt + refresh, (nextBar?.closeAt ?? to) + alpacaDelay))
      : receivedAt + retry;
    const check = { firstCheckAt: prior?.firstCheckAt ?? receivedAt, lastAttemptAt: receivedAt,
      lastFullAt, lastSuccessAt, nextUpdateAt, reason: batch?.complete ? null : reason };

    this.storage.transactionSync(() => {
      for (const bar of batch?.bars ?? []) {
        const closeAt = expected.get(bar.at);
        if (closeAt === undefined) continue;
        const latest = this.rows("SELECT payload FROM listed_bar_versions WHERE at = ? ORDER BY received_at DESC LIMIT 1", bar.at)[0];
        const payload = { ...bar, closeAt, complete: true, receivedAt, backfill: !latest && closeAt < now - 2 * day };
        if (latest) {
          const previous = JSON.parse(latest.payload);
          if (["open", "high", "low", "close", "volume"].every(field => previous[field] === bar[field])) continue;
          payload.backfill = previous.backfill;
        }
        this.sql.exec("INSERT OR REPLACE INTO listed_bar_versions VALUES (?, ?, ?)", bar.at, receivedAt, JSON.stringify(payload));
      }
      this.sql.exec("INSERT OR REPLACE INTO listed_checks VALUES (?, ?)", receivedAt, JSON.stringify(check));
      if (full && batch?.complete) {
        this.sql.exec("DELETE FROM listed_bar_versions WHERE at < ?", receivedAt - retention - 32 * day);
        this.sql.exec(`DELETE FROM listed_bar_versions WHERE received_at < ? AND received_at <
          (SELECT MAX(b.received_at) FROM listed_bar_versions b
            WHERE b.at = listed_bar_versions.at AND b.received_at <= ?)`, receivedAt - retention, receivedAt - retention);
        this.sql.exec(`DELETE FROM listed_checks WHERE checked_at <
          (SELECT MAX(checked_at) FROM listed_checks WHERE checked_at <= ?)`, receivedAt - retention);
      }
    });
  }

  read(id, range, interval, asOf) {
    const now = Date.now();
    const cutoff = asOf ?? now;
    const latest = this.checkpoint(now);
    const oldestAsOf = latest ? Math.max(latest.firstCheckAt, now - retention) : null;
    const outsideRetention = asOf !== undefined && oldestAsOf !== null && asOf < oldestAsOf;
    const check = outsideRetention ? null : this.checkpoint(cutoff);
    // Session boundaries and the SIP delay are minute-aligned. Keep the
    // default window stable between browser and MCP reads within that minute.
    const window = listedWindow(range, interval, asOf ?? Math.floor(now / minute) * minute);
    const from = Math.max(0, window.from);
    const to = Math.max(0, window.to);
    const expected = listedBarsInWindow(from, to, interval);
    const candles = check ? this.rows(`SELECT payload FROM listed_bar_versions AS v
      WHERE at BETWEEN ? AND ? AND received_at = (SELECT MAX(received_at) FROM listed_bar_versions AS b
        WHERE b.at = v.at AND b.received_at <= ?) ORDER BY at`, from, to, cutoff)
      .map(row => JSON.parse(row.payload)).filter(bar => bar.closeAt <= to) : [];
    const found = new Set(candles.map(bar => bar.at));
    const missing = expected.filter(bar => !found.has(bar.at));
    const stale = Boolean(check && (check.reason || cutoff - check.nextUpdateAt > refresh));
    const reason = outsideRetention ? "as_of_outside_retention" : !check ? "pending_collection" :
      check.reason ?? (stale ? "collection_overdue" : missing.length ? "missing_bars" : !expected.length ? "no_completed_bars" : null);
    const session = interval === "1d" ? "provider-daily" : "regular";
    return {
      id, range, interval, kind: "candles", state: candles.length ? (reason ? "partial" : "available") : "unavailable",
      unit: "USD", source: alpacaSource, sourceUrl: alpacaBarsUrl, adjustedForSplits: true,
      seriesId: listedSeriesId(id, interval), session, volumeUnit: "shares",
      candles, points: candles.map(bar => ({ at: bar.at, value: bar.close })),
      coverage: { requestedFrom: from, requestedTo: to, observedFrom: candles[0]?.at ?? null,
        observedTo: candles.at(-1)?.at ?? null, expectedBars: expected.length, missingBars: missing.length,
        missingStarts: missing.slice(0, 20).map(bar => bar.at), lastAttemptAt: check?.lastAttemptAt ?? null,
        lastSuccessAt: check?.lastSuccessAt ?? null, nextUpdateAt: check?.nextUpdateAt ?? null,
        oldestAsOf, ...(asOf !== undefined && { asOf }) },
      ...(reason && { emptyReason: reason }),
      ...(stale && check.lastSuccessAt !== null && { retainedAt: check.lastSuccessAt }),
    };
  }
}
