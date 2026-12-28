import { historyRanges } from "../market/history.js";
import { tendies } from "../market/instruments.js";
import { tendiesPoolAddress, tendiesPoolSource } from "../market/tendies.js";
import { collectTendiesTrades, tendiesTradeRetention } from "../market/tendies-history.js";

const intervals = { "1m": 60_000, "5m": 300_000, "30m": 1_800_000, "1h": 3_600_000, "1d": 86_400_000 };
const defaults = { "1D": "30m", "1W": "1h", "1M": "1d", ALL: "1d" };

export class TendiesCandles {
  constructor(state) {
    this.storage = state.storage;
    this.sql = this.storage.sql;
    this.pending = null;
    this.nextPoll = 0;
    this.sql.exec("CREATE TABLE IF NOT EXISTS tendies_swaps (block INTEGER, idx INTEGER, at INTEGER, price REAL, volume REAL, PRIMARY KEY (block, idx))");
    this.sql.exec("CREATE INDEX IF NOT EXISTS tendies_swaps_by_time ON tendies_swaps (at)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS tendies_scan (id INTEGER PRIMARY KEY, firstBlock INTEGER, firstAt INTEGER, lastBlock INTEGER, lastAt INTEGER)");
  }

  scan() {
    return this.sql.exec("SELECT firstBlock, firstAt, lastBlock, lastAt FROM tendies_scan WHERE id=1").toArray()[0];
  }

  async collect() {
    if (this.pending) return this.pending;
    if (Date.now() < this.nextPoll) return;
    this.nextPoll = Date.now() + 55_000;
    this.pending = this.sync().finally(() => { this.pending = null; });
    return this.pending;
  }

  async sync() {
    const now = Date.now();
    let scan = this.scan();
    const windows = await collectTendiesTrades(scan, now);
    if (!windows.length) return;
    this.storage.transactionSync(() => {
      for (const { first, last, trades } of windows) {
        for (const trade of trades) this.sql.exec("INSERT OR IGNORE INTO tendies_swaps VALUES (?, ?, ?, ?, ?)",
          trade.block, trade.index, trade.at, trade.price, trade.volume);
        if (!scan) scan = { firstBlock: first.number, firstAt: first.at, lastBlock: last.number, lastAt: last.at };
        if (first.number < scan.firstBlock) Object.assign(scan, { firstBlock: first.number, firstAt: first.at });
        if (last.number > scan.lastBlock) Object.assign(scan, { lastBlock: last.number, lastAt: last.at });
      }
      this.sql.exec("INSERT OR REPLACE INTO tendies_scan VALUES (1, ?, ?, ?, ?)",
        scan.firstBlock, scan.firstAt, scan.lastBlock, scan.lastAt);
      this.sql.exec("DELETE FROM tendies_swaps WHERE at < ?", now - tendiesTradeRetention);
    });
  }

  series(range, requestedInterval, now = Date.now()) {
    const interval = requestedInterval ?? defaults[range];
    if (!Object.hasOwn(intervals, interval) || !Object.hasOwn(historyRanges, range)) return null;
    const duration = intervals[interval];
    const scan = this.scan();
    const requestedTo = scan?.lastAt ?? now;
    const requestedFrom = historyRanges[range] == null ? null : requestedTo - historyRanges[range];
    const from = Math.ceil(Math.max(requestedFrom ?? 0, scan?.firstAt ?? requestedTo, requestedTo - tendiesTradeRetention) / duration) * duration;
    const through = Math.floor(requestedTo / duration) * duration;
    const candles = this.sql.exec(`
      WITH ordered AS (
        SELECT at - at % ? AS bucket, price, volume,
          row_number() OVER (PARTITION BY at - at % ? ORDER BY block, idx) AS first_trade,
          row_number() OVER (PARTITION BY at - at % ? ORDER BY block DESC, idx DESC) AS last_trade
        FROM tendies_swaps WHERE at >= ? AND at < ?
      )
      SELECT bucket AS at, max(CASE WHEN first_trade = 1 THEN price END) AS open,
        max(price) AS high, min(price) AS low, max(CASE WHEN last_trade = 1 THEN price END) AS close,
        sum(volume) AS volume FROM ordered GROUP BY bucket ORDER BY bucket
    `, duration, duration, duration, from, through).toArray();
    const observedFrom = candles[0]?.at ?? null;
    const observedTo = candles.at(-1)?.at ?? null;
    const state = candles.length === 0 ? "unavailable" : requestedFrom != null && scan.firstAt <= requestedFrom
      ? "available" : "partial";
    return { id: tendies.id, range, interval, kind: "candles", state, unit: "WETH", source: tendiesPoolSource,
      sourceUrl: "https://robinhoodchain.blockscout.com/address/" + tendiesPoolAddress,
      adjustedForSplits: false, candles, points: candles.map(bar => ({ at: bar.at, value: bar.close })),
      coverage: { requestedFrom, requestedTo, observedFrom, observedTo, samplingFrom: scan?.firstAt ?? null },
      ...(scan && now - scan.lastAt > 45 * 60_000 && { retainedAt: scan.lastAt }) };
  }
}
