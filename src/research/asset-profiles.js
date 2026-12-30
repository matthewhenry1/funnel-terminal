import * as schemas from "./asset-profile-contract.js";
import { normalizeAssetId } from "./asset-identity.js";
import { day, seedAcceptedAt, seedProfile } from "./asset-profile-seeds.js";
import { solanaMainnetId } from "../onchain/network-ids.js";

const encoder = new TextEncoder();
export async function assetDigest(content) {
  const bytes = typeof content === "string" ? content : JSON.stringify(content);
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(bytes));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
const comparison = entry => JSON.stringify({
  field: entry.field, label: entry.label, status: entry.status, value: entry.value, unit: entry.unit, scope: entry.scope,
  periodStartAt: entry.periodStartAt, periodEndAt: entry.periodEndAt, qualifiers: entry.qualifiers,
});

const materialFields = new Set(["total_supply", "mint_authority", "freeze_authority", "verified_pool", "vesting",
  "holder_accrual", "fees", "contributors", "privileged_roles", "consensus", "bonding_completed"]);

export async function acceptAssetProfile(previous, update, now) {
  if (!previous && !update.assetId) throw new Error("missing_profile_identity");
  const prior = previous?.content;
  if (prior && update.assetId && update.assetId !== prior.assetId) throw new Error("asset_identity_mismatch");
  if (prior && update.identity && (update.identity.address !== prior.identity.address || update.identity.chain !== prior.identity.chain ||
      update.identity.native !== prior.identity.native)) throw new Error("asset_identity_mismatch");
  const base = prior ? { ...prior, ...(update.identity && { identity: update.identity, classification: update.classification }) } : update;
  const evidence = new Map(prior?.evidence.map(item => [item.id, item]));
  const incomingEvidence = new Map(update.evidence.map(item => [item.id, item]));
  const merged = new Map(prior?.sections.map(section => [section.id, new Map(section.claims.map(claim => [claim.field, claim]))]));
  const changed = [];
  let corrected = false;
  for (const section of update.sections) {
    const target = merged.get(section.id) ?? new Map();
    for (const claim of section.claims) {
      const old = target.get(claim.field);
      const incoming = claim.evidenceIds.map(id => incomingEvidence.get(id));
      if (incoming.some(item => !item)) throw new Error("missing_referenced_evidence");
      const existing = (old?.evidenceIds ?? []).map(id => evidence.get(id));
      const reorg = incoming.some(item => item.blockHash && existing.some(original => original?.blockHash &&
        original.sourceId === item.sourceId && original.blockOrSlot === item.blockOrSlot && original.blockHash !== item.blockHash));
      const provenanceChanged = incoming.some(item => item.contentHash && !existing.some(original =>
        original?.sourceId === item.sourceId && original.contentHash === item.contentHash));
      if (old && ((claim.status === "unknown" && old.value !== null) || (comparison(claim) === comparison(old) && !reorg && !provenanceChanged))) continue;
      if (old && ((old.periodEndAt !== null && claim.periodEndAt !== null && claim.periodEndAt < old.periodEndAt) ||
        incoming.some(item => item.blockOrSlot && existing.some(original => original?.blockOrSlot &&
          original.sourceId === item.sourceId && BigInt(item.blockOrSlot) < BigInt(original.blockOrSlot))))) continue;
      corrected ||= reorg || Boolean(old?.value !== null && old?.periodEndAt && old.periodEndAt === claim.periodEndAt);
      const ids = [];
      for (const item of incoming) {
        const { id, retrievedAt: _retrievedAt, ...anchor } = item;
        const evidenceId = id + ":" + (await assetDigest(anchor)).slice(0, 16);
        if (!evidence.has(evidenceId)) evidence.set(evidenceId, { ...item, id: evidenceId });
        ids.push(evidenceId);
      }
      const claimId = claim.field + ":" + (await assetDigest([base.assetId, comparison(claim), ids, old?.id ?? null])).slice(0, 24);
      target.set(claim.field, { ...claim, id: claimId, evidenceIds: ids, supersedes: old?.id ?? null });
      changed.push(claim.field);
    }
    merged.set(section.id, target);
  }
  const identityChanged = !prior || JSON.stringify(base.identity) !== JSON.stringify(prior.identity) || base.classification !== prior.classification;
  if (!changed.length && !identityChanged) return previous;
  if (identityChanged) changed.push("identity");
  const sections = [...merged].map(([id, claims]) => ({ id, claims: [...claims.values()] }));
  const needed = new Set(sections.flatMap(section => section.claims.flatMap(claim => claim.evidenceIds)));
  const content = schemas.profileContent.parse({ ...base, sections, evidence: [...evidence].filter(([id]) => needed.has(id)).map(([, item]) => item) });
  const revision = await assetDigest(content);
  const type = corrected ? "profile.claim_corrected" : previous && changed.some(field => materialFields.has(field)) ?
    "profile.material_change" : "profile.published";
  const reason = corrected ? "source_corrected_observation" : previous ? "accepted_evidence_changed" : "initial_publication";
  const acceptedAt = Math.max(now, (previous?.event.acceptedAt ?? -1) + 1);
  return { content, event: { cursor: (previous?.event.cursor ?? 0) + 1, type, revision,
    previousRevision: previous?.event.revision ?? null, acceptedAt, fields: changed, reason } };
}

