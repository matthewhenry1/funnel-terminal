import { loadFilingEvents } from "../market/company-news.js";
import { filingIds } from "./filing-contract.js";

export const filingRetentionDays = 90;
const retentionMs = filingRetentionDays * 86_400_000;

export class FilingLog {
  constructor(state, env) {
    this.storage = state.storage;
    this.sql = state.storage.sql;
    this.env = env;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS filings (
        cursor INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE,
        instrument TEXT NOT NULL, published_at INTEGER NOT NULL, received_at INTEGER NOT NULL, payload TEXT NOT NULL
      )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS filings_instrument ON filings(instrument, cursor)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS checkpoints (instrument TEXT PRIMARY KEY, payload TEXT NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, payload TEXT NOT NULL)");
  }

  rows(query, ...bindings) {
    return this.sql.exec(query, ...bindings).toArray();
  }

  metadata(key) {
    const row = this.rows("SELECT payload FROM metadata WHERE key = ?", key)[0];
    return row ? JSON.parse(row.payload) : null;
  }

  saveMetadata(key, value) {
    this.sql.exec("INSERT OR REPLACE INTO metadata VALUES (?, ?)", key, JSON.stringify(value));
  }

  checkpoint(instrumentId) {
    const row = this.rows("SELECT payload FROM checkpoints WHERE instrument = ?", instrumentId)[0];
    return row ? JSON.parse(row.payload) : {
      instrumentId, state: "pending", lastAttemptAt: null, lastSuccessAt: null, coverageFrom: null, gap: null,
    };
  }

  bounds() {
    const floor = this.metadata("floor") ?? { cursor: 0, receivedAt: null };
    const newest = this.rows("SELECT MAX(cursor) AS cursor FROM filings")[0].cursor;
    return { floor, head: newest ?? floor.cursor };
  }

  events(rows) {
    return rows.map(row => ({ ...JSON.parse(row.payload), cursor: row.cursor }));
  }

  read({ mode, ids = filingIds, after = 0, asOf, limit = 30 }) {
    const { floor, head } = this.bounds();
    const coverage = ids.map(id => this.checkpoint(id));
    const base = { earliestCursor: floor.cursor, head, expiredThrough: floor.receivedAt, coverage };
    const placeholders = ids.map(() => "?").join(", ");
    const cursor = mode === "snapshot" ? (asOf ?? head) : after;
    if (cursor < floor.cursor || cursor > head) {
      const state = cursor < floor.cursor ? "cursor_expired" : "cursor_ahead";
      return { ...base, state, nextCursor: cursor, hasMore: false, events: [] };
    }
    if (mode === "snapshot") {
      const rows = this.rows(`SELECT cursor, payload FROM filings WHERE cursor <= ?
        AND instrument IN (${placeholders}) ORDER BY cursor DESC LIMIT ?`, cursor, ...ids, limit);
      return { ...base, state: "ok", nextCursor: cursor, hasMore: false, events: this.events(rows) };
    }
    const rows = this.rows(`SELECT cursor, payload FROM filings WHERE cursor > ?
      AND instrument IN (${placeholders}) ORDER BY cursor LIMIT ?`, after, ...ids, limit + 1);
    const hasMore = rows.length > limit;
    const events = this.events(rows.slice(0, limit));
    return { ...base, state: "ok", nextCursor: hasMore ? events.at(-1).cursor : head, hasMore, events };
  }

  async poll(instrumentId) {
    try {
      return { instrumentId, ...await loadFilingEvents(instrumentId) };
    } catch {
      return { instrumentId, receivedAt: Date.now(), filings: null };
    }
  }

