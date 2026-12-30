import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { profileIssuer } from "../src/research/coverage.js";
import { profileRevision, publishedProfiles } from "../src/research/profile-contract.js";
import { annualFinancials, archiveUrl, filingPassages, selectFilings } from "./equity-profile-sec.mjs";
import { classify, defaultModel, digest, version } from "./equity-profile-classifier.mjs";

const publishedPath = new URL("../src/research/published-profiles.json", import.meta.url);
const work = resolve(".equity-profile-work");
const readJson = async path => JSON.parse(await readFile(path, "utf8"));
const readOptional = path => readJson(path).catch(error => {
  if (error.code !== "ENOENT") throw error;
  return null;
});

async function atomicWrite(path, value) {
  const temporary = path + "." + process.pid + ".tmp";
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function exclusive(path, run) {
  await mkdir(dirname(path), { recursive: true });
  const lock = await open(path, "wx");
  try {
    return await run();
  } finally {
    await lock.close();
    await rm(path);
  }
}

async function secGet(url, userAgent) {
  await setTimeout(260);
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000),
    headers: { "User-Agent": userAgent } });
  if (!response.ok) throw new Error("SEC returned HTTP " + response.status + " for " + url);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > 30_000_000) throw new Error("SEC response exceeds 30 MB");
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

function comparableContent(profile) {
  const { documents, claims, financials, extraction, gaps, cik } = profile;
  return [cik, documents.map(({ retrievedAt, ...document }) => document), claims, financials.observations,
    extraction.version, extraction.model, gaps];
}

async function collect(issuer, factsOnly) {
  const userAgent = process.env.SEC_USER_AGENT;
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.EQUITY_PROFILE_MODEL || defaultModel;
  if (!userAgent?.includes("@")) throw new Error("Set SEC_USER_AGENT to your organization and contact email");
  if (!factsOnly && !apiKey) throw new Error("Set OPENAI_API_KEY or run with --facts-only");
  const get = url => secGet(url, userAgent);
  const facts = await get("https://data.sec.gov/api/xbrl/companyfacts/CIK" + issuer.cik + ".json");
  const financials = annualFinancials(issuer.cik, JSON.parse(facts), Date.now());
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
      const html = await get(filing.url);
      const document = { ...filing, retrievedAt: Date.now() };
      const { passages, sampled } = filingPassages(html, { counterpartyTerm, form: document.form });
      const key = digest([issuer, filing, version, model, passages]);
      const path = resolve(work, "cache", key + ".json");
      let cached = await readOptional(path);
      if (!cached) {
        const result = await classify({ issuer, document, passages, apiKey, model });
        cached = { ...result, retrievedAt: document.retrievedAt };
        await mkdir(dirname(path), { recursive: true });
        await atomicWrite(path, cached);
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
  const draft = { cik: issuer.cik, documents, claims, financials, extraction, gaps };
  const path = resolve(work, issuer.instrumentId + ".draft.json");
  await atomicWrite(path, { ...draft, reviewed: false });
  console.log(`${issuer.instrumentId} draft at ${path} with ${claims.length} claims and ${financials.observations.length} observations. New usage: ${extraction.inputTokens} input and ${extraction.outputTokens} output tokens.`);
}

async function publish(issuer) {
  const { reviewed, ...draft } = await readJson(resolve(work, issuer.instrumentId + ".draft.json"));
  if (reviewed !== true) throw new Error("Review the draft and set reviewed to true before publishing");
  if (draft.cik !== issuer.cik) throw new Error("Draft issuer mismatch");
  const records = publishedProfiles.parse(await readJson(publishedPath));
  const history = records[issuer.instrumentId] ?? [];
  const revision = digest(comparableContent(draft));
  if (history.at(-1)?.revision === revision) {
    console.log("The latest published revision already matches this draft.");
    return;
  }
  if (history.at(-1)?.claims.length && !draft.documents.length) {
    throw new Error("A facts-only draft cannot replace an existing classified profile");
  }
  const sealedAt = Math.max(Date.now(), (history.at(-1)?.sealedAt ?? 0) + 1);
  const profile = profileRevision.parse({ ...draft, sealedAt, revision });
  const sources = new Set(profile.documents.map(document => document.accession));
  if (profile.claims.some(claim => !sources.has(claim.accession))) throw new Error("Claim has no filing source");
  if (profile.documents.some(document => document.publishedAt > document.retrievedAt || document.retrievedAt > sealedAt) ||
      profile.financials.retrievedAt > sealedAt) throw new Error("Invalid source timestamps");
  records[issuer.instrumentId] = [...history, profile];
  await atomicWrite(publishedPath.pathname, records);
  console.log("Published " + issuer.instrumentId + " revision " + revision);
}

const [command, ticker, ...flags] = process.argv.slice(2);
const issuer = profileIssuer(ticker?.toUpperCase());
try {
  if (!issuer || !["collect", "publish"].includes(command) ||
      (flags.length && !(command === "collect" && flags.length === 1 && flags[0] === "--facts-only"))) {
    throw new Error("Usage: npm run equity:profiles -- collect TICKER [--facts-only] | publish TICKER");
  }
  const issuerLock = resolve(work, issuer.instrumentId + ".lock");
  await exclusive(issuerLock, () => command === "collect" ? collect(issuer, flags.includes("--facts-only")) :
    exclusive(resolve(work, "publish.lock"), () => publish(issuer)));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Equity profile command failed");
  process.exitCode = 1;
}
