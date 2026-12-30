import { AlphaTraderCollector } from "../research/traders/collector.js";
import { backfillPoolPrices } from "../onchain/curated-evm-market.js";
import { tendiesFallbackRpcUrl } from "../market/tendies.js";
import { alphaRpc, blockRequest, blockTag, decodeLaunch, parseBlock, ponsV3, quantity, robinhoodChain, robinhoodChainId } from "../onchain/robinhood-launches.js";
import { activityFreshMs, activityScheduleMs, collectPoolActivity, emptyPoolActivity, nativeEth, summarizePoolActivity } from "../onchain/robinhood-activity.js";
import { collectTokenMetadata, emptyAlphaToken, launchContext, metadataMaxAge, tokenMarket } from "../onchain/robinhood-research.js";
import { collectDexSnapshotBatch, dexSnapshotNetworks, dexSnapshotSlot, launchPoolSnapshotLimit, launchPoolSnapshotReading,
  launchSnapshotFromDexBatch, marketNetwork, marketSnapshotReading, nextDexSnapshotAttempt,
  refreshMarketSnapshot } from "../onchain/curated-pool-snapshot.js";
import { collectCuratedMarket, curatedMarketDirectory, curatedMarkets, emptyCuratedMarket, marketMaxFinalityLagMs } from "../onchain/curated-markets.js";
import { publishAlphaBoard } from "../onchain/alpha-board.js";
import { alphaCandidateHistoryMs, alphaCandidateLookbackMs, alphaCandidates, defaultAlphaCandidateLimit, maxAlphaCandidateLimit } from "../onchain/alpha-candidates.js";
import { advancePoolTape, emptyPoolTape, poolTapeDisplayLimit } from "../onchain/alpha-pool-tape.js";
import { confirmPonsPaperQuote, observePonsPaperQuote, paperQuoteDelayMs, paperQuoteGraceMs, paperQuoteHorizons,
  paperExitResults, paperQuoteInputWei, ponsNativePoolKey, ponsQuoter } from "../onchain/alpha-paper-quotes.js";
import { nextWalletLeadersPoll, pollWalletLeaders, walletLeadersReading } from "../onchain/alpha-wallet-leaders.js";
import { emptyAlphaWallets, summarizeWalletActivity } from "../onchain/robinhood-wallet-activity.js";
import { emptyAlphaTape, RobinhoodTape } from "../onchain/robinhood-tape.js";

const maxWindow = 2000;
const maxLogs = 80;
const retention = 30 * 86_400_000;
const backfillLookback = 7 * 86_400_000;
// The first observed v3 receipt bounds this pilot's historical scan until
// the factory's historical implementation boundaries have been verified.
const verifiedV3Block = 148_499_085;
const schedule = 55_000;
const primaryScanCooldown = 2 * 60_000;
const fallbackScanRpc = requests => alphaRpc(requests, fetch, tendiesFallbackRpcUrl);
const activityMaxLag = 30 * 60_000;
const metadataSchedule = 2 * 60_000;
const marketSchedule = 5 * 60_000;
const activeMarketSchedule = 20_000;
const poolTapeSchedule = 15_000;
const poolTapeAge = 24 * 60 * 60_000;
const poolTapeOverdue = 6 * 60_000;
const retainedMarketSwaps = 180;
const priceBucket = 15 * 60_000;
const historyRetention = 8 * 86_400_000;
const retainedMarketSwapAge = 6 * 60 * 60_000;
const paperSampleLimit = 8;
const paperSampleSpacing = 30 * 60_000;
const paperSampleInterval = 86_400_000;
const paperSampleRetention = 7 * paperSampleInterval;
const paperRetryInterval = 45_000;
const paperQuoteTransportErrors = new Set(["rpc_rate_limited", "rpc_unavailable", "rpc_incomplete"]);
const needsPaperFinality = item => item.state === "provisional" || item.finality === "provisional";

function retainMarketSwaps(previous, next) {
  if (!previous?.history || !next.history || (previous.anchor.position === next.anchor.position &&
      previous.anchor.hash !== next.anchor.hash)) return next;
  const trades = new Map();
  for (const swap of [...previous.history.swaps, ...next.history.swaps]) {
    if (swap.at >= next.anchor.at - retainedMarketSwapAge) trades.set(swap.id, swap);
  }
  return { ...next, history: { ...next.history, swaps: [...trades.values()]
    .sort((left, right) => left.at - right.at || left.position - right.position).slice(-retainedMarketSwaps) } };
}

