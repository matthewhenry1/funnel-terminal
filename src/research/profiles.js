import { profileIssuer, profileIssuers } from "./coverage.js";
import published from "./published-profiles.json" with { type: "json" };

const reviewInterval = 120 * 86_400_000;
const exposureCategories = new Set(["supplier", "customer", "material", "component", "infrastructure", "geography", "regulation", "risk"]);
const normalize = text => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function createProfileQueries(records = published, now = Date.now) {
  function get({ instrumentId, asOf }) {
    const issuer = profileIssuer(instrumentId) ?? null;
    const readAt = Math.min(asOf ?? now(), now());
    const profile = issuer ? (records[instrumentId] ?? []).findLast(item => item.sealedAt <= readAt) ?? null : null;
    const state = profile ? (profile.gaps.length ? "partial" : "available") : "unavailable";
    const isStale = profile !== null && readAt - profile.sealedAt >= reviewInterval;
    const reason = profile ? null : !issuer ? "unsupported_issuer" :
      records[instrumentId]?.length ? "no_revision_at_as_of" : "no_published_profile";
    return { instrumentId, issuer, state, isStale, profile, reason };
  }

  function coverage(query, asOf, onlyId) {
    return profileIssuers.filter(issuer => (!onlyId || issuer.instrumentId === onlyId) &&
      (!query || normalize(issuer.instrumentId + " " + issuer.name).includes(normalize(query))))
      .map(issuer => {
        const { profile, state, isStale } = get({ instrumentId: issuer.instrumentId, asOf });
        return { ...issuer, state, revision: profile?.revision ?? null, sealedAt: profile?.sealedAt ?? null, isStale };
      });
  }

  function search({ query, instrumentId, asOf }) {
    const phrase = normalize(query);
    const issuers = coverage(undefined, asOf, instrumentId);
    const matches = [];
    for (const issuer of issuers) {
      const { profile } = get({ instrumentId: issuer.instrumentId, asOf });
      if (!profile || !phrase) continue;
      const documents = new Map(profile.documents.map(source => [source.accession, source]));
      for (const claim of profile.claims) {
        if (!exposureCategories.has(claim.category) ||
            ![claim.subject, ...claim.terms].some(term => (" " + normalize(term) + " ").includes(" " + phrase + " "))) continue;
        const source = documents.get(claim.accession);
        if (source) matches.push({ instrumentId: issuer.instrumentId, revision: profile.revision, claim, source });
      }
    }
    return { query, coverage: issuers, matches: matches.slice(0, 50) };
  }

  function history({ instrumentId, before, limit = 10 }) {
    const issuer = profileIssuer(instrumentId) ?? null;
    const all = issuer ? records[instrumentId] ?? [] : [];
    const index = all.findLastIndex(item => (before === undefined || item.sealedAt < before) && item.sealedAt <= now());
    const offset = Math.max(0, index + 1 - limit);
    const revisions = all.slice(offset, index + 1).reverse().map(({ revision, sealedAt, gaps }) => ({
      revision, sealedAt, state: gaps.length ? "partial" : "available",
    }));
    return { instrumentId, issuer, revisions, nextBefore: offset > 0 ? revisions.at(-1).sealedAt : null };
  }

  return { get, history, list: ({ query }) => ({ issuers: coverage(query) }), search };
}

export const companyProfiles = createProfileQueries();
