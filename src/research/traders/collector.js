import { day, lanes } from "./contract.js";
import { collectTraderLane, traderLaneEnabled } from "./providers.js";
import { publishTraderReading, traderRetention } from "./readings.js";

const minute = 60_000;
const nextMirrorDelay = 2 * minute;
const retentionDays = traderRetention / day;
const transportVersion = 1;

export function setupTraderStorage(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS alpha_trader_state (
    lane TEXT PRIMARY KEY, payload TEXT NOT NULL
  ) WITHOUT ROWID`);
  sql.exec(`CREATE TABLE IF NOT EXISTS alpha_trader_daily (
    lane TEXT NOT NULL, day INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (lane, day)
  ) WITHOUT ROWID`);
  sql.exec(`CREATE UNIQUE INDEX IF NOT EXISTS alpha_trader_event_once
    ON alpha_events(kind, json_extract(payload, '$.id'))
    WHERE kind IN ('trader.activity', 'trader.activity_verified')`);
}

function retainActivity(previous, batch, now) {
  const events = new Map();
  for (const event of [...(previous ?? []), ...batch.activity]) {
    if (event.observedAt < now - day) continue;
    const retained = events.get(event.id);
    // Preserve the original receipt retrieval time on repeat delivery.
    if (!retained || (!retained.receipt && event.receipt)) events.set(event.id, event);
  }
  return [...events.values()].sort((a, b) => b.observedAt - a.observedAt || a.id.localeCompare(b.id)).slice(0, 60);
}

export class AlphaTraderCollector {
  constructor(storage, env) {
    this.storage = storage;
    this.env = env;
    this.pending = new Map();
    this.daily = new Map();
    setupTraderStorage(storage.sql);
  }

  collect(lane, now = Date.now()) {
    if (!Object.hasOwn(lanes, lane) || !this.env.ALPHA_BOARD || !traderLaneEnabled(this.env, lane)) return;
    if (!this.pending.has(lane)) {
      this.pending.set(lane, this.refresh(lane, now).finally(() => this.pending.delete(lane)));
    }
    return this.pending.get(lane);
  }

  async refresh(lane, now) {
    const { sql } = this.storage;
    const previousRow = sql.exec("SELECT payload FROM alpha_trader_state WHERE lane = ?", lane).toArray()[0];
    const previous = previousRow ? JSON.parse(previousRow.payload) : null;
    if (previous?.mirrorPending) {
      await this.mirror(lane, previous, now);
      if (now < previous.nextAt) return;
    }
    // v1 fixes a Workerd redirect option that failed before an upstream request. Keep quota checkpoints.
    const retryPreTransportFailure = previous?.transportVersion === undefined &&
      previous?.reason === "collection_failed" && previous.retrievedAt === null;
    if (previous && now < previous.nextAt && !retryPreTransportFailure) return;

    const nextAt = now + (lanes[lane][2] - 1) * minute;
    const store = reading => sql.exec(`INSERT INTO alpha_trader_state VALUES (?, ?)
      ON CONFLICT(lane) DO UPDATE SET payload = excluded.payload`, lane, JSON.stringify(reading));
    // A restart after the upstream call begins still consumes this slot.
    store({ ...previous, transportVersion, nextAt });
    const result = await collectTraderLane(lane, this.env, now);
    if (result.state === "disabled") return;
    const expires = previous?.retrievedAt != null && now - previous.retrievedAt >= traderRetention;
    const reading = { transportVersion, state: result.state, reason: result.reason ?? null, checkedAt: now,
      retrievedAt: result.batch ? result.retrievedAt : expires ? null : previous?.retrievedAt ?? null,
      nextAt: Math.max(now + (result.retryMs ?? 0), nextAt),
      mirrorPending: true, batch: result.batch ?? (expires ? null : previous?.batch ?? null) };
    const bucket = Math.floor(now / day);
    this.storage.transactionSync(() => {
      if (result.batch) {
        // Freeze the first observed 30-day account-level reading per lane per UTC day.
        const daily = reading.batch.performance.filter(row => row.timeframe === "30d" && row.market === null);
        const inserted = sql.exec("INSERT OR IGNORE INTO alpha_trader_daily VALUES (?, ?, ?)", lane, bucket, JSON.stringify(daily));
        if (inserted.rowsWritten) this.daily.delete(lane);
        const previousActivities = new Map((previous?.batch?.activity ?? []).map(item => [item.id, item]));
        for (const event of result.batch.activity) {
          const existing = previousActivities.get(event.id);
          if (existing && (existing.receipt || !event.receipt)) continue;
          const kind = existing ? "trader.activity_verified" : "trader.activity";
          // The shared replay index makes repeated fills harmless after restarts and provider overlaps.
          sql.exec(`INSERT INTO alpha_events (kind, block, received_at, payload) VALUES (?, ?, ?, ?)
            ON CONFLICT DO NOTHING`, kind, event.receipt?.block ?? 0, reading.retrievedAt, JSON.stringify(event));
        }
        reading.batch.activity = retainActivity(previous?.batch?.activity, reading.batch, now);
      }
      sql.exec("DELETE FROM alpha_trader_daily WHERE lane = ? AND day <= ?", lane, bucket - retentionDays);
      store(reading);
    });
    if (reading.reason && reading.reason !== previous?.reason) {
      console.warn("Alpha trader collection delayed", { lane, reason: reading.reason, retryAt: reading.nextAt });
    }
    await this.mirror(lane, reading, now);
  }

  async mirror(lane, reading, now) {
    if (reading.lastMirrorAt && now - reading.lastMirrorAt < nextMirrorDelay) return;
    const { sql } = this.storage;
    const bucket = Math.floor(now / day);
    let cached = this.daily.get(lane);
    if (cached?.bucket !== bucket) {
      const rows = sql.exec(`SELECT payload FROM alpha_trader_daily WHERE lane = ? AND day > ?
        ORDER BY day DESC LIMIT ?`, lane, bucket - retentionDays, retentionDays).toArray();
      cached = { bucket, samples: rows.map(row => JSON.parse(row.payload)) };
      this.daily.set(lane, cached);
    }
    try {
      await publishTraderReading(this.env.ALPHA_BOARD, lane, reading, cached.samples);
      reading.mirrorPending = false;
    } catch {
      reading.lastMirrorAt = now;
      console.warn("Alpha trader D1 publication failed", lane);
    }
    sql.exec("UPDATE alpha_trader_state SET payload = ? WHERE lane = ?", JSON.stringify(reading), lane);
  }
}