export class AlphaCollector {
  constructor(state, env) {
    this.state = state;
    this.coinMarketCapKey = env?.CMC_PRO_API_KEY?.trim();
    this.boardDatabase = env?.ALPHA_BOARD;
    this.traderEnvironment = env;
    this.storage = state.storage;
    this.sql = this.storage.sql;
    this.recentSwaps = new RobinhoodTape();
    this.pendingMarkets = new Map();
    this.pendingSnapshots = null;
    this.dexSnapshotSchedule = undefined;
    this.launchPoolSnapshots = undefined;
    this.pendingBackfills = new Map();
    this.pendingPoolTapes = new Map();
    this.poolTapeReads = new Map();
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_checkpoints (block INTEGER PRIMARY KEY, payload TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_status (key TEXT PRIMARY KEY, payload TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_events (
      cursor INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, block INTEGER NOT NULL, received_at INTEGER NOT NULL, payload TEXT NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS alpha_event_kind_cursor ON alpha_events(kind, cursor DESC)");
    this.sql.exec(`CREATE INDEX IF NOT EXISTS alpha_publication_correction_cursor ON alpha_events(
      CAST(json_extract(payload, '$.originalCursor') AS INTEGER), cursor DESC) WHERE kind = 'signal.publication_corrected'`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_paper_quotes (
      cursor INTEGER PRIMARY KEY, token_id TEXT NOT NULL, published_at INTEGER NOT NULL,
      next_at INTEGER, corrected_at INTEGER, payload TEXT NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS alpha_events_received_at ON alpha_events(received_at)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_launches (
      cursor INTEGER PRIMARY KEY, block INTEGER NOT NULL, block_time INTEGER NOT NULL,
      raw TEXT NOT NULL, payload TEXT NOT NULL, orphaned_cursor INTEGER
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS alpha_launch_order ON alpha_launches(block_time DESC, cursor DESC)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS alpha_launch_token ON alpha_launches(json_extract(payload, '$.id'), cursor DESC)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_activity_windows (
      observed_at INTEGER PRIMARY KEY, through_block INTEGER NOT NULL, payload TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS alpha_activity_complete_head ON alpha_activity_windows(through_block DESC, observed_at DESC)
      WHERE json_extract(payload, '$.complete') = 1 AND json_extract(payload, '$.status') = 'observed'`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_activity_evidence (
      evidence_id TEXT PRIMARY KEY, block INTEGER NOT NULL, observed_at INTEGER NOT NULL, payload TEXT NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS alpha_activity_evidence_observed_at ON alpha_activity_evidence(observed_at)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS alpha_activity_pool ON alpha_activity_evidence(json_extract(payload, '$.raw.log.topics[1]'), block DESC)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_signal_episodes (
      episode INTEGER PRIMARY KEY, token_id TEXT NOT NULL, pool_id TEXT NOT NULL, signal TEXT NOT NULL,
      opened_block INTEGER NOT NULL, closed_block INTEGER, last_qualified_at INTEGER NOT NULL, event_cursor INTEGER
    )`);
    this.sql.exec(`CREATE UNIQUE INDEX IF NOT EXISTS alpha_open_signal ON alpha_signal_episodes(token_id, pool_id, signal)
      WHERE closed_block IS NULL`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS alpha_closed_signal ON alpha_signal_episodes(token_id, pool_id, signal, closed_block)
      WHERE closed_block IS NOT NULL`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_token_metadata (
      token_id TEXT PRIMARY KEY, launch_evidence_id TEXT NOT NULL, block INTEGER NOT NULL,
      observed_at INTEGER NOT NULL, payload TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_curated_markets (
      id TEXT PRIMARY KEY, checked_at INTEGER NOT NULL, payload TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_pool_scan (
      market_id TEXT PRIMARY KEY, checked_at INTEGER NOT NULL, payload TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_pool_swaps (
      market_id TEXT NOT NULL, swap_id TEXT NOT NULL, observed_at INTEGER NOT NULL, position INTEGER NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY (market_id, swap_id)
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS alpha_pool_swap_order ON alpha_pool_swaps(market_id, observed_at DESC, position DESC, swap_id DESC)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_pool_prices (
      id TEXT NOT NULL, bucket INTEGER NOT NULL, observed_at INTEGER NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY (id, bucket)
    )`);
  }

  rows(query, ...bindings) {
    return this.sql.exec(query, ...bindings).toArray();
  }

  status() {
    const record = this.rows("SELECT payload FROM alpha_status WHERE key = 'scanner'")[0];
    return record ? JSON.parse(record.payload) : { retryAt: 0, fromBlock: null, fromAt: null,
      head: null, checkedAt: null, lastSuccessAt: null, reason: "pending_collection", floor: 0 };
  }

  save(status) {
    this.sql.exec("INSERT OR REPLACE INTO alpha_status VALUES ('scanner', ?)", JSON.stringify(status));
  }

  checkpoints(limit = 1) {
    return this.rows("SELECT payload FROM alpha_checkpoints ORDER BY block DESC LIMIT ?", limit).map(row => JSON.parse(row.payload));
  }

  event(kind, block, receivedAt, payload) {
    return this.rows("INSERT INTO alpha_events(kind, block, received_at, payload) VALUES (?, ?, ?, ?) RETURNING cursor",
      kind, block, receivedAt, JSON.stringify(payload))[0].cursor;
  }

  collect() {
    this.pending ??= this.scan().then(async () => {
      await this.collectActivity();
      await this.collectMetadata();
      const board = this.recordSignalPublications();
      if (this.boardDatabase) {
        const now = Date.now();
        await publishAlphaBoard(this.boardDatabase, { ...board, recentPublications: this.recentSignalPublications(now) }, now)
          .catch(() => console.warn("Alpha candidate board publication failed"));
      }
    }).finally(() => { this.pending = null; });
    return this.pending;
  }

  collectPoolSnapshots() {
    this.pendingSnapshots ??= this.refreshPoolSnapshots().finally(() => { this.pendingSnapshots = null; });
    return this.pendingSnapshots;
  }

  async refreshPoolSnapshots() {
    const tracked = curatedMarkets.flatMap(market => market.researchVenue ?
      [market, { ...market, ...market.researchVenue }] : [market]);
    const batch = await this.refreshDexSnapshots(tracked);
    if (!batch && !this.coinMarketCapKey) return;
    await Promise.all(tracked.map(async market => {
      const record = this.poolSnapshotRecord(market.id);
      const next = await refreshMarketSnapshot(market, record, { batch, apiKey: this.coinMarketCapKey });
      if (next === record) return;
      this.sql.exec("INSERT OR REPLACE INTO alpha_status VALUES (?, ?)", "pool-snapshot:" + market.id, JSON.stringify(next));
    }));
  }

  launchPoolSnapshotRecord() {
    if (this.launchPoolSnapshots === undefined) {
      const record = this.rows("SELECT payload FROM alpha_status WHERE key = 'launch-pool-snapshots'")[0];
      this.launchPoolSnapshots = record ? JSON.parse(record.payload) : null;
    }
    return this.launchPoolSnapshots;
  }

  async refreshDexSnapshots(tracked) {
    if (this.dexSnapshotSchedule === undefined) {
      const record = this.rows("SELECT payload FROM alpha_status WHERE key = 'dex-snapshot-schedule'")[0];
      this.dexSnapshotSchedule = record ? JSON.parse(record.payload) : null;
      if (!record) {
        const previous = this.launchPoolSnapshotRecord();
        if (previous?.reason === "rate_limited") {
          const priorAttempt = { ...previous, retryAfterAt: previous.retryAt ?? 0 };
          this.dexSnapshotSchedule = nextDexSnapshotAttempt(0, null, priorAttempt);
          this.launchPoolSnapshots = { ...previous, retryAt: this.dexSnapshotSchedule.retryAt };
        }
      }
    }
    const schedule = this.dexSnapshotSchedule;
    if (schedule && schedule.retryAt > Date.now()) return null;
    const slot = schedule?.slot ?? 0;
    const network = dexSnapshotNetworks[slot];
    const launches = network === "robinhood" ? this.rows(`SELECT payload, orphaned_cursor FROM alpha_launches
      ORDER BY block_time DESC, cursor DESC LIMIT ?`, launchPoolSnapshotLimit)
      .filter(row => row.orphaned_cursor === null).map(row => JSON.parse(row.payload)).filter(launch => launch.pool) : [];
    const pools = tracked.filter(market => marketNetwork(market) === network).map(market => market.pool)
      .concat(launches.map(launch => launch.pool.id));
    // Reserve a slot before dialing the provider so a restart cannot immediately repeat the request.
    const reservation = { ...schedule, slot, retryAt: Date.now() + (schedule?.reason ? 60 * 60_000 : dexSnapshotSlot) };
    const scheduleSql = "INSERT OR REPLACE INTO alpha_status VALUES ('dex-snapshot-schedule', ?)";
    this.sql.exec(scheduleSql, JSON.stringify(reservation));
    this.dexSnapshotSchedule = reservation;
    const batch = await collectDexSnapshotBatch(network, pools);
    const next = nextDexSnapshotAttempt(slot, schedule, batch);
    const snapshot = network === "robinhood" || batch.reason ?
      launchSnapshotFromDexBatch(launches, this.launchPoolSnapshotRecord(), batch, next.retryAt) : null;
    this.storage.transactionSync(() => {
      this.sql.exec(scheduleSql, JSON.stringify(next));
      if (snapshot) {
        this.sql.exec("INSERT OR REPLACE INTO alpha_status VALUES ('launch-pool-snapshots', ?)", JSON.stringify(snapshot));
      }
    });
    this.dexSnapshotSchedule = next;
    if (snapshot) this.launchPoolSnapshots = snapshot;
    return batch;
  }

  collectMarkets() {
    return Promise.all(curatedMarkets.map(market => this.queueMarket(market, marketSchedule)));
  }

  queueMarket(market, interval) {
    let pending = this.pendingMarkets.get(market.id);
    if (!pending) {
      pending = this.collectMarket(market, interval).then(() => this.marketBackfill(market))
        .finally(() => this.pendingMarkets.delete(market.id));
      this.pendingMarkets.set(market.id, pending);
    }
    return pending;
  }

  async collectMarket(market, interval) {
    const now = Date.now();
    const row = this.rows("SELECT checked_at, payload FROM alpha_curated_markets WHERE id = ?", market.id)[0];
    const previous = row ? JSON.parse(row.payload) : null;
    const retry = previous?.reason === "rpc_rate_limited" || previous?.history?.reason === "history_rate_limited";
    if (row && now - row.checked_at < (retry ? marketSchedule : interval)) return;
    let next;
    try {
      next = await collectCuratedMarket(market, previous);
      if (previous?.anchor && (next.anchor.position < previous.anchor.position || next.anchor.at < previous.anchor.at)) {
        next = { ...previous, state: "stale", reason: "rpc_head_behind" };
      } else next = retainMarketSwaps(previous, next);
    } catch (error) {
      const reason = ["rpc_rate_limited", "rpc_unavailable", "rpc_incomplete", "unverified_market_pool", "unverified_market_anchor", "invalid_market_chain"].includes(error.message)
        ? error.message : "market_collection_unavailable";
      next = previous?.anchor ? { ...previous, state: "stale", reason } : emptyCuratedMarket(market, reason);
    }
    this.storage.transactionSync(() => {
      this.sql.exec("INSERT OR REPLACE INTO alpha_curated_markets VALUES (?, ?, ?)", market.id, now, JSON.stringify(next));
      if (next.state !== "observed" || !next.price || next.price.basis === "last_sampled_swap") return;
      if (previous?.anchor?.position === next.anchor.position && previous.anchor.hash !== next.anchor.hash) {
        this.sql.exec("DELETE FROM alpha_pool_prices WHERE id = ? AND observed_at >= ?", market.id, previous.anchor.at);
      }
      this.savePoolPrice(market.id, {
        ...next.price, position: next.anchor.position, hash: next.anchor.hash, source: next.source,
        sourceUrl: market.explorer + "/block/" + next.anchor.position,
      });
      this.sql.exec("DELETE FROM alpha_pool_prices WHERE id = ? AND bucket < ?", market.id, now - historyRetention);
    });
  }

  savePoolPrice(id, { at, value, position, hash, source, sourceUrl }) {
    const bucket = Math.floor(at / priceBucket) * priceBucket;
    this.sql.exec(`INSERT INTO alpha_pool_prices VALUES (?, ?, ?, ?) ON CONFLICT(id, bucket) DO UPDATE SET
      observed_at = excluded.observed_at, payload = excluded.payload WHERE excluded.observed_at > alpha_pool_prices.observed_at`,
      id, bucket, at, JSON.stringify({ at, value, position, hash, source, sourceUrl }));
  }

  marketBackfill(market) {
    if (market.kind !== "evm") return;
    const row = this.rows("SELECT payload FROM alpha_curated_markets WHERE id = ?", market.id)[0];
    return this.backfillMarket(market, row ? JSON.parse(row.payload) : null);
  }

  backfillMarket(market, snapshot) {
    if (market.kind !== "evm" || snapshot?.state !== "observed" || !snapshot.identity || snapshot.quoteDecimals === null) return;
    let pending = this.pendingBackfills.get(market.id);
    if (pending) return pending;
    const key = "pool-backfill:" + market.id;
    const now = Date.now();
    const prior = this.rows("SELECT payload FROM alpha_status WHERE key = ?", key)[0];
    const stored = prior ? JSON.parse(prior.payload) : null;
    if (stored?.retryAt > now) return;
    const config = snapshot.source === market.fallback?.source ? { ...market, ...market.fallback } : market;
    pending = backfillPoolPrices(config, snapshot).then(({ points, volume }) => {
      this.storage.transactionSync(() => {
        for (const point of points) this.savePoolPrice(market.id, point);
        const retryAt = now + (volume ? marketSchedule : 30 * 60_000);
        this.sql.exec("INSERT OR REPLACE INTO alpha_status VALUES (?, ?)", key,
          JSON.stringify({ retryAt, volume: volume ?? stored?.volume ?? null }));
      });
    }).catch(() => {
      this.sql.exec("INSERT OR REPLACE INTO alpha_status VALUES (?, ?)", key,
        JSON.stringify({ retryAt: now + 30 * 60_000, volume: stored?.volume ?? null }));
    }).finally(() => this.pendingBackfills.delete(market.id));
    this.pendingBackfills.set(market.id, pending);
    return pending;
  }

  poolSnapshotRecord(id) {
    const row = this.rows("SELECT payload FROM alpha_status WHERE key = ?", "pool-snapshot:" + id)[0];
    return row ? JSON.parse(row.payload) : null;
  }

  markets({ id } = {}) {
    return curatedMarketDirectory(id, config => {
      const marketId = config.id;
      const recorded = this.poolSnapshotRecord(marketId);
      const snapshot = marketSnapshotReading(recorded);
      const row = this.rows("SELECT payload FROM alpha_curated_markets WHERE id = ?", marketId)[0];
      const market = row ? { quoteAdjustmentRaw: null, ...JSON.parse(row.payload) } : emptyCuratedMarket(config);
      if (snapshot) market.snapshot = snapshot;
      if (config.researchVenue) {
        const { id, pool, venue } = config.researchVenue;
        market.researchVenue = { pool, venue, poolUrl: config.explorer + "/address/" + pool,
          snapshot: marketSnapshotReading(this.poolSnapshotRecord(id)) };
      }
      market.snapshotCoverage = { checkedAt: Math.max(recorded?.checkedAt ?? 0, recorded?.fallbackCheckedAt ?? 0) || null,
        reason: recorded?.reason ??
        (snapshot?.state === "stale" ? "snapshot_overdue" : snapshot ? null : "pending_collection") };
      if (!market?.anchor) return market;
      if (market.state === "observed" && (Date.now() - market.anchor.at > marketMaxFinalityLagMs ||
          Date.now() - market.receivedAt > 3 * marketSchedule)) {
        market.state = "stale";
        market.reason = "market_snapshot_overdue";
      }
      const day = 86_400_000;
      const from = market.price?.at ?? market.anchor.at;
      const changes = [day, 7 * day].map(period => {
        if (market.state !== "observed" || !market.price || market.price.basis === "last_sampled_swap") return null;
        const target = from - period;
        const earliest = target - 10 * 60_000;
        const latest = target + 10 * 60_000;
        const prior = this.rows(`SELECT payload FROM alpha_pool_prices WHERE id = ?
          AND bucket BETWEEN ? AND ? AND observed_at BETWEEN ? AND ? ORDER BY ABS(observed_at - ?) LIMIT 1`,
          marketId, Math.floor(earliest / priceBucket) * priceBucket, latest, earliest, latest, target)[0];
        if (!prior) return null;
        const point = JSON.parse(prior.payload);
        return { percent: (market.price.value / point.value - 1) * 100, from: point.at, to: market.price.at };
      });
      if (changes.some(Boolean)) market.changes = { day: changes[0], week: changes[1] };
      const volumeRow = this.rows("SELECT payload FROM alpha_status WHERE key = ?", "pool-backfill:" + marketId)[0];
      const volume = volumeRow ? JSON.parse(volumeRow.payload)?.volume : null;
      if (volume && from - volume.to < marketMaxFinalityLagMs && market.state === "observed") market.volume24h = volume;
      if (id) {
        const marks = this.rows("SELECT payload FROM alpha_pool_prices WHERE id = ? ORDER BY bucket", marketId);
        if (marks.length) market.priceHistory = marks.map(row => JSON.parse(row.payload));
      }
      return market;
    });
  }

  async rollback(points, status, now, rpc) {
    const blocks = (await rpc(points.map(point => blockRequest(point.number)))).map(parseBlock);
    const common = points.find((point, index) => point.hash === blocks[index].hash && point.number === blocks[index].number);
    if (!common) throw new Error("finalized_checkpoint_diverged");
    this.storage.transactionSync(() => {
      const orphaned = this.rows("SELECT cursor, block, payload FROM alpha_launches WHERE block > ? AND orphaned_cursor IS NULL", common.number);
      for (const row of orphaned) {
        const launch = JSON.parse(row.payload);
        const cursor = this.event("signal.corrected", row.block, now, { id: launch.id, evidenceId: launch.evidenceId,
          originalCursor: row.cursor, reason: "block_reorganized" });
        this.sql.exec("UPDATE alpha_launches SET orphaned_cursor = ? WHERE cursor = ?", cursor, row.cursor);
      }
      this.reconcileSignalPublications(common.number, now);
      this.sql.exec("DELETE FROM alpha_checkpoints WHERE block > ?", common.number);
      this.sql.exec("DELETE FROM alpha_activity_evidence WHERE block > ?", common.number);
      this.sql.exec("DELETE FROM alpha_activity_windows WHERE through_block > ?", common.number);
      this.sql.exec("DELETE FROM alpha_token_metadata WHERE block > ?", common.number);
      this.saveActivityStatus({ checkedAt: now, reason: "reorg_recovery" });
      this.save({ ...status, checkedAt: now, head: common, retryAt: now + schedule, reason: "reorg_recovery" });
    });
  }

  async scan() {
    const now = Date.now();
    const prior = this.status();
    // Retry a checkpoint written by an older collector that never tried the fallback.
    if (prior.retryAt > now && (prior.reason !== "rpc_rate_limited" || prior.fallbackAttempted)) return;
    let primaryRetryAt = prior.primaryRetryAt ?? 0;
    try {
      if (primaryRetryAt > now) {
        await this.scanWithRpc(prior, now, fallbackScanRpc, true);
        return;
      }
      try {
        await this.scanWithRpc(prior, now, alphaRpc);
      } catch (error) {
        if (!["rpc_rate_limited", "rpc_unavailable", "rpc_incomplete", "log_window_failed"].includes(error.message) &&
            error.name !== "TimeoutError" && !(error instanceof TypeError)) throw error;
        if (error.message === "rpc_rate_limited") primaryRetryAt = now + primaryScanCooldown;
        await this.scanWithRpc({ ...prior, primaryRetryAt }, now, fallbackScanRpc, true);
      }
    } catch (error) {
      const allowed = ["wrong_chain", "rpc_head_behind", "log_window_failed", "rpc_rate_limited", "finalized_checkpoint_diverged",
        "invalid_block", "invalid_finalized_time", "invalid_checkpoint_block", "discontinuous_window",
        "bad_log_block", "unverified_receipt", "unverified_launch", "rpc_incomplete", "rpc_unavailable"];
      const reason = allowed.includes(error.message) ? error.message : "rpc_coverage_gap";
      console.warn("Alpha scan incomplete", reason, error.name);
      this.save({ ...prior, primaryRetryAt, reason, checkedAt: now, fallbackAttempted: true, retryAt: now + (reason === "rpc_rate_limited" ? 300_000 : schedule) });
    }
  }

  async scanWithRpc(prior, now, rpc, fallback = false) {
    const [chain, finalized] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest("finalized")]);
    if (quantity(chain) !== robinhoodChainId) throw new Error("wrong_chain");
    const tip = parseBlock(finalized);
    if (tip.at > now + 30_000) throw new Error("invalid_finalized_time");
    const [checkpoint] = this.checkpoints();
    if (checkpoint && tip.number < checkpoint.number) throw new Error("rpc_head_behind");
    if (checkpoint) {
      const [saved] = await rpc([blockRequest(checkpoint.number)]);
      const canonical = parseBlock(saved);
      if (canonical.number !== checkpoint.number) throw new Error("invalid_checkpoint_block");
      if (canonical.hash !== checkpoint.hash) {
        if (fallback) throw new Error("finalized_checkpoint_diverged");
        await this.rollback(this.checkpoints(16), prior, now, rpc);
        return;
      }
    }
    if (checkpoint?.number === tip.number) {
      const current = { ...prior, checkedAt: now, lastSuccessAt: now, reason: null, retryAt: now + schedule };
      if (prior.fromBlock > verifiedV3Block && prior.fromAt > now - backfillLookback &&
          (prior.backfillRetryAt ?? 0) <= now) {
        const end = prior.fromBlock - 1;
        try {
          const window = await this.loadWindow(Math.max(verifiedV3Block, end - maxWindow + 1), end, undefined, rpc);
          const [boundary] = await rpc([blockRequest(prior.fromBlock)]);
          if (parseBlock(boundary).parentHash !== window.end.hash) throw new Error("discontinuous_window");
          this.commit(window, current, Date.now(), true);
          return;
        } catch {
          // Older coverage stays unchanged while the confirmed head remains usable.
          this.save({ ...current, backfillRetryAt: now + primaryScanCooldown });
          return;
        }
      }
      this.save(current);
      return;
    }
    const from = checkpoint ? checkpoint.number + 1 : Math.max(verifiedV3Block, tip.number - maxWindow + 1);
    if (from > tip.number) throw new Error("rpc_head_behind");
    let span = Math.min(maxWindow, tip.number - from + 1);
    for (let attempt = 0; attempt < 5; attempt++) {
      const to = from + span - 1;
      try {
        const window = await this.loadWindow(from, to, checkpoint, rpc);
        this.commit(window, prior, Date.now());
        return;
      } catch (error) {
        if (error.message !== "log_window_failed" || span <= 1 || attempt === 4) throw error;
        span = Math.max(1, Math.floor(span / 2));
      }
    }
  }

  async loadWindow(from, to, checkpoint, rpc) {
    const [rawFirst, rawEnd, logs] = await rpc([blockRequest(from), blockRequest(to), {
      method: "eth_getLogs", params: [{ address: ponsV3.emitter, topics: [ponsV3.topic], fromBlock: blockTag(from), toBlock: blockTag(to) }],
    }]);
    const first = parseBlock(rawFirst);
    const end = parseBlock(rawEnd);
    if (first.number !== from || end.number !== to || first.at > end.at ||
        (checkpoint && first.parentHash !== checkpoint.hash)) throw new Error("discontinuous_window");
    if (!Array.isArray(logs) || logs.length >= maxLogs) throw new Error("log_window_failed");
    const numbers = [...new Set(logs.map(log => quantity(log.blockNumber)))];
    if (numbers.some(number => !Number.isSafeInteger(number) || number < from || number > to)) throw new Error("bad_log_block");
    const blocks = new Map((await rpc(numbers.map(blockRequest))).map(parseBlock).map(block => [block.number, block]));
    const hashes = [...new Set(logs.map(log => log.transactionHash))];
    const receipts = await rpc(hashes.map(hash => ({ method: "eth_getTransactionReceipt", params: [hash] })));
    const seen = new Set();
    const launches = [];
    for (const log of logs) {
      const block = blocks.get(quantity(log.blockNumber));
      const receipt = receipts[hashes.indexOf(log.transactionHash)];
      if (!block || receipt?.status !== "0x1" || receipt.blockHash !== log.blockHash || receipt.transactionHash !== log.transactionHash ||
          !receipt.logs?.some(item => item.logIndex === log.logIndex && item.data === log.data &&
            item.address === log.address && JSON.stringify(item.topics) === JSON.stringify(log.topics))) throw new Error("unverified_receipt");
      const candidate = decodeLaunch(log, block, receipt.logs);
      if (!candidate || candidate.protocol !== ponsV3.version) throw new Error("unverified_launch");
      if (seen.has(candidate.evidenceId)) continue;
      seen.add(candidate.evidenceId);
      launches.push({ candidate, raw: { block, log, relatedLogs: receipt.logs.filter(item => item.address !== log.address || item.logIndex !== log.logIndex) } });
    }
    const [confirm] = await rpc([blockRequest(to)]);
    if (parseBlock(confirm).hash !== end.hash) throw new Error("discontinuous_window");
    launches.sort((a, b) => a.candidate.block - b.candidate.block ||
      a.candidate.transactionIndex - b.candidate.transactionIndex || a.candidate.logIndex - b.candidate.logIndex);
    return { first, end, launches };
  }

  commit({ first, end, launches }, prior, now, backfill = false) {
    this.storage.transactionSync(() => {
      for (const { candidate, raw } of launches) {
        const launch = { ...candidate, receivedAt: now, backfill };
        const cursor = this.event("token.launched", launch.block, now, launch);
        this.sql.exec("INSERT INTO alpha_launches VALUES (?, ?, ?, ?, ?, NULL)",
          cursor, launch.block, launch.launchedAt, JSON.stringify(raw), JSON.stringify(launch));
      }
      if (!backfill) {
        this.sql.exec("INSERT OR REPLACE INTO alpha_checkpoints VALUES (?, ?)", end.number, JSON.stringify(end));
        this.sql.exec("DELETE FROM alpha_checkpoints WHERE block < (SELECT MIN(block) FROM (SELECT block FROM alpha_checkpoints ORDER BY block DESC LIMIT 64))");
      }
      const cutoff = now - retention;
      this.sql.exec("DELETE FROM alpha_signal_episodes WHERE last_qualified_at < ?", cutoff);
      // Use the retention index even when SQLite favors walking cursors backward.
      const pruned = this.rows(`SELECT MAX(cursor) AS cursor FROM alpha_events
        INDEXED BY alpha_events_received_at WHERE received_at < ?`, cutoff)[0].cursor;
      const floor = Math.max(prior.floor, pruned ?? 0);
      if (floor > prior.floor) {
        this.sql.exec("DELETE FROM alpha_launches WHERE cursor <= ?", floor);
        this.sql.exec("DELETE FROM alpha_events WHERE cursor <= ?", floor);
        this.sql.exec(`DELETE FROM alpha_token_metadata WHERE NOT EXISTS (
          SELECT 1 FROM alpha_launches WHERE orphaned_cursor IS NULL
            AND json_extract(payload, '$.id') = token_id AND json_extract(payload, '$.evidenceId') = launch_evidence_id
        )`);
      }
      this.save({ fromBlock: backfill ? first.number : prior.fromBlock ?? first.number,
        fromAt: backfill ? first.at : prior.fromAt ?? first.at, head: backfill ? prior.head : end,
        lastSuccessAt: now, checkedAt: now, retryAt: now + schedule, reason: null, floor,
        primaryRetryAt: prior.primaryRetryAt ?? 0, backfillRetryAt: backfill ? 0 : prior.backfillRetryAt ?? 0 });
    });
  }

  bounds(status) {
    const head = this.rows("SELECT MAX(cursor) AS cursor FROM alpha_events")[0].cursor ?? status.floor;
    return { head, earliestCursor: status.floor };
  }

  activityStatus() {
    const row = this.rows("SELECT payload FROM alpha_status WHERE key = 'activity'")[0];
    return row ? JSON.parse(row.payload) : null;
  }

  saveActivityStatus(status) {
    this.sql.exec("INSERT OR REPLACE INTO alpha_status VALUES ('activity', ?)", JSON.stringify(status));
  }

  async collectMetadata() {
    const now = Date.now();
    const status = this.status();
    const prior = this.rows("SELECT payload FROM alpha_status WHERE key = 'metadata'")[0];
    if (!status.head || status.reason || (prior && JSON.parse(prior.payload).retryAt > now)) return;
    const launches = this.rows(`SELECT recent.payload FROM (
      SELECT payload FROM alpha_launches WHERE orphaned_cursor IS NULL
      ORDER BY block_time DESC, block DESC, cursor DESC LIMIT 64
    ) recent LEFT JOIN alpha_token_metadata metadata
      ON metadata.token_id = json_extract(recent.payload, '$.id') AND metadata.launch_evidence_id = json_extract(recent.payload, '$.evidenceId')
    WHERE metadata.observed_at IS NULL OR metadata.observed_at < ?
      OR (json_extract(recent.payload, '$.protocol') = ? AND json_type(metadata.payload, '$.profile') IS NULL)
    LIMIT 4`, now - metadataMaxAge, ponsV3.version)
      .map(row => JSON.parse(row.payload));
    let retryAt = now + metadataSchedule;
    try {
      const metadata = launches.length ? await collectTokenMetadata(launches, now) : [];
      this.storage.transactionSync(() => {
        for (const item of metadata) {
          this.sql.exec("INSERT OR REPLACE INTO alpha_token_metadata VALUES (?, ?, ?, ?, ?)",
            item.tokenId, item.launchEvidenceId, item.block, item.observedAt, JSON.stringify(item));
        }
      });
    } catch (error) {
      retryAt = now + 5 * 60_000;
      console.warn("Alpha token metadata incomplete", error.name);
    }
    this.sql.exec("INSERT OR REPLACE INTO alpha_status VALUES ('metadata', ?)", JSON.stringify({ retryAt }));
  }

  metadata(id, evidenceId = null) {
    const row = this.rows(`SELECT metadata.payload FROM alpha_token_metadata metadata
      WHERE metadata.token_id = ? AND (? IS NULL OR metadata.launch_evidence_id = ?)`, id, evidenceId, evidenceId)[0];
    return row ? JSON.parse(row.payload) : null;
  }

  identity(id, evidenceId) {
    const metadata = this.metadata(id, evidenceId);
    return metadata ? { name: metadata.name, symbol: metadata.symbol, observedAt: metadata.observedAt, sourceUrl: metadata.sourceUrl,
      ...(metadata.profile?.imageUrl && { imageUrl: metadata.profile.imageUrl }) } : null;
  }

  activityReplay(pending, latestComplete) {
    const range = pending ? {
      fromBlock: pending.fromBlock, head: pending.anchor, poolIds: pending.launches.map(launch => launch.pool.id),
      source: pending.source, frozen: true, windowComplete: pending.windowComplete,
    } : latestComplete;
    if (!range?.head || !range.poolIds.length) return undefined;
    const placeholders = range.poolIds.map(() => "?").join(", ");
    const logs = this.rows(`SELECT payload FROM alpha_activity_evidence
      WHERE json_extract(payload, '$.raw.log.topics[1]') IN (${placeholders}) AND block BETWEEN ? AND ?
      ORDER BY block, evidence_id`, ...range.poolIds, range.fromBlock, range.head.number).map(record => JSON.parse(record.payload));
    return { ...range, poolIds: new Set(range.poolIds), logs };
  }

  latestCompleteActivity() {
    const row = this.rows(`SELECT payload FROM alpha_activity_windows WHERE
      json_extract(payload, '$.complete') = 1 AND json_extract(payload, '$.status') = 'observed'
      ORDER BY through_block DESC, observed_at DESC LIMIT 1`)[0];
    if (!row) return undefined;
    const snapshot = JSON.parse(row.payload);
    const checkpoint = this.rows("SELECT payload FROM alpha_checkpoints WHERE block = ?", snapshot.throughBlock)[0];
    return { fromBlock: snapshot.fromBlock, throughBlock: snapshot.throughBlock, head: checkpoint ? JSON.parse(checkpoint.payload) : null,
      poolIds: [...new Set(snapshot.rows.map(row => row.poolId))], source: snapshot.rpcSource };
  }

  coveredActivityLaunches(through) {
    const launches = this.rows(`SELECT payload FROM alpha_launches WHERE orphaned_cursor IS NULL AND block <= ?
      ORDER BY block_time DESC, block DESC, cursor DESC LIMIT 32`, through).map(row => JSON.parse(row.payload));
    const eligible = launches.filter(launch => launch.protocol === ponsV3.version && launch.pool && launch.quoteAddress === nativeEth);
    const knownPools = new Set();
    return eligible.filter(launch => {
      if (knownPools.has(launch.pool.id)) return false;
      knownPools.add(launch.pool.id);
      return true;
    }).slice(0, 8);
  }

  async collectActivity() {
    const now = Date.now();
    const launchStatus = this.status();
    const prior = this.activityStatus();
    const cadence = prior?.reason === "rpc_rate_limited" ? 5 * 60_000 : prior?.pending ? schedule : activityScheduleMs;
    if (!launchStatus.head || launchStatus.reason || (prior && now - prior.checkedAt < cadence)) return;
    const latestComplete = this.latestCompleteActivity();
    const pending = prior?.pending && prior.pending.target.number <= launchStatus.head.number &&
      prior.pending.target.number >= (latestComplete?.throughBlock ?? 0) &&
      now - prior.pending.startedAt <= activityMaxLag ? prior.pending : null;
    const through = pending?.target ?? launchStatus.head;
    const covered = pending?.launches ?? this.coveredActivityLaunches(through.number);
    if (!covered.length) return;
    try {
      const scan = await collectPoolActivity(through, covered, now, {
        useFallback: Math.max(launchStatus.primaryRetryAt ?? 0, prior?.primaryRetryAt ?? 0) > now,
        replay: this.activityReplay(pending, latestComplete),
      });
      const payload = summarizePoolActivity(through, covered, scan);
      this.storage.transactionSync(() => {
        this.sql.exec("INSERT OR REPLACE INTO alpha_activity_windows VALUES (?, ?, ?)", now, payload.throughBlock, JSON.stringify(payload));
        for (const evidence of scan.newLogs) {
          const { block, log } = evidence.raw;
          const id = [robinhoodChainId, block.hash, log.transactionHash, quantity(log.logIndex)].join(":");
          this.sql.exec("INSERT OR IGNORE INTO alpha_activity_evidence VALUES (?, ?, ?, ?)",
            id, block.number, now, JSON.stringify(evidence));
        }
        this.sql.exec("DELETE FROM alpha_activity_evidence WHERE observed_at < ?", now - retention);
        this.sql.exec("DELETE FROM alpha_activity_windows WHERE observed_at < ?", now - retention);
        const next = scan.progress ? { target: through, anchor: scan.progress, fromBlock: scan.fromBlock, windowComplete: scan.windowComplete,
          source: scan.rpcSource, launches: covered, startedAt: pending?.startedAt ?? now } : null;
        this.saveActivityStatus({ checkedAt: now, reason: null, pending: next, primaryRetryAt: scan.retryPrimaryAt ?? prior?.primaryRetryAt ?? 0 });
      });
    } catch (error) {
      const reason = ["activity_log_budget", "activity_rpc_budget", "activity_checkpoint_changed", "rpc_rate_limited"].includes(error.message)
        ? error.message : "activity_scan_incomplete";
      console.warn("Alpha pool activity incomplete", reason);
      this.saveActivityStatus({ ...prior, checkedAt: now, reason, pending: reason === "activity_checkpoint_changed" ? null : pending,
        primaryRetryAt: error.retryPrimaryAt ?? prior?.primaryRetryAt ?? 0 });
    }
  }

  activity() {
    const launchStatus = this.status();
    const activityStatus = this.activityStatus();
    const row = this.rows("SELECT payload FROM alpha_activity_windows ORDER BY observed_at DESC LIMIT 1")[0];
    if (!row) return emptyPoolActivity(activityStatus?.reason ?? launchStatus.reason ?? "pending_collection");
    const snapshot = JSON.parse(row.payload);
    const now = Date.now();
    const targetAt = activityStatus?.pending?.target.at ?? snapshot.throughAt;
    const reason = launchStatus.reason ?? activityStatus?.reason ??
      (now - snapshot.observedAt > activityFreshMs ? "activity_overdue" :
        now - targetAt > activityMaxLag ? "finalized_head_delayed" : null);
    const rows = snapshot.rows.map(item => ({ ...item, identity: this.identity(item.token) }));
    if (!reason) return { ...snapshot, rows };
    return { ...snapshot, status: "stale", reason,
      rows: rows.map(item => ({ ...item, rank: null, unrankedReason: "stale_window" })) };
  }

  walletLeadersRecord() {
    const row = this.rows("SELECT payload FROM alpha_status WHERE key = 'wallet-leaders'")[0];
    return row ? JSON.parse(row.payload) : null;
  }

  async refreshWalletLeaders() {
    const previous = this.walletLeadersRecord();
    const now = Date.now();
    if (previous?.retryAt > now) return;
    const store = record => this.sql.exec(`INSERT INTO alpha_status (key, payload) VALUES ('wallet-leaders', ?)
      ON CONFLICT(key) DO UPDATE SET payload = excluded.payload`, JSON.stringify(record));
    store({ ...previous, retryAt: nextWalletLeadersPoll(now) });
    const next = await pollWalletLeaders(previous, now);
    store(next);
    if (next.reason && (next.reason !== previous?.reason || next.httpStatus !== previous?.httpStatus)) {
      console.warn("Alpha wallet leaderboard refresh delayed", {
        source: "PumpData", reason: next.reason, httpStatus: next.httpStatus, retryAt: next.retryAt,
      });
    }
  }

  wallets({ id, poolId } = {}) {
    const current = this.activity();
    const row = this.rows(`SELECT windows.payload FROM alpha_activity_windows windows
      WHERE json_extract(windows.payload, '$.status') = 'observed' AND json_extract(windows.payload, '$.complete') = 1
        AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(windows.payload, '$.rows') pool
          WHERE json_extract(pool.value, '$.token') = ? AND (? IS NULL OR json_extract(pool.value, '$.poolId') = ?)))
      ORDER BY windows.observed_at DESC LIMIT 1`, id ?? null, id ?? null, poolId ?? null, poolId ?? null)[0];
    if (!row) return emptyAlphaWallets({ id, poolId }, current.reason ?? "no_complete_wallet_window");
    const snapshot = JSON.parse(row.payload);
    const pool = id ? snapshot.rows.find(row => row.token === id && (!poolId || row.poolId === poolId)) : null;
    const pools = new Map((pool ? [pool] : snapshot.rows).map(row => [row.poolId, row]));
    if (!pools.size) return emptyAlphaWallets({ id, poolId }, "no_complete_wallet_window");
    const { fromAt, throughAt, observedAt, fromBlock, throughBlock, rpcSource, complete } = snapshot;
    const coverage = { fromAt, throughAt, observedAt, fromBlock, throughBlock, rpcSource, complete };
    const ids = [...pools.keys()];
    const placeholders = ids.map(() => "?").join(", ");
    const evidence = this.rows(`SELECT payload FROM alpha_activity_evidence WHERE block BETWEEN ? AND ?
      AND json_extract(payload, '$.raw.log.topics[1]') IN (${placeholders})`, fromBlock, throughBlock, ...ids)
      .map(record => JSON.parse(record.payload));
    const staleReason = current.status === "observed" && current.complete && current.throughBlock === throughBlock
      ? null : current.reason ?? "last_complete_wallet_window";
    return summarizeWalletActivity({ id, poolId: pool?.poolId }, coverage, evidence, pools, staleReason);
  }

  recentSignalPublications(now) {
    return this.rows(`SELECT cursor, received_at, payload FROM alpha_events publication
      WHERE kind = 'signal.published' AND received_at >= ? AND NOT EXISTS (
        SELECT 1 FROM alpha_events correction WHERE correction.kind = 'signal.publication_corrected'
          AND correction.cursor > publication.cursor
          AND json_extract(correction.payload, '$.originalCursor') = publication.cursor)
      ORDER BY cursor DESC LIMIT 3`, now - alphaCandidateLookbackMs).map(row => {
      const { candidate } = JSON.parse(row.payload);
      const { id, poolId, identity, netWei, signal } = candidate;
      return { cursor: row.cursor, publishedAt: row.received_at, id, poolId, identity, netWei, signal };
    });
  }

  candidates({ limit = defaultAlphaCandidateLimit } = {}, current = this.activity(), includeRecent = true) {
    const now = Date.now();
    const retained = current.status === "observed" && current.complete ? this.rows(
      "SELECT payload FROM alpha_activity_windows WHERE observed_at >= ? ORDER BY observed_at DESC LIMIT 64",
      now - alphaCandidateHistoryMs,
    ).map(row => JSON.parse(row.payload)) : [];
    const board = alphaCandidates(current, retained, item => {
      const match = this.rows(`SELECT payload FROM alpha_launches WHERE orphaned_cursor IS NULL
        AND json_extract(payload, '$.id') = ? AND json_extract(payload, '$.pool.id') = ? ORDER BY cursor DESC LIMIT 1`, item.token, item.poolId)[0];
      return match ? this.identity(item.token, JSON.parse(match.payload).evidenceId) : null;
    }, now, limit);
    return includeRecent ? { ...board, recentPublications: this.recentSignalPublications(now) } : board;
  }

  recordSignalPublications() {
    const current = this.activity();
    const board = this.candidates({ limit: maxAlphaCandidateLimit }, current, false);
    if (board.status !== "observed" || !board.currentWindow?.complete) return board;
    const now = Date.now();
    const initialized = this.rows("SELECT key FROM alpha_status WHERE key = 'signal-publications'").length > 0;
    const open = this.rows("SELECT * FROM alpha_signal_episodes WHERE closed_block IS NULL");
    const key = (token, pool, signal) => [token, pool, signal].join("/");
    const active = new Map(open.map(row => [key(row.token_id, row.pool_id, row.signal), row]));
    const qualifying = new Set(board.candidates.map(row => key(row.id, row.poolId, row.signal)));
    const evaluated = new Map(current.rows.map(row => [row.poolId, row]));
    const reviewedThrough = board.currentWindow.throughBlock;
    const currentSignals = new Map(board.candidates.filter(candidate => candidate.window.throughBlock === reviewedThrough)
      .map(candidate => [candidate.poolId, candidate.signal]));
    const unambiguous = new Set([null, "fewer_than_two_buys", "no_positive_flow"]);

    this.storage.transactionSync(() => {
      // Seed the first complete board without attributing an earlier publication time.
      if (!initialized) this.sql.exec("INSERT INTO alpha_status VALUES ('signal-publications', ?)", JSON.stringify(now));
      for (const [episodeKey, episode] of active) {
        const evidence = evaluated.get(episode.pool_id);
        if (qualifying.has(episodeKey) || reviewedThrough <= episode.opened_block ||
            evidence?.token !== episode.token_id || !unambiguous.has(evidence.unrankedReason)) continue;
        const differentSignal = currentSignals.has(episode.pool_id);
        const belowThreshold = evidence.buys < board.criteria.minCountedBuys ||
          BigInt(evidence.netWei) < BigInt(board.criteria.minNetWei);
        if (differentSignal || belowThreshold) {
          this.sql.exec("UPDATE alpha_signal_episodes SET closed_block = ? WHERE episode = ?", reviewedThrough, episode.episode);
        }
      }
      for (const candidate of board.candidates) {
        const episode = active.get(key(candidate.id, candidate.poolId, candidate.signal));
        if (episode) {
          if (candidate.window.throughAt > episode.last_qualified_at) {
            this.sql.exec("UPDATE alpha_signal_episodes SET last_qualified_at = ? WHERE episode = ?", candidate.window.throughAt, episode.episode);
          }
          continue;
        }
        const ended = this.rows(`SELECT 1 FROM alpha_signal_episodes WHERE token_id = ? AND pool_id = ?
          AND signal = ? AND closed_block >= ? LIMIT 1`, candidate.id, candidate.poolId, candidate.signal, candidate.window.throughBlock)[0];
        if (ended) continue;
        const cursor = initialized ? this.event("signal.published", candidate.window.throughBlock, now, {
          schemaVersion: 1, method: board.method, firstRecordedAt: now, quoteUnit: board.quoteUnit, candidate,
          quoteMark: this.publicationQuoteMark(candidate),
        }) : null;
        if (cursor !== null) this.queuePaperSample(cursor, candidate, now);
        this.sql.exec(`INSERT INTO alpha_signal_episodes(token_id, pool_id, signal, opened_block, last_qualified_at, event_cursor)
          VALUES (?, ?, ?, ?, ?, ?)`, candidate.id, candidate.poolId, candidate.signal, candidate.window.throughBlock, candidate.window.throughAt, cursor);
      }
    });
    return board;
  }

  queuePaperSample(cursor, candidate, publishedAt) {
    const { count, latest } = this.rows("SELECT COUNT(*) AS count, MAX(published_at) AS latest FROM alpha_paper_quotes WHERE published_at > ?",
      publishedAt - paperSampleInterval)[0];
    if (count >= paperSampleLimit || (latest !== null && publishedAt - latest < paperSampleSpacing)) return;
    const row = this.rows(`SELECT raw, payload FROM alpha_launches WHERE orphaned_cursor IS NULL AND
      json_extract(payload, '$.id') = ? AND json_extract(payload, '$.pool.id') = ? ORDER BY cursor DESC LIMIT 1`,
    candidate.id, candidate.poolId)[0];
    const key = row && ponsNativePoolKey(JSON.parse(row.payload), JSON.parse(row.raw).relatedLogs);
    if (!key) return;
    const startAt = publishedAt + paperQuoteDelayMs;
    const observations = paperQuoteHorizons.map(minutes => ({ minutes, dueAt: startAt + minutes * 60_000, state: "pending" }));
    this.sql.exec("INSERT OR IGNORE INTO alpha_paper_quotes VALUES (?, ?, ?, ?, NULL, ?)",
      cursor, candidate.id, publishedAt, startAt, JSON.stringify({ poolId: candidate.poolId, key, observations }));
  }

  collectPaperSamples() {
    this.pendingPaperSamples ??= this.capturePaperSamples().finally(() => { this.pendingPaperSamples = null; });
    return this.pendingPaperSamples;
  }

  async capturePaperObservation({ key, poolId }, zeroForOne, amount, dueAt, useBackup) {
    const backup = { poolId, rpc: fallbackScanRpc, source: "Pinax Robinhood Chain RPC" };
    if (useBackup) return observePonsPaperQuote(key, zeroForOne, amount, dueAt, backup);
    try {
      return await observePonsPaperQuote(key, zeroForOne, amount, dueAt, { poolId });
    } catch (error) {
      if (!paperQuoteTransportErrors.has(error.message) && error.name !== "TimeoutError" && !(error instanceof TypeError)) throw error;
      return observePonsPaperQuote(key, zeroForOne, amount, dueAt, backup);
    }
  }

  async capturePaperSamples() {
    const now = Date.now();
    const { head, primaryRetryAt = 0 } = this.status();
    const useBackup = primaryRetryAt > now;
    const rows = this.rows(`SELECT cursor, payload FROM alpha_paper_quotes WHERE corrected_at IS NULL
      AND next_at <= ? ORDER BY next_at, cursor LIMIT 4`, now);
    for (const row of rows) {
      const job = JSON.parse(row.payload);
      const step = job.observations.find(item => item.state === "pending" && item.dueAt <= now);
      const entry = job.observations[0];
      try {
        if (step) {
          const amount = step.minutes === 0 ? paperQuoteInputWei : entry.amountOut;
          if (!amount || (step.minutes !== 0 && !["provisional", "finalized"].includes(entry.state))) Object.assign(step, { state: "unavailable", reason: "entry_quote_unavailable" });
          else if (now >= step.dueAt + paperQuoteGraceMs) Object.assign(step, { state: "missed", reason: "capture_window_elapsed" });
          else {
            const observation = await this.capturePaperObservation(job, step.minutes === 0, amount, step.dueAt, useBackup);
            if (observation) Object.assign(step, observation);
            else step.lastAttemptReason = "quote_head_behind";
          }
        }
        const provisionalIndex = job.observations.findIndex(item => needsPaperFinality(item) && head && item.block <= head.number);
        if (provisionalIndex >= 0) {
          job.observations[provisionalIndex] = await confirmPonsPaperQuote(job.observations[provisionalIndex], head,
            useBackup ? fallbackScanRpc : alphaRpc);
        }
        if (["unavailable", "missed", "orphaned"].includes(job.observations[0].state)) {
          for (const pending of job.observations.filter(item => item.state === "pending")) {
            Object.assign(pending, { state: "unavailable", reason: "entry_quote_unavailable" });
          }
        }
      } catch (error) {
        const reason = paperQuoteTransportErrors.has(error.message) ? error.message : "quote_service_unavailable";
        if (step?.state === "pending") step.lastAttemptReason = reason;
        console.warn("Alpha paper capture deferred", reason);
      }
      const active = job.observations.filter(item => item.state === "pending" || needsPaperFinality(item));
      const nextAt = active.length ? Math.min(...active.map(item =>
        item.state === "pending" ? Math.max(now + paperRetryInterval, item.dueAt) : now + paperRetryInterval)) : null;
      this.sql.exec("UPDATE alpha_paper_quotes SET payload = ?, next_at = ? WHERE cursor = ? AND corrected_at IS NULL",
        JSON.stringify(job), nextAt, row.cursor);
    }
    this.sql.exec("DELETE FROM alpha_paper_quotes WHERE published_at < ?", now - paperSampleRetention);
  }

  paperOutcome(id, poolId) {
    const row = this.rows(`SELECT cursor, published_at, corrected_at, payload FROM alpha_paper_quotes WHERE token_id = ?
      AND json_extract(payload, '$.poolId') = ? ORDER BY cursor DESC LIMIT 1`, id, poolId)[0];
    return row ? this.paperQuoteOutcome(row.cursor, row.published_at, row.corrected_at, poolId, row.payload) : null;
  }

  paperQuoteOutcome(cursor, publishedAt, correctedAt, poolId, payload) {
    const { observations } = JSON.parse(payload);
    return { cursor, publishedAt, correctedAt, poolId, inWei: paperQuoteInputWei, quoter: ponsQuoter, observations };
  }

  paperHistory({ before = Number.MAX_SAFE_INTEGER, limit = 20 }) {
    const records = this.rows(`WITH page AS (
        SELECT cursor, received_at, payload FROM alpha_events
        WHERE kind = 'signal.published' AND cursor < ? ORDER BY cursor DESC LIMIT ?
      )
      SELECT page.*, jobs.payload AS job, COALESCE(jobs.corrected_at, (
        SELECT received_at FROM alpha_events INDEXED BY alpha_publication_correction_cursor
        WHERE kind = 'signal.publication_corrected' AND CAST(json_extract(payload, '$.originalCursor') AS INTEGER) = page.cursor
        ORDER BY cursor DESC LIMIT 1
      )) AS corrected_at
      FROM page LEFT JOIN alpha_paper_quotes jobs ON jobs.cursor = page.cursor ORDER BY page.cursor DESC`, before, limit + 1);
    const cutoff = Date.now() - paperSampleRetention;
    const rows = records.slice(0, limit).map(row => {
      const { cursor, received_at: publishedAt, corrected_at: correctedAt, job } = row;
      const { candidate: { id, poolId, identity, signal, window } } = JSON.parse(row.payload);
      const outcome = job ? this.paperQuoteOutcome(cursor, publishedAt, correctedAt, poolId, job) : null;
      const sampleState = correctedAt !== null ? "corrected" : outcome ? "sampled" :
        publishedAt < cutoff ? "outside_sample_retention" : "not_sampled";
      return { cursor, publishedAt, correctedAt, id, poolId, identity, signal, windowThroughAt: window.throughAt,
        sampleState, outcome, exits: paperExitResults(outcome) };
    });
    return { state: "available", quoteUnit: "ETH", basis: "same_pool_quote_before_transaction_costs",
      nextBefore: records.length > limit ? rows.at(-1).cursor : null, rows };
  }

  publicationQuoteMark(candidate) {
    const swap = candidate.swaps.find(item => item.block <= candidate.window.throughBlock && item.at <= candidate.window.throughAt &&
      BigInt(item.tokenDeltaRaw) !== 0n && BigInt(item.quoteWei) > 0n);
    if (!swap) return null;
    const launch = this.rows(`SELECT payload FROM alpha_launches WHERE orphaned_cursor IS NULL AND
      json_extract(payload, '$.id') = ? AND json_extract(payload, '$.pool.id') = ? ORDER BY cursor DESC LIMIT 1`,
    candidate.id, candidate.poolId)[0];
    const metadata = launch && this.metadata(candidate.id, JSON.parse(launch.payload).evidenceId);
    const { evidenceId, at, block, quoteWei, tokenDeltaRaw, sourceUrl } = swap;
    return { basis: "observed_pool_swap", evidenceId, at, block, quoteWei, tokenDeltaRaw,
      tokenDecimals: metadata?.decimals ?? null, sourceUrl };
  }

  reconcileSignalPublications(throughBlock, now) {
    const orphaned = this.rows(`SELECT events.cursor, events.block, events.payload FROM alpha_signal_episodes episodes
      JOIN alpha_events events ON events.cursor = episodes.event_cursor WHERE episodes.opened_block > ? ORDER BY events.cursor`, throughBlock);
    for (const row of orphaned) {
      const { candidate } = JSON.parse(row.payload);
      this.event("signal.publication_corrected", row.block, now, {
        id: candidate.id, poolId: candidate.poolId, originalCursor: row.cursor, reason: "block_reorganized",
      });
      this.sql.exec("UPDATE alpha_paper_quotes SET corrected_at = ?, next_at = NULL WHERE cursor = ?", now, row.cursor);
    }
    this.sql.exec("DELETE FROM alpha_signal_episodes WHERE opened_block > ?", throughBlock);
    this.sql.exec("UPDATE alpha_signal_episodes SET closed_block = NULL WHERE closed_block > ?", throughBlock);
  }

  launchCoverage(status) {
    return { protocols: [ponsV3.version], fromBlock: status.fromBlock, throughBlock: status.head?.number ?? null,
      fromAt: status.fromAt === null ? null : Math.max(status.fromAt, Date.now() - retention), throughAt: status.head?.at ?? null,
      lastSuccessAt: status.lastSuccessAt, finalized: true };
  }

  launches({ limit = 25, since = 0, until = Number.MAX_SAFE_INTEGER, page, includeMarketSnapshots } = {}) {
    const status = this.status();
    const { head, earliestCursor } = this.bounds(status);
    let snapshot = head;
    let before = Number.MAX_SAFE_INTEGER;
    let beforeTime = Number.MAX_SAFE_INTEGER;
    let beforeBlock = Number.MAX_SAFE_INTEGER;
    const overdue = status.checkedAt !== null && Date.now() - status.checkedAt > 3 * schedule;
    const base = { chain: robinhoodChain, state: status.head ? "partial" : "unavailable", launches: [],
      reason: status.reason ?? (overdue ? "collection_overdue" : "limited_protocol_coverage"), revision: head, nextPage: null,
      coverage: this.launchCoverage(status) };
    if (page) {
      let decoded;
      try { decoded = JSON.parse(atob(page)); } catch { /* Invalid page token. */ }
      if (!Array.isArray(decoded) || decoded.length !== 7 || decoded[0] !== "alpha-v1" ||
          decoded[1] !== since || decoded[2] !== until || !decoded.slice(3).every(value => Number.isSafeInteger(value) && value >= 0)) {
        return { ...base, state: "unavailable", reason: "invalid_cursor" };
      }
      [, , , snapshot, before, beforeTime, beforeBlock] = decoded;
      if (snapshot > head || before > snapshot) return { ...base, state: "unavailable", reason: "invalid_cursor" };
      if (earliestCursor > 0 && (snapshot <= earliestCursor || before <= earliestCursor)) {
        return { ...base, state: "unavailable", reason: "cursor_expired" };
      }
    }
    const rows = this.rows(`SELECT cursor, block, block_time, payload FROM alpha_launches
      WHERE cursor <= ? AND (block_time < ? OR (block_time = ? AND (block < ? OR (block = ? AND cursor < ?))))
        AND (orphaned_cursor IS NULL OR orphaned_cursor > ?) AND block_time BETWEEN ? AND ?
      ORDER BY block_time DESC, block DESC, cursor DESC LIMIT ?`,
    snapshot, beforeTime, beforeTime, beforeBlock, beforeBlock, before, snapshot, since, until, limit + 1);
    const marketRecord = includeMarketSnapshots ? this.launchPoolSnapshotRecord() : null;
    const marketCoverage = includeMarketSnapshots ? launchPoolSnapshotReading(marketRecord) : null;
    const launches = rows.slice(0, limit).map(row => {
      const launch = JSON.parse(row.payload);
      const snapshot = launch.pool && marketRecord?.snapshots[launch.pool.id];
      return { ...launch, identity: this.identity(launch.id, launch.evidenceId),
        ...(snapshot && { marketSnapshot: { ...snapshot, state: marketCoverage.state } }) };
    });
    const edge = rows[limit - 1];
    const nextPage = rows.length > limit ? btoa(JSON.stringify(["alpha-v1", since, until, snapshot, edge.cursor, edge.block_time, edge.block])) : null;
    return { ...base, revision: snapshot, nextPage, launches, ...(marketCoverage && { marketCoverage }) };
  }

  token({ id }) {
    const status = this.status();
    const row = this.rows(`SELECT cursor, raw, payload FROM alpha_launches
      WHERE orphaned_cursor IS NULL AND json_extract(payload, '$.id') = ? ORDER BY cursor DESC LIMIT 1`, id)[0];
    if (!row) return emptyAlphaToken(id, status.head ? "token_not_in_retained_catalog" : status.reason ?? "pending_collection");
    const now = Date.now();
    const launch = JSON.parse(row.payload);
    const metadata = this.metadata(launch.id, launch.evidenceId);
    const metadataIsStale = metadata != null && now - metadata.blockAt > metadataMaxAge;
    const records = launch.pool ? this.rows(`SELECT observed_at, payload FROM alpha_activity_evidence
      WHERE json_extract(payload, '$.raw.log.topics[1]') = ? AND block >= ?
      ORDER BY block DESC, evidence_id DESC LIMIT 100`, launch.pool.id, launch.block) : [];
    const swaps = records.flatMap(record => {
      const { action, raw } = JSON.parse(record.payload);
      return action ? [{ ...action, receivedAt: record.observed_at, logIndex: quantity(raw.log.logIndex) }] : [];
    }).sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
    const market = tokenMarket(launch, JSON.parse(row.raw), metadata, swaps, now);
    const activity = this.activity();
    const flow = activity.rows.find(item => item.token === id);
    const coverage = this.launchCoverage(status);
    const reason = status.reason ?? (now - status.checkedAt > 3 * schedule ? "collection_overdue" : "limited_protocol_coverage");
    const paperOutcome = launch.pool ? this.paperOutcome(id, launch.pool.id) : null;
    const paperRevision = paperOutcome ? [paperOutcome.cursor, paperOutcome.correctedAt,
      ...paperOutcome.observations.map(item => item.finality ? item.state + "-" + item.finality : item.state)].join("/") : null;
    return { ...emptyAlphaToken(id), state: "partial", reason, launch, coverage, market, evidenceCursor: row.cursor,
      ...(paperOutcome && { paperOutcome }),
      metadata: metadata ? { ...metadata, isStale: metadataIsStale } : null, context: launchContext(launch),
      swaps: swaps.slice(-12).reverse(),
      flow: flow ? { fromAt: activity.fromAt, throughAt: activity.throughAt, observedAt: activity.observedAt,
        status: activity.status, complete: activity.complete, reason: activity.reason, rank: flow.rank,
        unrankedReason: flow.unrankedReason, buys: flow.buys, sells: flow.sells, excluded: flow.excluded,
        buyWei: flow.buyWei, sellWei: flow.sellWei, netWei: flow.netWei } : null,
      revision: ["alpha-v1", row.cursor, coverage.throughBlock, coverage.fromBlock, reason, metadata?.observedAt,
        metadataIsStale, activity.observedAt, activity.status, activity.reason, market.priceState,
        ...(paperRevision ? [paperRevision] : [])].join(":") };
  }

  events({ after = 0, limit = 25, includeSignals = false, includeTraders = false }) {
    const status = this.status();
    const { head, earliestCursor } = this.bounds(status);
    const state = after < earliestCursor ? "cursor_expired" : after > head ? "cursor_ahead" : "ok";
    const kinds = ["token.launched", "signal.corrected"];
    if (includeSignals) kinds.push("signal.published", "signal.publication_corrected");
    if (includeTraders) kinds.push("trader.activity", "trader.activity_verified");
    const rows = state === "ok" ? kinds.flatMap(kind => this.rows(`SELECT * FROM alpha_events
      WHERE kind = ? AND cursor > ? ORDER BY cursor LIMIT ?`, kind, after, limit + 1))
      .sort((a, b) => a.cursor - b.cursor).slice(0, limit + 1) : [];
    const events = rows.slice(0, limit).map(row => ({ cursor: row.cursor, kind: row.kind, block: row.kind.startsWith("trader.") ? row.block || null : row.block,
      receivedAt: row.received_at, evidence: JSON.parse(row.payload) }));
    const hasMore = rows.length > limit;
    return { head, earliestCursor, state, events, hasMore,
      nextCursor: state !== "ok" ? after : hasMore ? events.at(-1).cursor : head };
  }

  async tape({ id }, cachedOnly = false) {
    const row = this.rows(`SELECT cursor, payload FROM alpha_launches
      WHERE orphaned_cursor IS NULL AND json_extract(payload, '$.id') = ? ORDER BY cursor DESC LIMIT 1`, id)[0];
    if (!row) return emptyAlphaTape(id, "token_not_in_retained_catalog");
    const launch = JSON.parse(row.payload);
    if (!launch.pool || launch.quoteAddress !== nativeEth) return emptyAlphaTape(id, "pool_not_covered");
    if (cachedOnly) {
      const response = this.recentSwaps.cached(launch);
      this.state.waitUntil?.(this.recentSwaps.read(launch));
      return response;
    }
    const response = await this.recentSwaps.read(launch);
    if (!this.rows("SELECT 1 FROM alpha_launches WHERE cursor = ? AND orphaned_cursor IS NULL", row.cursor)[0]) {
      return emptyAlphaTape(id, "chain_reorganization");
    }
    return response;
  }

  poolTape({ id }) {
    let retained = this.poolTapeReads.get(id);
    if (!retained) {
      const row = this.rows("SELECT checked_at, payload FROM alpha_pool_scan WHERE market_id = ?", id)[0];
      if (!row) return emptyPoolTape(id);
      const snapshot = JSON.parse(row.payload);
      const through = snapshot.throughPosition ?? -1;
      const swaps = this.rows(`SELECT payload FROM alpha_pool_swaps WHERE market_id = ? AND position <= ?
        ORDER BY observed_at DESC, position DESC, swap_id DESC LIMIT ?`, id, through, poolTapeDisplayLimit).map(entry => JSON.parse(entry.payload));
      const total = this.rows("SELECT COUNT(*) AS total FROM alpha_pool_swaps WHERE market_id = ? AND position <= ?", id, through)[0].total;
      retained = { snapshot, checkedAt: row.checked_at, swaps, total };
      this.poolTapeReads.set(id, retained);
    }
    const { snapshot, checkedAt, swaps, total } = retained;
    const now = Date.now();
    const overdue = snapshot.state === "observed" && (now - checkedAt > poolTapeOverdue ||
      now - snapshot.throughAt > marketMaxFinalityLagMs);
    return { id, state: overdue ? "stale" : snapshot.state, reason: overdue ? "tape_overdue" : snapshot.reason,
      source: snapshot.source ?? null, checkedAt, fromAt: snapshot.fromAt ?? null,
      throughAt: snapshot.throughAt ?? null, throughPosition: snapshot.throughPosition ?? null, swaps, total };
  }

  schedulePoolTape() {
    const now = Date.now();
    const lastChecks = new Map(this.rows("SELECT market_id, checked_at, payload FROM alpha_pool_scan")
      .map(row => [row.market_id, { checkedAt: row.checked_at, reason: JSON.parse(row.payload).reason }]));
    const eligible = curatedMarkets.flatMap(market => {
      if (this.pendingPoolTapes.has(market.id)) return [];
      const last = lastChecks.get(market.id);
      const checkedAt = last?.checkedAt ?? 0;
      const interval = last?.reason === "rpc_rate_limited" ? marketSchedule : poolTapeSchedule;
      return now - checkedAt >= interval ? [{ market, checkedAt }] : [];
    });
    const next = eligible.sort((a, b) => a.checkedAt - b.checkedAt)[0];
    return next ? this.queuePoolTape(next.market) : null;
  }

  queuePoolTape(market) {
    let pending = this.pendingPoolTapes.get(market.id);
    if (!pending) {
      pending = this.collectPoolTape(market).finally(() => this.pendingPoolTapes.delete(market.id));
      this.pendingPoolTapes.set(market.id, pending);
    }
    return pending;
  }

  async collectPoolTape(market) {
    const now = Date.now();
    const row = this.rows("SELECT checked_at, payload FROM alpha_pool_scan WHERE market_id = ?", market.id)[0];
    const previous = row ? JSON.parse(row.payload) : null;
    const interval = previous?.reason === "rpc_rate_limited" ? marketSchedule : poolTapeSchedule;
    if (row && now - row.checked_at < interval) return;
    const verified = this.markets({ id: market.id }).markets[0];
    if (!verified?.identity || verified.quoteDecimals === null || verified.pool !== market.pool ||
        verified.token !== market.token || verified.quoteToken !== market.quoteToken) {
      await this.queueMarket(market, activeMarketSchedule);
      this.sql.exec("INSERT OR REPLACE INTO alpha_pool_scan VALUES (?, ?, ?)", market.id, now,
        JSON.stringify({ ...previous, state: previous?.throughAt ? "stale" : "unavailable", reason: "waiting_for_pool_identity" }));
      this.poolTapeReads.delete(market.id);
      return;
    }
    let advance;
    try {
      advance = await advancePoolTape(market, previous, { base: verified.identity.decimals, quote: verified.quoteDecimals });
    } catch (error) {
      const reason = /^(tape_[a-z_]+|rpc_rate_limited|rpc_unavailable|rpc_head_behind|log_window_failed)$/.test(error.message) ?
        error.message : "pool_tape_unavailable";
      advance = { ...previous, state: previous?.throughAt ? "stale" : "unavailable", reason, swaps: [] };
    }
    this.storage.transactionSync(() => {
      if (advance.reset) {
        this.sql.exec("DELETE FROM alpha_pool_swaps WHERE market_id = ?", market.id);
        this.sql.exec("INSERT OR REPLACE INTO alpha_pool_scan VALUES (?, ?, ?)", market.id, now,
          JSON.stringify({ state: "unavailable", reason: "tape_reorganized", source: advance.source }));
        return;
      }
      const { swaps, ...coverage } = advance;
      const fromAt = coverage.fromAt;
      const throughAt = coverage.throughAt;
      if (throughAt !== undefined && fromAt !== undefined) {
        coverage.fromAt = Math.max(fromAt, throughAt - poolTapeAge);
      }
      for (const swap of swaps) {
        this.sql.exec("INSERT OR IGNORE INTO alpha_pool_swaps VALUES (?, ?, ?, ?, ?)",
          market.id, swap.id, swap.at, swap.position, JSON.stringify(swap));
      }
      if (coverage.fromAt != null) {
        this.sql.exec("DELETE FROM alpha_pool_swaps WHERE market_id = ? AND observed_at < ?", market.id, coverage.fromAt);
      }
      this.sql.exec("INSERT OR REPLACE INTO alpha_pool_scan VALUES (?, ?, ?)", market.id, now, JSON.stringify(coverage));
    });
    this.poolTapeReads.delete(market.id);
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/collect" && request.method === "POST") {
      await this.collect();
      return Response.json(this.status());
    }
    if (pathname === "/collect-markets" && request.method === "POST") {
      await this.collectMarkets();
      return Response.json({ ok: true });
    }
    if (pathname === "/collect-pool-snapshots" && request.method === "POST") {
      await this.collectPoolSnapshots();
      return Response.json({ ok: true });
    }
    if (pathname === "/asset-profile-anchors" && request.method === "POST") {
      const id = new URL(request.url).searchParams.get("id");
      return Response.json(curatedMarkets.filter(market => market.id === id).flatMap(market => {
        const row = this.rows("SELECT payload FROM alpha_curated_markets WHERE id = ?", market.id)[0];
        if (!row) return [];
        const { id, token, pool, chain, source, state, reason, identity, anchor, receivedAt } = JSON.parse(row.payload);
        const overdue = anchor && Date.now() - anchor.at > marketMaxFinalityLagMs;
        return [{ id, token, pool, chain, source, state: overdue ? "stale" : state,
          reason: overdue ? "market_snapshot_overdue" : reason, identity, anchor, receivedAt }];
      }));
    }
    if (pathname === "/markets") return Response.json(this.markets(await request.json()));
    if (pathname === "/market-live") {
      const { id } = await request.json();
      const market = curatedMarkets.find(entry => entry.id === id);
      if (!market) return new Response(null, { status: 404 });
      const retained = this.markets({ id });
      this.state.waitUntil(this.queueMarket(market, activeMarketSchedule));
      return Response.json(retained);
    }
    if (pathname === "/collect-paper-quotes" && request.method === "POST") {
      await this.collectPaperSamples();
      return Response.json({ ok: true });
    }
    if (pathname === "/collect-pool-tape" && request.method === "POST") {
      await this.schedulePoolTape();
      return Response.json({ ok: true });
    }
    if (pathname === "/pool-tape" || pathname === "/pool-tape-live") {
      const { id } = await request.json();
      const market = curatedMarkets.find(entry => entry.id === id);
      if (!market) return new Response(null, { status: 404 });
      const retained = this.poolTape({ id });
      if (pathname === "/pool-tape-live") this.state.waitUntil(this.queuePoolTape(market));
      return Response.json(retained);
    }
    if (pathname === "/launches") return Response.json(this.launches(await request.json()));
    if (pathname === "/events") return Response.json(this.events(await request.json()));
    if (pathname === "/paper-history") return Response.json(this.paperHistory(await request.json()));
    if (pathname === "/activity") return Response.json(this.activity());
    if (pathname === "/candidates") return Response.json(this.candidates(await request.json()));
    if (pathname === "/collect-traders" && request.method === "POST") {
      this.traderCollector ??= new AlphaTraderCollector(this.storage, this.traderEnvironment);
      await this.traderCollector.collect(new URL(request.url).searchParams.get("lane"));
      return Response.json({ ok: true });
    }
    if (pathname === "/collect-wallet-leaders" && request.method === "POST") {
      this.pendingWalletLeaders ??= this.refreshWalletLeaders().finally(() => { this.pendingWalletLeaders = null; });
      await this.pendingWalletLeaders;
      return Response.json({ ok: true });
    }
    if (pathname === "/wallet-leaders") return Response.json(walletLeadersReading(this.walletLeadersRecord()));
    if (pathname === "/wallets") return Response.json(this.wallets(await request.json()));
    if (pathname === "/token") return Response.json(this.token(await request.json()));
    if (pathname === "/tape") return Response.json(await this.tape(await request.json()));
    if (pathname === "/tape-cache") return Response.json(await this.tape(await request.json(), true));
    return new Response(null, { status: 404 });
  }
}