const seeds = new Map();
export function initialAssetRevision(id) {
  if (!seeds.has(id)) {
    const profile = seedProfile(id);
    if (!profile) return null;
    seeds.set(id, acceptAssetProfile(null, profile, seedAcceptedAt));
  }
  return seeds.get(id);
}

function unavailableReason(id) {
  return normalizeAssetId(id)?.startsWith(solanaMainnetId + ":") ? "pending_collection" : "unsupported_asset";
}

export function sectionCoverage(sections, evidence, now, health) {
  const byId = new Map(evidence.map(item => [item.id, item]));
  return sections.map(({ id: section, claims }) => {
    const applicable = claims.filter(item => item.status !== "not_applicable");
    const references = applicable.flatMap(item => item.evidenceIds.map(id => byId.get(id)));
    const lastSuccessAt = references.length ? Math.max(...references.map(item => item.retrievedAt)) : null;
    const times = references.flatMap(item => item.observedAt ?? item.publishedAt ?? []);
    const hasGaps = applicable.some(item => ["unknown", "undisclosed", "conflicting"].includes(item.status));
    const checks = health.filter(status => status.sections.includes(section));
    const failure = checks.find(check => check.reason && (!check.failedSections || check.failedSections.includes(section)));
    const latestSuccessfulPoll = checks.reduce((latest, check) => Math.max(latest, check.lastSuccessAt ?? 0), 0);
    const stale = references.some(item => {
      const maximumAge = item.sourceKind === "provider_metric" ? 4 * day : item.sourceKind === "chain" ?
        (item.sourceId === "curated-chain" ? 2 * 3_600_000 : day) : Infinity;
      const lastObserved = item.observedAt ?? item.retrievedAt;
      return now - (item.sourceKind === "chain" && !failure ? Math.max(lastObserved, latestSuccessfulPoll) : lastObserved) > maximumAge;
    });
    const state = !applicable.length ? "not_applicable" : !references.length ? "unavailable" :
      failure || stale ? "stale" : hasGaps ? "partial" : "available";
    return { section, state, lastSuccessAt: checks.some(check => check.lastSuccessAt !== null) ?
      Math.max(lastSuccessAt ?? 0, ...checks.map(check => check.lastSuccessAt ?? 0)) : lastSuccessAt,
    fromAt: times.length ? Math.min(...times) : null, throughAt: times.length ? Math.max(...times) : null,
    reason: failure?.reason ?? (stale ? "observation_overdue" : hasGaps ? "coverage_gaps" : null) };
  });
}

