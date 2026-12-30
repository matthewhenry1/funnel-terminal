import { collectProfile } from "../research/collect-profile.js";
import { digest } from "../research/classifier.js";
import { profileIssuer } from "../research/coverage.js";
import { profileRevision } from "../research/profile-contract.js";
import { companyProfiles } from "../research/profiles.js";

const recoveryDelay = 16 * 60_000;
const nextJobSql = `SELECT instrument_id FROM profile_jobs WHERE status = 'queued' ORDER BY requested_at, instrument_id LIMIT 1`;
const emptyState = { status: "eligible", reason: null, canStart: true, requestedAt: null, updatedAt: null, draft: null };

export class ProfileGeneration {
  constructor(state, env, collect = collectProfile) {
    this.storage = state.storage;
    this.sql = state.storage.sql;
    this.env = env;
    this.collect = collect;
    this.running = false;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS profile_jobs (
      instrument_id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      reason TEXT,
      requested_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      model_started INTEGER NOT NULL DEFAULT 0,
      draft TEXT
    )`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS profile_jobs_queued ON profile_jobs(requested_at, instrument_id) WHERE status = 'queued'`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS profile_jobs_running ON profile_jobs(instrument_id) WHERE status = 'running'`);
  }

  read(instrumentId) {
    const [row] = this.sql.exec(
      "SELECT status, reason, requested_at, updated_at, model_started, draft FROM profile_jobs WHERE instrument_id = ?",
      instrumentId,
    ).toArray();
    if (!row) return emptyState;
    return { status: row.status, reason: row.reason, requestedAt: row.requested_at, updatedAt: row.updated_at,
      canStart: row.status === "failed" && row.model_started === 0, draft: row.draft ? JSON.parse(row.draft) : null };
  }

  async fetch(request) {
    const instrumentId = new URL(request.url).searchParams.get("instrumentId");
    if (!profileIssuer(instrumentId)) return new Response(null, { status: 404 });
    if (request.method === "GET") return Response.json(this.read(instrumentId));
    if (request.method !== "POST") return new Response(null, { status: 405 });
    if (companyProfiles.get({ instrumentId }).profile) {
      return Response.json({ ...emptyState, status: "published", canStart: false });
    }
    const current = this.read(instrumentId);
    if (!(current.canStart || current.status === "queued")) return Response.json(current);
    if (!this.running) await this.storage.setAlarm(Date.now() + 100);
    const now = Date.now();
    this.sql.exec(`INSERT INTO profile_jobs (instrument_id, status, requested_at, updated_at)
      VALUES (?, 'queued', ?, ?)
      ON CONFLICT(instrument_id) DO UPDATE SET
        status = 'queued', reason = NULL, requested_at = excluded.requested_at, updated_at = excluded.updated_at
      WHERE profile_jobs.status = 'failed' AND profile_jobs.model_started = 0`, instrumentId, now, now);
    return Response.json(this.read(instrumentId));
  }

  async alarm() {
    if (this.running) return;
    this.running = true;
    try {
      // A previous isolate may have stopped after sending a paid request.
      this.sql.exec(`UPDATE profile_jobs SET status = 'failed', reason = 'interrupted', updated_at = ? WHERE status = 'running'`, Date.now());
      const [next] = this.sql.exec(nextJobSql).toArray();
      if (!next) return;
      const id = next.instrument_id;
      if (companyProfiles.get({ instrumentId: id }).profile) {
        this.sql.exec("UPDATE profile_jobs SET status = 'published', updated_at = ? WHERE instrument_id = ?", Date.now(), id);
        return;
      }
      await this.storage.setAlarm(Date.now() + recoveryDelay);
      this.sql.exec("UPDATE profile_jobs SET status = 'running', updated_at = ? WHERE instrument_id = ?", Date.now(), id);
      try {
        const draft = await this.collect(profileIssuer(id), {
          userAgent: this.env.SEC_USER_AGENT,
          apiKey: this.env.OPENAI_API_KEY,
          model: this.env.EQUITY_PROFILE_MODEL || undefined,
          onModelRequest: () => {
            this.sql.exec("UPDATE profile_jobs SET model_started = 1 WHERE instrument_id = ? AND model_started = 0", id);
          },
        });
        draft.gaps.push("Machine-classified draft. Quotations were checked against filing excerpts. Claims await review.");
        const sealedAt = Date.now();
        const profile = profileRevision.parse({ ...draft, sealedAt, revision: await digest(draft) });
        const sources = new Set(profile.documents.map(source => source.accession));
        if (!profile.claims.length && !profile.financials.observations.length) throw new Error("No research coverage");
        if (profile.claims.some(claim => !sources.has(claim.accession))) throw new Error("Unattributed claim");
        this.sql.exec(`UPDATE profile_jobs SET status = 'draft_ready', updated_at = ?, draft = ? WHERE instrument_id = ?`,
          sealedAt, JSON.stringify(profile), id);
      } catch (error) {
        console.warn("Company profile generation failed", id, error instanceof Error ? error.message : "unknown failure");
        this.sql.exec(`UPDATE profile_jobs SET status = 'failed', reason = 'collection_failed', updated_at = ? WHERE instrument_id = ?`,
          Date.now(), id);
      }
    } finally {
      this.running = false;
      if (this.sql.exec(nextJobSql).toArray().length) await this.storage.setAlarm(Date.now() + 100);
      else await this.storage.deleteAlarm();
    }
  }
}
