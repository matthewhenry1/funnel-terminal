import { z } from "zod";
import { solanaAddressPattern } from "./asset-identity.js";

const epoch = z.number().int().nonnegative();
const text = z.string().min(1).max(600);
const url = z.url({ protocol: /^https$/ });
const id = z.string().min(1).max(100);
const cursor = z.number().int().nonnegative();
const limit = z.number().int().min(1).max(50);
export const sectionId = z.enum(["overview", "control", "tokenomics", "fundamentals", "ownership", "markets", "developments"]);
export const assetProfileInput = z.strictObject({ id, sections: z.array(sectionId).min(1).max(sectionId.options.length).optional(),
  asOf: epoch.refine(value => value <= Date.now()).optional() });
export const assetEvidenceInput = z.strictObject({ id, claimId: z.string().min(1).max(200).optional(),
  page: z.number().int().min(1).max(100).optional(), limit: limit.optional(), revision: z.string().regex(/^[a-f0-9]{64}$/).optional() });
export const assetEventsInput = z.strictObject({ id, after: cursor.optional(), limit: limit.optional() });

export const assetIdentity = z.strictObject({
  name: z.string().min(1).max(120), symbol: z.string().min(1).max(40), chain: text,
  address: text.nullable(), native: z.boolean(), instrumentId: text.nullable(),
  launchAt: epoch.nullable(), marketIds: z.array(text).max(10), officialLinks: z.array(url).max(10),
});
export const classification = z.enum(["monetary_network", "smart_contract_network", "protocol", "memecoin", "other", "unknown"]);
export const evidence = z.strictObject({
  id: text, sourceId: text, sourceUrl: url, publisher: text, locator: text,
  sourceKind: z.enum(["chain", "project_disclosure", "third_party_disclosure", "provider_metric", "audit", "research"]),
  documentRevision: text.nullable(), publishedAt: epoch.nullable(), observedAt: epoch.nullable(), retrievedAt: epoch,
  blockOrSlot: z.string().regex(/^\d+$/).nullable(), blockHash: text.nullable(), finality: z.literal("finalized").nullable(),
  extractionPolicy: text, contentHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
});
const decimal = z.string().regex(/^\d{1,78}$/);
export const rawAmount = z.strictObject({ raw: decimal, decimals: z.number().int().min(0).max(255) });
export const largestAccounts = z.array(rawAmount.extend({ address: z.string().regex(solanaAddressPattern) })).max(20);
const value = z.union([text, z.number(), z.boolean(), z.null(), rawAmount, largestAccounts]);
export const claim = z.strictObject({
  id: text, field: text, label: text, status: z.enum(["observed", "reported", "inferred", "conflicting", "unknown", "undisclosed", "not_applicable"]),
  value, unit: text.nullable(), scope: text.nullable(), periodStartAt: epoch.nullable(), periodEndAt: epoch.nullable(),
  evidenceIds: z.array(text).max(8), qualifiers: z.array(text).max(8), supersedes: text.nullable(),
}).superRefine((entry, ctx) => {
  const missing = ["unknown", "undisclosed", "not_applicable"].includes(entry.status);
  if ((missing && (entry.value !== null || !entry.qualifiers.length)) ||
      (!missing && (entry.value === null || !entry.evidenceIds.length)) ||
      (entry.status === "undisclosed" && !entry.evidenceIds.length)) {
    ctx.addIssue({ code: "custom", message: "Claim needs a supported value or an explicit coverage reason" });
  }
  if (entry.periodStartAt !== null && (entry.periodEndAt === null || entry.periodStartAt > entry.periodEndAt)) {
    ctx.addIssue({ code: "custom", message: "Invalid observation period" });
  }
});
const section = z.strictObject({ id: sectionId, claims: z.array(claim).max(50) });
const coverage = z.strictObject({ section: sectionId, state: z.enum(["available", "partial", "stale", "unavailable", "not_applicable"]),
  lastSuccessAt: epoch.nullable(), fromAt: epoch.nullable(), throughAt: epoch.nullable(), reason: text.nullable() });

export const profileContent = z.strictObject({
  assetId: id, identity: assetIdentity, classification, sections: z.array(section).max(7), evidence: z.array(evidence).max(80),
}).superRefine((profile, ctx) => {
  const evidenceIds = new Set(profile.evidence.map(item => item.id));
  const fields = new Set();
  const claims = profile.sections.flatMap(item => item.claims);
  if (evidenceIds.size !== profile.evidence.length || new Set(profile.sections.map(item => item.id)).size !== profile.sections.length) {
    ctx.addIssue({ code: "custom", message: "Duplicate evidence or sections" });
  }
  for (const entry of claims) {
    if (fields.has(entry.id) || entry.evidenceIds.some(key => !evidenceIds.has(key))) {
      ctx.addIssue({ code: "custom", message: "Duplicate claim ID or missing referenced evidence" });
    }
    fields.add(entry.id);
  }
});
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const base = z.strictObject({ schemaVersion: z.literal(1), assetId: id });
const failure = z.enum(["unsupported_asset", "pending_collection", "no_revision_at_as_of", "revision_unavailable", "storage_unavailable"]);
export const assetProfileOutput = base.extend({
  reason: failure.nullable(), profile: z.strictObject({
    identity: assetIdentity, classification, revision, acceptedAt: epoch, sections: z.array(section),
    coverage: z.array(coverage), evidence: z.array(evidence), nextCursor: cursor,
  }).nullable(),
});
export const assetEvidenceOutput = base.extend({
  reason: failure.nullable(), revision: revision.nullable(), evidence: z.array(evidence).max(50), nextPage: z.number().int().nullable(),
});
export const assetEventsOutput = base.extend({
  state: z.enum(["available", "cursor_expired", "invalid_cursor", "unsupported", "unavailable"]),
  head: cursor, nextCursor: cursor, hasMore: z.boolean(),
  events: z.array(z.strictObject({
    cursor, type: z.enum(["profile.published", "profile.claim_corrected", "profile.material_change"]),
    revision, previousRevision: revision.nullable(), acceptedAt: epoch, fields: z.array(text), reason: text,
  })).max(50),
});

export const assetResearchInput = z.strictObject({ id });
export const assetResearchState = z.strictObject({
  assetId: id,
  status: z.enum(["eligible", "queued", "running", "draft_ready", "published", "failed", "unavailable"]),
  reason: z.enum(["unsupported_asset", "generation_disabled", "storage_unavailable", "queue_full",
    "daily_limit", "provider_cooldown", "source_unavailable", "interrupted", "no_new_evidence"]).nullable(),
  canStart: z.boolean(), requestedAt: epoch.nullable(), updatedAt: epoch.nullable(),
  draft: z.strictObject({ generatedAt: epoch, baseRevision: revision.nullable(), profile: profileContent }).nullable(),
});
export const assetResearchOutput = assetResearchState.extend({ authorization: z.enum(["local", "token", "disabled"]) });

export const assetPublication = z.strictObject({
  revision, publishedAt: epoch, draft: assetResearchState.shape.draft.unwrap(),
});
export const publishedAssetResearch = z.record(z.string(), assetPublication);
