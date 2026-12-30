import { acceptAssetProfile, answerAssetRead, assetRoutes, initialAssetRevision } from "../research/asset-profiles.js";
import { collectEmergingAsset, collectHypeMetric, curatedAssetUpdate, hypeMetrics } from "../research/asset-profile-sources.js";
import { day, marketsByAsset, persistentAssetIds, seedAcceptedAt, seedProfile } from "../research/asset-profile-seeds.js";
import { assetIdForAddress } from "../research/asset-identity.js";
import { solanaMainnetId } from "../onchain/network-ids.js";

const halfHour = 30 * 60_000;
const retention = 90 * day;
const cleanupLimit = 24;
const trackedLifetime = day;
const failureCodes = new Set(["rate_limited", "rpc_rate_limited", "rpc_unavailable", "rpc_incomplete", "pending_collection",
  "market_identity_mismatch", "unverified_mint", "missing_or_conflicting_period", "invalid_response", "source_unavailable",
  "unverified_market_pool", "unverified_market_anchor", "market_snapshot_overdue", "rpc_head_behind", "source_denied"]);

export class AssetProfileLog {
  constructor(state, env) {
    this.storage = state.storage;
    this.sql = this.storage.sql;
    this.env = env;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS asset_profile_head (
      asset_id TEXT PRIMARY KEY, cursor INTEGER NOT NULL, expires_at INTEGER
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS asset_head_expiry ON asset_profile_head(expires_at) WHERE expires_at IS NOT NULL");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS asset_profile_revision (
      asset_id TEXT NOT NULL, cursor INTEGER NOT NULL, revision TEXT NOT NULL, accepted_at INTEGER NOT NULL,
      expires_at INTEGER, event TEXT NOT NULL, content TEXT NOT NULL, PRIMARY KEY(asset_id, cursor)
    )`);
    this.sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS asset_revision_hash ON asset_profile_revision(asset_id, revision)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS asset_revision_time ON asset_profile_revision(asset_id, accepted_at)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS asset_revision_expiry ON asset_profile_revision(expires_at) WHERE expires_at IS NOT NULL");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS asset_profile_job (
      job_id TEXT PRIMARY KEY, asset_id TEXT, next_due_at INTEGER NOT NULL, health TEXT
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS asset_job_asset ON asset_profile_job(asset_id) WHERE health IS NOT NULL");
  }

  one(query, ...params) {
    return this.sql.exec(query, ...params).toArray()[0];
  }

  revision(row) {
    return row ? { event: JSON.parse(row.event), content: JSON.parse(row.content) } : null;
  }

  async current(id) {
    const row = this.one(`SELECT revision.event, revision.content FROM asset_profile_head head JOIN asset_profile_revision revision
      ON revision.asset_id = head.asset_id AND revision.cursor = head.cursor WHERE head.asset_id = ?`, id);
    return this.revision(row) ?? await initialAssetRevision(id);
  }

  insert(id, record, expiresAt) {
    const { event, content } = record;
    this.sql.exec("INSERT INTO asset_profile_revision VALUES (?, ?, ?, ?, ?, ?, ?)", id, event.cursor, event.revision,
      event.acceptedAt, expiresAt, JSON.stringify(event), JSON.stringify(content));
  }

  async publish(id, update, now, emerging) {
    const previous = await this.current(id);
    const next = await acceptAssetProfile(previous, update, now);
    if (next === previous) return;
    this.storage.transactionSync(() => {
      const existing = this.one("SELECT cursor FROM asset_profile_head WHERE asset_id = ?", id);
      if (previous && !existing) this.insert(id, previous, now + retention);
      if (existing && !emerging) this.sql.exec("UPDATE asset_profile_revision SET expires_at = ? WHERE asset_id = ? AND cursor = ?",
        now + retention, id, existing.cursor);
      this.insert(id, next, emerging ? now + retention : null);
      this.sql.exec("INSERT OR REPLACE INTO asset_profile_head VALUES (?, ?, ?)", id, next.event.cursor, emerging ? now + retention : null);
    });
  }

  async read(kind, args) {
    const current = await this.current(args.id);
    if (!current) return answerAssetRead(kind, args);
    const { id, asOf, revision } = args;
    if (kind === "events") {
      const first = this.one("SELECT cursor FROM asset_profile_revision WHERE asset_id = ? ORDER BY cursor LIMIT 1", id);
      const events = first ? this.sql.exec(`SELECT event FROM asset_profile_revision
        WHERE asset_id = ? AND cursor > ? AND cursor <= ? ORDER BY cursor LIMIT ?`, id, args.after ?? 0, current.event.cursor, args.limit ?? 20)
        .toArray().map(row => JSON.parse(row.event)) : [current.event];
      return answerAssetRead(kind, args, { current, events, earliest: first?.cursor ?? current.event.cursor });
    }
    let record = current;
    if (asOf !== undefined && current.event.acceptedAt > asOf) {
      record = this.revision(this.one(`SELECT event, content FROM asset_profile_revision
        WHERE asset_id = ? AND accepted_at <= ? ORDER BY accepted_at DESC LIMIT 1`, id, asOf));
    } else if (revision && current.event.revision !== revision) {
      record = this.revision(this.one("SELECT event, content FROM asset_profile_revision WHERE asset_id = ? AND revision = ?", id, revision));
    }
    const health = kind === "profile" && asOf === undefined ? this.sql.exec(`SELECT health FROM asset_profile_job
      WHERE asset_id = ? AND health IS NOT NULL LIMIT 5`, id).toArray().map(row => JSON.parse(row.health)) : [];
    return answerAssetRead(kind, args, { record, current, health });
  }

  job(key) {
    return this.one("SELECT asset_id, next_due_at, health FROM asset_profile_job WHERE job_id = ?", key);
  }

  saveJob(key, id, due, health) {
    this.sql.exec("INSERT OR REPLACE INTO asset_profile_job VALUES (?, ?, ?, ?)", key, id, due, health ? JSON.stringify(health) : null);
  }

  async attempt(key, id, now, interval, sections, load, emerging = false) {
    const job = this.job(key);
    if (job?.asset_id === id && job.next_due_at > now) return;
    const previous = job?.asset_id === id && job?.health ? JSON.parse(job.health) : null;
    this.saveJob(key, id, now + halfHour, previous);
    let update;
    try {
      update = await load();
    } catch (error) {
      const reason = failureCodes.has(error.message) ? error.message : "source_unavailable";
      const failures = (previous?.failures ?? 0) + 1;
      const cooldown = reason === "source_denied" ? day : Math.min(day, halfHour * 2 ** Math.min(6, failures - 1));
      this.saveJob(key, id, Math.max(now + cooldown, error.retryAt ?? 0), { sections, reason, failures, lastSuccessAt: previous?.lastSuccessAt ?? null });
      return;
    }
    await this.publish(id, update, now, emerging);
    const missingOwners = emerging && update.sections.some(section => section.id === "ownership" &&
      section.claims.every(claim => claim.status === "unknown"));
    this.saveJob(key, id, now + interval, { sections, reason: missingOwners ? "ownership_unavailable" : null,
      ...(missingOwners && { failedSections: ["ownership"] }), failures: 0, lastSuccessAt: now });
  }

  async emerging(now) {
    let selection = this.job("recent-solana-selection");
    if (!selection || selection.next_due_at <= now) {
      const response = await this.env.MARKET_COLLECTOR?.getByName("alpha-discovery:recent")
        .fetch("https://market-collector/alpha-discovery?peek=1&id=recent").catch(() => null);
      const snapshot = response?.ok ? await response.json() : null;
      const row = snapshot?.state === "available" && now - snapshot.retrievedAt < 8 * 60_000 ?
        snapshot.tokens.find(token => token.firstPoolAt !== null && token.firstPoolAt <= now &&
          now - token.firstPoolAt < day && assetIdForAddress(solanaMainnetId, token.mint) &&
          !marketsByAsset.has(assetIdForAddress(solanaMainnetId, token.mint))) : null;
      if (!row) return;
      const id = assetIdForAddress(solanaMainnetId, row.mint);
      selection = { asset_id: id, next_due_at: now + trackedLifetime };
      this.saveJob("recent-solana-selection", id, selection.next_due_at, null);
    }
    const id = selection.asset_id;
    const mint = id.slice(solanaMainnetId.length + 1);
    await this.attempt("recent-solana-observation", id, now, halfHour, ["overview", "control", "tokenomics", "ownership"],
      () => collectEmergingAsset(mint, now), true);
  }

  async curated(now) {
    if (![...marketsByAsset].some(([id]) => (this.job(id)?.next_due_at ?? 0) <= now)) return;
    const response = await this.env.ALPHA_COLLECTOR?.getByName("robinhood:launches:v1")
      .fetch("https://alpha/asset-profile-anchors", { method: "POST" }).catch(() => null);
    const markets = response?.ok ? await response.json() : [];
    for (const [id, config] of marketsByAsset) {
      await this.attempt(id, id, now, 3_600_000, ["tokenomics", "markets"],
        () => curatedAssetUpdate(id, config, markets.find(record => record.id === config.id)));
    }
  }

  async reviewedSeeds(now) {
    // The dated, checked-in manifest is the publication gate for documentary evidence.
    const key = "reviewed-seed:" + seedAcceptedAt;
    if (this.job("reviewed-seed")?.asset_id === key) return;
    for (const id of persistentAssetIds) {
      const current = this.one("SELECT cursor FROM asset_profile_head WHERE asset_id = ?", id);
      if (current) {
        await this.publish(id, seedProfile(id), now, false);
      } else {
        const baseline = await initialAssetRevision(id);
        this.storage.transactionSync(() => {
          this.insert(id, baseline, null);
          this.sql.exec("INSERT INTO asset_profile_head VALUES (?, ?, NULL)", id, baseline.event.cursor);
        });
      }
    }
    this.saveJob("reviewed-seed", key, now, null);
  }

  async fundamentals(now) {
    // Serial publication for HYPE; each metric has independent retry state.
    for (const dataType of Object.keys(hypeMetrics)) {
      await this.attempt(dataType, "HYPE", now, day, ["fundamentals"], () => collectHypeMetric(dataType, now));
    }
  }

  prune(now) {
    this.storage.transactionSync(() => {
      this.sql.exec(`DELETE FROM asset_profile_head WHERE asset_id IN (
        SELECT asset_id FROM asset_profile_head WHERE expires_at <= ? ORDER BY expires_at LIMIT ?
      )`, now, cleanupLimit);
      this.sql.exec(`DELETE FROM asset_profile_revision WHERE (asset_id, cursor) IN (
        SELECT asset_id, cursor FROM asset_profile_revision WHERE expires_at <= ? ORDER BY expires_at LIMIT ?
      )`, now, cleanupLimit);
    });
  }

  async fetch(request) {
    const path = new URL(request.url).pathname.slice(1);
    if (request.method !== "POST") return new Response(null, { status: 405 });
    if (path === "collect") {
      this.pending ??= (async () => {
        const now = Date.now();
        this.prune(now);
        await this.reviewedSeeds(now);
        const results = await Promise.allSettled([this.curated(now), this.emerging(now), this.fundamentals(now)]);
        if (results.some(result => result.status === "rejected")) throw new Error("asset_profile_collection_failed");
      })().finally(() => { this.pending = null; });
      await this.pending;
      return new Response(null, { status: 204 });
    }
    if (!Object.hasOwn(assetRoutes, path)) return new Response(null, { status: 404 });
    const parsed = assetRoutes[path].input.safeParse(await request.json());
    if (!parsed.success) return new Response(null, { status: 400 });
    return Response.json(await this.read(path, parsed.data));
  }
}