export function answerAssetRead(kind, args, { record = null, current = record, events = [],
  earliest = 0, health = [], now = Date.now(), reason = null } = {}) {
  const { id: assetId } = args;
  const base = { schemaVersion: 1, assetId };
  const head = current?.event.cursor ?? 0;
  if (kind === "events") {
    const { after = 0, limit = 20 } = args;
    const state = reason ? "unavailable" : !head ? (unavailableReason(assetId) === "pending_collection" ? "unavailable" : "unsupported") :
      after > head ? "invalid_cursor" : after < earliest - 1 ? "cursor_expired" : "available";
    const page = state === "available" ? events.filter(event => event.cursor > after).slice(0, limit) : [];
    return schemas.assetEventsOutput.parse({ ...base, state, head, events: page, nextCursor: page.at(-1)?.cursor ?? after,
      hasMore: page.length > 0 && page.at(-1).cursor < head });
  }
  if (kind === "evidence") {
    const keys = args.claimId && new Set(record?.content.sections.flatMap(section => section.claims)
      .find(claim => claim.id === args.claimId)?.evidenceIds ?? []);
    const matches = record?.content.evidence.filter(item => !keys || keys.has(item.id)) ?? [];
    const { page = 1, limit = 20 } = args;
    return schemas.assetEvidenceOutput.parse({ ...base, reason: reason ?? (!record ?
      (current && args.revision ? "revision_unavailable" : unavailableReason(assetId)) : null),
    revision: record?.event.revision ?? null, evidence: matches.slice((page - 1) * limit, page * limit),
    nextPage: page * limit < matches.length ? page + 1 : null });
  }
  if (!record) return schemas.assetProfileOutput.parse({ ...base, profile: null, reason: reason ??
    (current && args.asOf !== undefined ? "no_revision_at_as_of" : unavailableReason(assetId)) });
  const { identity, classification, sections, evidence } = record.content;
  const selected = args.sections ? sections.filter(section => args.sections.includes(section.id)) : sections;
  const keys = new Set(selected.flatMap(section => section.claims.flatMap(claim => claim.evidenceIds)));
  const through = args.asOf ?? now;
  return schemas.assetProfileOutput.parse({ ...base, reason: null, profile: {
    identity, classification, revision: record.event.revision, acceptedAt: record.event.acceptedAt,
    sections: selected, evidence: evidence.filter(item => keys.has(item.id)), nextCursor: record.event.cursor,
    coverage: sectionCoverage(selected, evidence, through, args.asOf === undefined ? health : []),
  } });
}

export const assetRoutes = {
  profile: { path: "/api/research/asset-profile", input: schemas.assetProfileInput, output: schemas.assetProfileOutput },
  evidence: { path: "/api/research/asset-evidence", input: schemas.assetEvidenceInput, output: schemas.assetEvidenceOutput },
  events: { path: "/api/research/asset-events", input: schemas.assetEventsInput, output: schemas.assetEventsOutput },
};

export async function readAsset(kind, args, env) {
  args = { ...args, id: normalizeAssetId(args.id) ?? args.id };
  if (env.ASSET_PROFILE_LOG) {
    try {
      const response = await env.ASSET_PROFILE_LOG.getByName("digital-assets:v1").fetch("https://asset-profiles/" + kind, {
        method: "POST", body: JSON.stringify(args),
      });
      if (response.ok) return assetRoutes[kind].output.parse(await response.json());
    } catch {
      // A storage failure must remain visible rather than silently presenting the original seed as current.
    }
    return answerAssetRead(kind, args, { reason: "storage_unavailable" });
  }
  const current = await initialAssetRevision(args.id);
  const record = current && (args.asOf === undefined || current.event.acceptedAt <= args.asOf) &&
    (!args.revision || current.event.revision === args.revision) ? current : null;
  return answerAssetRead(kind, args, { record, current, events: current ? [current.event] : [], earliest: current ? 1 : 0 });
}

export async function serveAssetRead(request, kind, env) {
  const headers = { "Cache-Control": "no-store" };
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...headers, Allow: "GET" } });
  const params = new URL(request.url).searchParams;
  const fields = Object.fromEntries(params);
  for (const key of ["asOf", "page", "limit", "after"]) {
    if (/^\d+$/.test(fields[key] ?? "")) fields[key] = Number(fields[key]);
  }
  if (fields.sections !== undefined) fields.sections = fields.sections.split(",");
  const parsed = assetRoutes[kind].input.safeParse(fields);
  if (!parsed.success || params.size !== Object.keys(fields).length) {
    return Response.json({ error: "invalid_asset_profile_query" }, { status: 400, headers });
  }
  return Response.json(await readAsset(kind, parsed.data, env), { headers });
}
