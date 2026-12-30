import { z } from "zod";

const time = z.number().int().nonnegative();
const instrumentId = z.string().trim().regex(/^[a-z\d]{1,16}$/i).transform(value => value.toUpperCase());
const canonicalId = z.string().regex(/^[A-Z0-9]{1,16}$/);
const accession = z.string().regex(/^\d{10}-\d{2}-\d{6}$/);
const queryText = z.string().trim().min(1).max(120);

export const claimFields = {
  category: z.enum(["business", "segment", "growth", "strategy", "investment", "supplier", "customer", "material",
    "component", "infrastructure", "geography", "regulation", "risk", "catalyst"]),
  subject: z.string().min(1).max(120),
  statement: z.string().min(1).max(420),
  status: z.enum(["reported", "planned", "risk_disclosure"]),
  terms: z.array(z.string().min(1).max(80)).max(6),
};
const source = z.strictObject({
  accession, publisher: z.string(), form: z.string(), url: z.url({ protocol: /^https$/ }),
  publishedAt: time, retrievedAt: time, role: z.enum(["issuer", "counterparty"]),
});
export const profileClaim = z.strictObject({
  ...claimFields, id: z.string(), accession, section: z.string(), quote: z.string().min(20).max(650),
});
const metric = z.strictObject({
  metric: z.string(), tag: z.string(), value: z.number(), unit: z.literal("USD"), periodStart: time.nullable(),
  periodEnd: time, accession, filedOn: z.iso.date(), sourceUrl: z.url({ protocol: /^https$/ }),
});
export const profileRevision = z.strictObject({
  sealedAt: time,
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  cik: z.string().regex(/^\d{10}$/),
  extraction: z.strictObject({
    version: z.number().int().positive(), model: z.string().nullable(),
    inputTokens: time, outputTokens: time,
  }),
  documents: z.array(source),
  claims: z.array(profileClaim),
  financials: z.strictObject({ source: z.literal("SEC Company Facts"), sourceUrl: z.url(),
    retrievedAt: time, observations: z.array(metric) }),
  gaps: z.array(z.string()),
});
const issuer = z.strictObject({ instrumentId: canonicalId, name: z.string(), cik: z.string() });
const state = z.enum(["available", "partial", "unavailable"]);
export const listProfilesInput = z.strictObject({ query: queryText.optional() });
export const listProfilesOutput = z.strictObject({ issuers: z.array(issuer.extend({
  state, revision: z.string().nullable(), sealedAt: time.nullable(), isStale: z.boolean(),
})) });
export const getProfileInput = z.strictObject({ instrumentId, asOf: time.optional() });
export const getProfileOutput = z.strictObject({
  instrumentId: canonicalId, issuer: issuer.nullable(), state, isStale: z.boolean(), profile: profileRevision.nullable(),
  reason: z.enum(["unsupported_issuer", "no_published_profile", "no_revision_at_as_of"]).nullable(),
});
export const searchExposuresInput = z.strictObject({ query: queryText, instrumentId: instrumentId.optional(), asOf: time.optional() });
export const searchExposuresOutput = z.strictObject({
  query: queryText,
  coverage: listProfilesOutput.shape.issuers,
  matches: z.array(z.strictObject({ instrumentId: canonicalId, revision: z.string(), claim: profileClaim, source })),
});
export const publishedProfiles = z.record(canonicalId, z.array(profileRevision));

export const profileHistoryInput = z.strictObject({
  instrumentId, before: time.optional(), limit: z.number().int().min(1).max(30).optional(),
});
export const profileHistoryOutput = z.strictObject({
  instrumentId: canonicalId, issuer: issuer.nullable(),
  revisions: z.array(z.strictObject({ revision: z.string(), sealedAt: time, state: z.enum(["available", "partial"]) })),
  nextBefore: time.nullable(),
});

export const profileGenerationInput = z.strictObject({ instrumentId });
export const profileGenerationOutput = z.strictObject({
  instrumentId: canonicalId,
  status: z.enum(["unavailable", "eligible", "published", "queued", "running", "draft_ready", "failed"]),
  reason: z.enum(["unsupported_issuer", "generation_disabled", "collection_failed", "interrupted", "storage_unavailable"]).nullable(),
  authorization: z.enum(["local", "token", "disabled"]),
  canStart: z.boolean(),
  requestedAt: time.nullable(),
  updatedAt: time.nullable(),
  draft: profileRevision.nullable(),
});