  commit(batches, now) {
    this.storage.transactionSync(() => {
      const cutoff = now - retentionMs;
      const expired = this.rows("SELECT cursor, received_at FROM filings WHERE received_at < ? ORDER BY cursor DESC LIMIT 1", cutoff)[0];
      if (expired) {
        this.saveMetadata("floor", { cursor: expired.cursor, receivedAt: expired.received_at });
        this.sql.exec("DELETE FROM filings WHERE cursor <= ?", expired.cursor);
      }

      const filings = batches.flatMap(batch => batch.filings ?? [])
        .filter(event => event.publishedAt >= cutoff)
        .sort((a, b) => a.publishedAt - b.publishedAt || a.id.localeCompare(b.id));
      for (const filing of filings) {
        this.sql.exec(`INSERT INTO filings (event_id, instrument, published_at, received_at, payload)
          VALUES (?, ?, ?, ?, ?) ON CONFLICT(event_id) DO NOTHING`,
        filing.id, filing.instrumentId, filing.publishedAt, now, JSON.stringify(filing));
      }

      for (const batch of batches) {
        const prior = this.checkpoint(batch.instrumentId);
        const checkpoint = { ...prior, lastAttemptAt: batch.receivedAt, state: "unavailable" };
        if (batch.filings) {
          const coverageFrom = Math.max(cutoff, batch.earliestPublishedAt);
          Object.assign(checkpoint, {
            state: "available", lastSuccessAt: batch.receivedAt,
            coverageFrom: prior.coverageFrom === null ? coverageFrom : Math.max(cutoff, Math.min(prior.coverageFrom, coverageFrom)),
          });
          if (prior.lastSuccessAt !== null && batch.earliestPublishedAt > prior.lastSuccessAt) {
            checkpoint.gap = { from: prior.lastSuccessAt, to: batch.earliestPublishedAt };
          }
        }
        this.sql.exec("INSERT OR REPLACE INTO checkpoints VALUES (?, ?)", batch.instrumentId, JSON.stringify(checkpoint));
      }
      if (!this.metadata("webhook") && this.checkpoint("NVDA").lastSuccessAt !== null &&
          this.env.FILING_WEBHOOK_URL && this.env.FILING_WEBHOOK_TOKEN) {
        // Set a baseline once, atomically with the log. New commits remain pending until acknowledged.
        this.saveMetadata("webhook", { cursor: this.bounds().head, state: "available", failures: 0, retryAt: 0 });
      }
    });
  }

  async deliver() {
    const url = URL.parse(this.env.FILING_WEBHOOK_URL ?? "");
    const token = this.env.FILING_WEBHOOK_TOKEN;
    if (url?.protocol !== "https:" || url.username || url.password || !token) return;

    const now = Date.now();
    const prior = this.metadata("webhook");
    if (!prior || prior.retryAt > now) return;

    const page = this.read({ mode: "events", ids: ["NVDA"], after: prior.cursor, limit: 10 });
    if (page.state !== "ok") {
      this.saveMetadata("webhook", { ...prior, state: page.state });
      console.error("Filing webhook requires resync", page.state, prior.cursor, page.earliestCursor);
      return;
    }
    if (page.events.length) {
      try {
        const response = await fetch(url, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ schemaVersion: 1, after: prior.cursor, nextCursor: page.nextCursor, events: page.events }),
        });
        await response.body?.cancel();
        if (!response.ok) throw new Error("Webhook did not acknowledge");
      } catch {
        const failures = prior.failures + 1;
        const retryAt = now + 60_000 * 2 ** Math.min(failures - 1, 6);
        this.saveMetadata("webhook", { cursor: prior.cursor, state: "retrying", failures, retryAt });
        console.warn("Filing webhook delivery will retry", prior.cursor, failures);
        return;
      }
    }
    this.saveMetadata("webhook", { cursor: page.nextCursor, state: "available", failures: 0, retryAt: 0 });
  }

  async collect() {
    const now = Date.now();
    const due = filingIds.filter(id => {
      const checkpoint = this.checkpoint(id);
      return checkpoint.lastAttemptAt === null ||
        now - checkpoint.lastAttemptAt >= (id === "AAPL" || id === "NVDA" ? 60_000 : 300_000);
    });
    if (due.length) {
      const batches = await Promise.all(due.map(id => this.poll(id)));
      this.commit(batches, Date.now());
    }
    await this.deliver();
    return this.read({ mode: "snapshot", limit: 1 });
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/collect" && request.method === "POST") {
      // Coalesce overlapping scheduled calls while fetching or delivering.
      this.collecting ??= this.collect().finally(() => { this.collecting = null; });
      return Response.json(await this.collecting);
    }
    if (pathname === "/read" && request.method === "POST") return Response.json(this.read(await request.json()));
    return new Response(null, { status: 404 });
  }
}
