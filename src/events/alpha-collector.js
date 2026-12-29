import { tendiesFallbackRpcUrl } from "../market/tendies.js";
import { alphaRpc, blockRequest, blockTag, decodeLaunch, parseBlock, ponsV3, quantity, robinhoodChain, robinhoodChainId } from "../onchain/robinhood-launches.js";
import { collectPoolActivity, emptyPoolActivity, nativeEth, summarizePoolActivity } from "../onchain/robinhood-activity.js";
import { collectTokenMetadata, emptyAlphaToken, launchContext, metadataMaxAge, tokenMarket } from "../onchain/robinhood-research.js";
import { collectCuratedMarket, curatedMarketDirectory, curatedMarkets, emptyCuratedMarket, marketMaxFinalityLagMs } from "../onchain/curated-markets.js";
import { alphaCandidateHistoryMs, alphaCandidates, defaultAlphaCandidateLimit } from "../onchain/alpha-candidates.js";
import { emptyAlphaTape, RobinhoodTape } from "../onchain/robinhood-tape.js";

const maxWindow = 2000;
const maxLogs = 80;
const retention = 30 * 86_400_000;
const backfillLookback = 7 * 86_400_000;
// The first observed v3 receipt bounds this pilot's historical scan until
// the factory's historical implementation boundaries have been verified.
const verifiedV3Block = 148_499_085;
const schedule = 55_000;
const activitySchedule = 2 * 60_000;
const activityMaxLag = 30 * 60_000;
const metadataSchedule = 2 * 60_000;
const marketSchedule = 5 * 60_000;
const activeMarketSchedule = 20_000;
const retainedMarketSwaps = 180;
const retainedMarketSwapAge = 6 * 60 * 60_000;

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
  constructor(state) {
    this.state = state;
    this.storage = state.storage;
    this.sql = this.storage.sql;
    this.recentSwaps = new RobinhoodTape();
    this.pendingMarkets = new Map();
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_checkpoints (block INTEGER PRIMARY KEY, payload TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_status (key TEXT PRIMARY KEY, payload TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_events (
      cursor INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, block INTEGER NOT NULL, received_at INTEGER NOT NULL, payload TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_launches (
      cursor INTEGER PRIMARY KEY, block INTEGER NOT NULL, block_time INTEGER NOT NULL,
      raw TEXT NOT NULL, payload TEXT NOT NULL, orphaned_cursor INTEGER
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS alpha_launch_order ON alpha_launches(block_time DESC, cursor DESC)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS alpha_launch_token ON alpha_launches(json_extract(payload, '$.id'), cursor DESC)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_activity_windows (
      observed_at INTEGER PRIMARY KEY, through_block INTEGER NOT NULL, payload TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_activity_evidence (
      evidence_id TEXT PRIMARY KEY, block INTEGER NOT NULL, observed_at INTEGER NOT NULL, payload TEXT NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS alpha_activity_pool ON alpha_activity_evidence(json_extract(payload, '$.raw.log.topics[1]'), block DESC)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_token_metadata (
      token_id TEXT PRIMARY KEY, launch_evidence_id TEXT NOT NULL, block INTEGER NOT NULL,
      observed_at INTEGER NOT NULL, payload TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alpha_curated_markets (
      id TEXT PRIMARY KEY, checked_at INTEGER NOT NULL, payload TEXT NOT NULL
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
    }).finally(() => { this.pending = null; });
    return this.pending;
  }

  collectMarkets() {
    return Promise.all(curatedMarkets.map(market => this.queueMarket(market, marketSchedule)));
  }

  queueMarket(market, interval) {
    let pending = this.pendingMarkets.get(market.id);
    if (!pending) {
      pending = this.collectMarket(market, interval).finally(() => this.pendingMarkets.delete(market.id));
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
    this.sql.exec("INSERT OR REPLACE INTO alpha_curated_markets VALUES (?, ?, ?)", market.id, now, JSON.stringify(next));
  }

  markets({ id } = {}) {
    return curatedMarketDirectory(id, ({ id: marketId }) => {
      const row = this.rows("SELECT payload FROM alpha_curated_markets WHERE id = ?", marketId)[0];
      const market = row ? { quoteAdjustmentRaw: null, ...JSON.parse(row.payload) } : null;
      return market?.state === "observed" && (Date.now() - market.anchor.at > marketMaxFinalityLagMs ||
        Date.now() - market.receivedAt > 3 * marketSchedule)
        ? { ...market, state: "stale", reason: "market_snapshot_overdue" } : market;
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
    try {
      try {
        await this.scanWithRpc(prior, now, alphaRpc);
      } catch (error) {
        if (!["rpc_rate_limited", "rpc_unavailable", "rpc_incomplete", "log_window_failed"].includes(error.message) &&
            error.name !== "TimeoutError" && !(error instanceof TypeError)) throw error;
        await this.scanWithRpc(prior, now, requests => alphaRpc(requests, fetch, tendiesFallbackRpcUrl), true);
      }
    } catch (error) {
      const allowed = ["wrong_chain", "rpc_head_behind", "log_window_failed", "rpc_rate_limited", "finalized_checkpoint_diverged",
        "invalid_block", "invalid_finalized_time", "invalid_checkpoint_block", "discontinuous_window",
        "bad_log_block", "unverified_receipt", "unverified_launch", "rpc_incomplete", "rpc_unavailable"];
      const reason = allowed.includes(error.message) ? error.message : "rpc_coverage_gap";
      console.warn("Alpha scan incomplete", reason, error.name);
      this.save({ ...prior, reason, checkedAt: now, fallbackAttempted: true, retryAt: now + (reason === "rpc_rate_limited" ? 300_000 : schedule) });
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
      if (prior.fromBlock > verifiedV3Block && prior.fromAt > now - backfillLookback) {
        const end = prior.fromBlock - 1;
        const window = await this.loadWindow(Math.max(verifiedV3Block, end - maxWindow + 1), end, undefined, rpc);
        const [boundary] = await rpc([blockRequest(prior.fromBlock)]);
        if (parseBlock(boundary).parentHash !== window.end.hash) throw new Error("discontinuous_window");
        this.commit(window, prior, Date.now(), true);
      } else {
        this.save({ ...prior, checkedAt: now, reason: null, retryAt: now + schedule });
      }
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
      const pruned = this.rows("SELECT MAX(cursor) AS cursor FROM alpha_events WHERE received_at < ?", cutoff)[0].cursor;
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
        lastSuccessAt: now, checkedAt: now, retryAt: now + schedule, reason: null, floor });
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

  async collectActivity() {
    const now = Date.now();
    const launchStatus = this.status();
    const prior = this.activityStatus();
    const cadence = prior?.reason === "rpc_rate_limited" ? 5 * 60_000 : activitySchedule;
    if (!launchStatus.head || launchStatus.reason || (prior && now - prior.checkedAt < cadence)) return;
    const launches = this.rows(`SELECT payload FROM alpha_launches WHERE orphaned_cursor IS NULL
      ORDER BY block_time DESC, block DESC, cursor DESC LIMIT 32`).map(row => JSON.parse(row.payload));
    const eligible = launches.filter(launch => launch.protocol === ponsV3.version && launch.pool &&
      launch.quoteAddress === nativeEth && launch.block <= launchStatus.head.number);
    const knownPools = new Set();
    const covered = eligible.filter(launch => {
      if (knownPools.has(launch.pool.id)) return false;
      knownPools.add(launch.pool.id);
      return true;
    }).slice(0, 8);
    if (!covered.length) return;
    const through = launchStatus.head;
    try {
      const scan = await collectPoolActivity(through, covered, now);
      const payload = summarizePoolActivity(through, covered, scan);
      this.storage.transactionSync(() => {
        this.sql.exec("INSERT OR REPLACE INTO alpha_activity_windows VALUES (?, ?, ?)", now, through.number, JSON.stringify(payload));
        for (const evidence of scan.logs) {
          const { block, log } = evidence.raw;
          const id = [robinhoodChainId, block.hash, log.transactionHash, quantity(log.logIndex)].join(":");
          this.sql.exec("INSERT OR IGNORE INTO alpha_activity_evidence VALUES (?, ?, ?, ?)",
            id, block.number, now, JSON.stringify(evidence));
        }
        this.sql.exec("DELETE FROM alpha_activity_evidence WHERE observed_at < ?", now - retention);
        this.sql.exec("DELETE FROM alpha_activity_windows WHERE observed_at < ?", now - retention);
        this.saveActivityStatus({ checkedAt: now, reason: null });
      });
    } catch (error) {
      const reason = ["activity_log_budget", "rpc_rate_limited"].includes(error.message) ? error.message : "activity_scan_incomplete";
      console.warn("Alpha pool activity incomplete", reason);
      this.saveActivityStatus({ checkedAt: now, reason });
    }
  }

  activity() {
    const launchStatus = this.status();
    const activityStatus = this.activityStatus();
    const row = this.rows("SELECT payload FROM alpha_activity_windows ORDER BY observed_at DESC LIMIT 1")[0];
    if (!row) return emptyPoolActivity(activityStatus?.reason ?? launchStatus.reason ?? "pending_collection");
    const snapshot = JSON.parse(row.payload);
    const now = Date.now();
    const reason = launchStatus.reason ?? activityStatus?.reason ??
      (now - snapshot.observedAt > 3 * activitySchedule ? "activity_overdue" :
        now - snapshot.throughAt > activityMaxLag ? "finalized_head_delayed" : null);
    const rows = snapshot.rows.map(item => ({ ...item, identity: this.identity(item.token) }));
    if (!reason) return { ...snapshot, rows };
    return { ...snapshot, status: "stale", reason,
      rows: rows.map(item => ({ ...item, rank: null, unrankedReason: "stale_window" })) };
  }

  candidates({ limit = defaultAlphaCandidateLimit } = {}) {
    const now = Date.now();
    const current = this.activity();
    const retained = current.status === "observed" && current.complete ? this.rows(
      "SELECT payload FROM alpha_activity_windows WHERE observed_at >= ? ORDER BY observed_at DESC LIMIT 64",
      now - alphaCandidateHistoryMs,
    ).map(row => JSON.parse(row.payload)) : [];
    return alphaCandidates(current, retained, item => {
      const match = this.rows(`SELECT payload FROM alpha_launches WHERE orphaned_cursor IS NULL
        AND json_extract(payload, '$.id') = ? AND json_extract(payload, '$.pool.id') = ? ORDER BY cursor DESC LIMIT 1`, item.token, item.poolId)[0];
      return match ? this.identity(item.token, JSON.parse(match.payload).evidenceId) : null;
    }, now, limit);
  }

  launchCoverage(status) {
    return { protocols: [ponsV3.version], fromBlock: status.fromBlock, throughBlock: status.head?.number ?? null,
      fromAt: status.fromAt === null ? null : Math.max(status.fromAt, Date.now() - retention), throughAt: status.head?.at ?? null,
      lastSuccessAt: status.lastSuccessAt, finalized: true };
  }

  launches({ limit = 25, since = 0, until = Number.MAX_SAFE_INTEGER, page } = {}) {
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
    const launches = rows.slice(0, limit).map(row => {
      const launch = JSON.parse(row.payload);
      return { ...launch, identity: this.identity(launch.id, launch.evidenceId) };
    });
    const edge = rows[limit - 1];
    const nextPage = rows.length > limit ? btoa(JSON.stringify(["alpha-v1", since, until, snapshot, edge.cursor, edge.block_time, edge.block])) : null;
    return { ...base, revision: snapshot, nextPage, launches };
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
    return { ...emptyAlphaToken(id), state: "partial", reason, launch, coverage, market, evidenceCursor: row.cursor,
      metadata: metadata ? { ...metadata, isStale: metadataIsStale } : null, context: launchContext(launch),
      swaps: swaps.slice(-12).reverse(),
      flow: flow ? { fromAt: activity.fromAt, throughAt: activity.throughAt, observedAt: activity.observedAt,
        status: activity.status, complete: activity.complete, reason: activity.reason, rank: flow.rank,
        unrankedReason: flow.unrankedReason, buys: flow.buys, sells: flow.sells, excluded: flow.excluded,
        buyWei: flow.buyWei, sellWei: flow.sellWei, netWei: flow.netWei } : null,
      revision: ["alpha-v1", row.cursor, coverage.throughBlock, coverage.fromBlock, reason, metadata?.observedAt,
        metadataIsStale, activity.observedAt, activity.status, activity.reason, market.priceState].join(":") };
  }

  events({ after = 0, limit = 25 }) {
    const status = this.status();
    const { head, earliestCursor } = this.bounds(status);
    const state = after < earliestCursor ? "cursor_expired" : after > head ? "cursor_ahead" : "ok";
    const rows = state === "ok" ? this.rows("SELECT * FROM alpha_events WHERE cursor > ? ORDER BY cursor LIMIT ?", after, limit + 1) : [];
    const events = rows.slice(0, limit).map(row => ({ cursor: row.cursor, kind: row.kind, block: row.block,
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
    if (pathname === "/markets") return Response.json(this.markets(await request.json()));
    if (pathname === "/market-live") {
      const { id } = await request.json();
      const market = curatedMarkets.find(entry => entry.id === id);
      if (!market) return new Response(null, { status: 404 });
      const retained = this.markets({ id });
      this.state.waitUntil(this.queueMarket(market, activeMarketSchedule));
      return Response.json(retained);
    }
    if (pathname === "/launches") return Response.json(this.launches(await request.json()));
    if (pathname === "/events") return Response.json(this.events(await request.json()));
    if (pathname === "/activity") return Response.json(this.activity());
    if (pathname === "/candidates") return Response.json(this.candidates(await request.json()));
    if (pathname === "/token") return Response.json(this.token(await request.json()));
    if (pathname === "/tape") return Response.json(await this.tape(await request.json()));
    if (pathname === "/tape-cache") return Response.json(await this.tape(await request.json(), true));
    return new Response(null, { status: 404 });
  }
}
