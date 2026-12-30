import { acceptAssetProfile, answerAssetRead, assetRoutes, initialAssetRevision } from "../research/asset-profiles.js";
import { collectEmergingAsset, collectHypeMetric, curatedAssetUpdate, hypeMetrics } from "../research/asset-profile-sources.js";
import { day, marketsByAsset } from "../research/asset-profile-seeds.js";
import { assetResearchInput, assetResearchState, publishedAssetResearch } from "../research/asset-profile-contract.js";
import published from "../research/published-asset-research.json" with { type: "json" };
import { z } from "zod";
import { solanaMainnetId } from "../onchain/network-ids.js";

const halfHour = 30 * 60_000;
const retention = 90 * day;
const cleanupLimit = 24;
const queueLimit = 8;
const requestsPerDay = 10;
const recoveryDelay = 60_000;
const approved = publishedAssetResearch.parse(published);
const researchRequest = assetResearchInput.extend({ start: z.boolean(), includeDraft: z.boolean() });
const supportsResearch = id => id === "HYPE" || marketsByAsset.has(id) || id.startsWith(solanaMainnetId + ":");
const draftFailureCodes = new Set(["provider_cooldown", "no_new_evidence"]);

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
    this.sql.exec(`CREATE TABLE IF NOT EXISTS asset_profile_requests (
      asset_id TEXT PRIMARY KEY, status TEXT NOT NULL, requested_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      reason TEXT, draft TEXT
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS asset_request_queue ON asset_profile_requests(status, requested_at)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS asset_profile_budget (day INTEGER PRIMARY KEY, requests INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS asset_profile_approvals (asset_id TEXT PRIMARY KEY, revision TEXT NOT NULL)");
    this.reconciling = new Map();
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
    await this.reconcileApproval(args.id);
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

  async reconcileApproval(id) {
    const entry = Object.hasOwn(approved, id) ? approved[id] : null;
    if (!entry || this.one("SELECT revision FROM asset_profile_approvals WHERE asset_id = ?", id)?.revision === entry.revision) return;
    if (!this.reconciling.has(id)) {
      const run = this.publish(id, entry.draft.profile, entry.publishedAt, false).then(() => {
        this.sql.exec("INSERT OR REPLACE INTO asset_profile_approvals VALUES (?, ?)", id, entry.revision);
      }).finally(() => this.reconciling.delete(id));
      this.reconciling.set(id, run);
    }
    await this.reconciling.get(id);
  }

  requestStatus(id, includeDraft, now = Date.now()) {
    const state = { assetId: id, status: "eligible", reason: null, canStart: true, requestedAt: null, updatedAt: null, draft: null };
    if (Object.hasOwn(approved, id)) return { ...state, status: "published", canStart: false };
    if (!supportsResearch(id)) return { ...state, status: "unavailable", reason: "unsupported_asset", canStart: false };
    const row = this.one("SELECT status, requested_at, updated_at, reason, draft FROM asset_profile_requests WHERE asset_id = ?", id);
    if (!row) return state;
    return { ...state, status: row.status, reason: row.reason, requestedAt: row.requested_at, updatedAt: row.updated_at,
      canStart: row.status === "failed" && now - row.updated_at >= halfHour,
      draft: includeDraft && row.draft ? JSON.parse(row.draft) : null };
  }

  nextRequest() {
    return this.one("SELECT asset_id FROM asset_profile_requests WHERE status = 'queued' ORDER BY requested_at LIMIT 1");
  }

  async startResearch(id, includeDraft) {
    const now = Date.now();
    const state = this.storage.transactionSync(() => {
      const status = this.requestStatus(id, includeDraft, now);
      if (!status.canStart) return status;
      const queued = this.one(`SELECT COUNT(*) AS count FROM (
        SELECT asset_id FROM asset_profile_requests WHERE status IN ('queued', 'running') LIMIT ?
      )`, queueLimit).count;
      if (queued >= queueLimit) return { ...status, reason: "queue_full" };
      const period = Math.floor(now / day);
      const count = this.one("SELECT requests FROM asset_profile_budget WHERE day = ?", period)?.requests ?? 0;
      if (count >= requestsPerDay) return { ...status, reason: "daily_limit" };
      this.sql.exec(`INSERT INTO asset_profile_budget VALUES (?, 1)
        ON CONFLICT(day) DO UPDATE SET requests = requests + 1`, period);
      this.sql.exec("INSERT OR REPLACE INTO asset_profile_requests VALUES (?, 'queued', ?, ?, NULL, NULL)", id, now, now);
      return this.requestStatus(id, includeDraft, now);
    });
    if (state.status === "queued" && !this.running) await this.storage.setAlarm(now + 100);
    return state;
  }

  async researchSources(id, now) {
    const market = marketsByAsset.get(id);
    if (market) {
      const response = await this.env.ALPHA_COLLECTOR?.getByName("robinhood:launches:v1")
        .fetch("https://alpha/asset-profile-anchors?" + new URLSearchParams({ id: market.id }), { method: "POST" });
      const records = response?.ok ? await response.json() : [];
      return [curatedAssetUpdate(id, market, records.find(record => record.id === market.id))];
    }
    const provider = id === "HYPE" ? "research:defillama" : "research:solana";
    if ((this.job(provider)?.next_due_at ?? 0) > now) throw new Error("provider_cooldown");
    this.saveJob(provider, null, now + halfHour, null);
    try {
      if (id !== "HYPE") return [await collectEmergingAsset(id.slice(solanaMainnetId.length + 1), now)];
      const updates = [];
      const errors = [];
      for (const dataType of Object.keys(hypeMetrics)) {
        try {
          updates.push(await collectHypeMetric(dataType, now));
        } catch (error) {
          errors.push(error);
          if (["rate_limited", "source_denied"].includes(error.message)) break;
        }
      }
      if (!updates.length) throw errors[0] ?? new Error("source_unavailable");
      const retry = errors.find(error => ["rate_limited", "source_denied"].includes(error.message));
      if (retry) this.saveJob(provider, null, Math.max(now + (retry.message === "source_denied" ? day : halfHour), retry.retryAt ?? 0), null);
      return updates;
    } catch (error) {
      this.saveJob(provider, null, Math.max(now + (error.message === "source_denied" ? day : halfHour), error.retryAt ?? 0), null);
      throw error;
    }
  }

  async alarm() {
    if (this.running) return;
    this.running = true;
    try {
      const now = Date.now();
      this.sql.exec("UPDATE asset_profile_requests SET status = 'failed', reason = 'interrupted', updated_at = ? WHERE status = 'running'", now);
      const next = this.nextRequest();
      if (!next) return;
      const { asset_id: id } = next;
      await this.storage.setAlarm(now + recoveryDelay);
      this.sql.exec("UPDATE asset_profile_requests SET status = 'running', updated_at = ? WHERE asset_id = ?", now, id);
      try {
        const previous = await this.current(id);
        const updates = await this.researchSources(id, now);
        let candidate = previous;
        for (const update of updates) candidate = await acceptAssetProfile(candidate, update, now);
        if (!candidate || candidate === previous) throw new Error("no_new_evidence");
        const draft = { generatedAt: Date.now(), baseRevision: previous?.event.revision ?? null, profile: candidate.content };
        this.sql.exec("UPDATE asset_profile_requests SET status = 'draft_ready', updated_at = ?, draft = ? WHERE asset_id = ?",
          draft.generatedAt, JSON.stringify(draft), id);
        this.prune(Date.now());
      } catch (error) {
        const reason = draftFailureCodes.has(error.message) ? error.message : "source_unavailable";
        this.sql.exec("UPDATE asset_profile_requests SET status = 'failed', updated_at = ?, reason = ? WHERE asset_id = ?",
          Date.now(), reason, id);
      }
    } finally {
      this.running = false;
      if (this.nextRequest()) await this.storage.setAlarm(Date.now() + 100);
      else await this.storage.deleteAlarm();
    }
  }

  prune(now) {
    this.storage.transactionSync(() => {
      this.sql.exec(`DELETE FROM asset_profile_budget WHERE day IN (
        SELECT day FROM asset_profile_budget WHERE day < ? ORDER BY day LIMIT ?
      )`, Math.floor(now / day) - 90, cleanupLimit);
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
    if (path === "research") {
      const parsed = researchRequest.safeParse(await request.json());
      if (!parsed.success) return new Response(null, { status: 400 });
      const { id, start, includeDraft } = parsed.data;
      const state = start ? await this.startResearch(id, includeDraft) : this.requestStatus(id, includeDraft);
      return Response.json(assetResearchState.parse(state));
    }
    if (!Object.hasOwn(assetRoutes, path)) return new Response(null, { status: 404 });
    const parsed = assetRoutes[path].input.safeParse(await request.json());
    if (!parsed.success) return new Response(null, { status: 400 });
    return Response.json(await this.read(path, parsed.data));
  }
}
