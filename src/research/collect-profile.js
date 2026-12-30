import { annualFinancials, archiveUrl, filingPassages, selectFilings } from "./sec.js";
import { classify, defaultModel, digest, version } from "./classifier.js";

async function secGet(url, userAgent, fetcher, { allowMissing = false, filing = false } = {}) {
  const response = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(30_000),
    headers: { "User-Agent": userAgent } });
  if (response.status === 404 && allowMissing) return null;
  if (!response.ok) throw new Error("SEC returned HTTP " + response.status + " for " + url);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const limit = filing ? 4_000_000 : 30_000_000;
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return filing ? { text: text + decoder.decode(), truncated: false } : text + decoder.decode();
      if (size + value.byteLength > limit) {
        if (filing) return { text: text + decoder.decode(value.subarray(0, limit - size)), truncated: true };
        if (allowMissing) return null;
        throw new Error("SEC response exceeds the collection size limit");
      }
      size += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

function supplementalFilings(id) {
  if (id !== "AAPL") return [];
  const accession = "0001801368-26-000057";
  return [{
    accession, form: "10-Q", publisher: "MP Materials Corp.", role: "counterparty",
    url: archiveUrl("0001801368", accession, "mp-20260930.htm"),
    // EDGAR submissions supplies the precise acceptance time before collection.
    cik: "0001801368", counterpartyTerm: "apple",
  }];
}

export async function collectProfile(issuer, {
  userAgent, apiKey, model = defaultModel, factsOnly = false, fetcher = fetch,
  loadClassification = async () => null, saveClassification = async () => {},
  onModelRequest = async () => {},
}) {
  if (!userAgent?.includes("@")) throw new Error("Set SEC_USER_AGENT to your organization and contact email");
  if (!factsOnly && !apiKey) throw new Error("Set OPENAI_API_KEY or run with --facts-only");
  async function get(url, options) {
    await new Promise(resolve => setTimeout(resolve, 260));
    return secGet(url, userAgent, fetcher, options);
  }
  const facts = await get("https://data.sec.gov/api/xbrl/companyfacts/CIK" + issuer.cik + ".json", { allowMissing: true });
  const financials = annualFinancials(issuer.cik, facts === null ? { cik: issuer.cik } : JSON.parse(facts), Date.now());
  const claims = [];
  const documents = [];
  const gaps = [];
  const extraction = { version, model: factsOnly ? null : model, inputTokens: 0, outputTokens: 0 };
  if (factsOnly) gaps.push("Narrative classification was skipped.");
  if (!financials.observations.length) gaps.push("Comparable annual SEC facts were unavailable.");
  if (!factsOnly) {
    const submissions = JSON.parse(await get("https://data.sec.gov/submissions/CIK" + issuer.cik + ".json"));
    for (const { cik, counterpartyTerm, ...filing } of [...selectFilings(issuer, submissions), ...supplementalFilings(issuer.instrumentId)]) {
      if (cik) {
        const { filings: { recent } } = JSON.parse(await get("https://data.sec.gov/submissions/CIK" + cik + ".json"));
        const index = recent.accessionNumber.indexOf(filing.accession);
        filing.publishedAt = Date.parse(recent.acceptanceDateTime[index]);
        if (!Number.isFinite(filing.publishedAt) || filing.publishedAt > Date.now()) {
          gaps.push("Counterparty accession unavailable at collection time.");
          continue;
        }
      }
      const html = await get(filing.url, { filing: true });
      const document = { ...filing, retrievedAt: Date.now() };
      const { passages, sampled } = filingPassages(html.text, { counterpartyTerm, form: document.form });
      if (html.truncated) gaps.push(document.form + " " + document.accession + " exceeded the filing read limit.");
      if (!passages.length) {
        gaps.push(document.form + " " + document.accession + " had no usable excerpts within the filing read limit.");
        continue;
      }
      const key = await digest([issuer, filing, version, model, passages]);
      let cached = await loadClassification(key);
      if (!cached) {
        await onModelRequest();
        const result = await classify({ issuer, document, passages, apiKey, model, fetcher });
        cached = { ...result, retrievedAt: document.retrievedAt };
        await saveClassification(key, cached);
        extraction.inputTokens += cached.inputTokens;
        extraction.outputTokens += cached.outputTokens;
      }
      claims.push(...cached.claims);
      documents.push({ ...document, retrievedAt: cached.retrievedAt });
      if (sampled) gaps.push(document.form + " " + document.accession + " used bounded filing excerpts.");
      if (cached.rejected) gaps.push(document.form + " " + document.accession + " contained rejected evidence references.");
    }
    const categories = new Set(claims.map(claim => claim.category));
    const coverage = {
      "Business and segments": ["business", "segment"],
      "Growth drivers": ["growth"],
      "Strategy and investment": ["strategy", "investment"],
      "Operating dependencies": ["supplier", "customer", "material", "component", "infrastructure", "geography", "regulation"],
      "Catalysts and risks": ["catalyst", "risk"],
    };
    for (const [label, types] of Object.entries(coverage)) {
      if (!types.some(type => categories.has(type))) gaps.push(label + " had no evidence-backed claims in the sampled filings.");
    }
  }
  return { cik: issuer.cik, documents, claims, financials, extraction, gaps };
}
