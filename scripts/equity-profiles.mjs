import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { profileIssuer } from "../src/research/coverage.js";
import { profileGenerationOutput, profileRevision, publishedProfiles } from "../src/research/profile-contract.js";
import { collectProfile } from "../src/research/collect-profile.js";
import { digest } from "../src/research/classifier.js";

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

function comparableContent(profile) {
  const { documents, claims, financials, extraction, gaps, cik } = profile;
  return [cik, documents.map(({ retrievedAt, ...document }) => document), claims, financials.observations,
    extraction.version, extraction.model, gaps];
}

async function collect(issuer, factsOnly) {
  const cachePath = key => resolve(work, "cache", key + ".json");
  const draft = await collectProfile(issuer, {
    userAgent: process.env.SEC_USER_AGENT, apiKey: process.env.OPENAI_API_KEY,
    model: process.env.EQUITY_PROFILE_MODEL || undefined, factsOnly,
    loadClassification: key => readOptional(cachePath(key)),
    saveClassification: async (key, result) => {
      await mkdir(dirname(cachePath(key)), { recursive: true });
      await atomicWrite(cachePath(key), result);
    },
  });
  const path = resolve(work, issuer.instrumentId + ".draft.json");
  await atomicWrite(path, { ...draft, reviewed: false });
  console.log(`${issuer.instrumentId} draft at ${path} with ${draft.claims.length} claims and ${draft.financials.observations.length} observations. New usage: ${draft.extraction.inputTokens} input and ${draft.extraction.outputTokens} output tokens.`);
}

async function importDraft(issuer, file) {
  const result = profileGenerationOutput.parse(await readJson(resolve(file)));
  if (result.status !== "draft_ready" || !result.draft || result.instrumentId !== issuer.instrumentId || result.draft.cik !== issuer.cik) {
    throw new Error("The file does not contain a finished draft for this issuer");
  }
  const path = resolve(work, issuer.instrumentId + ".draft.json");
  const { revision, sealedAt, ...draft } = result.draft;
  draft.gaps = draft.gaps.filter(gap => gap !==
    "Machine-classified draft. Quotations were checked against filing excerpts. Claims await review.");
  await writeFile(path, JSON.stringify({ ...draft, reviewed: false }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  console.log("Imported " + issuer.instrumentId + " draft for review at " + path);
}

async function publish(issuer) {
  const { reviewed, ...draft } = await readJson(resolve(work, issuer.instrumentId + ".draft.json"));
  if (reviewed !== true) throw new Error("Review the draft and set reviewed to true before publishing");
  if (draft.cik !== issuer.cik) throw new Error("Draft issuer mismatch");
  const records = publishedProfiles.parse(await readJson(publishedPath));
  const history = records[issuer.instrumentId] ?? [];
  const revision = await digest(comparableContent(draft));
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
  const valid = (command === "collect" && (!flags.length || (flags.length === 1 && flags[0] === "--facts-only"))) ||
    (command === "publish" && !flags.length) || (command === "import-draft" && flags.length === 1);
  if (!issuer || !valid) {
    throw new Error("Usage: npm run equity:profiles -- collect TICKER [--facts-only] | import-draft TICKER FILE | publish TICKER");
  }
  const issuerLock = resolve(work, issuer.instrumentId + ".lock");
  await exclusive(issuerLock, () => {
    if (command === "collect") return collect(issuer, flags.includes("--facts-only"));
    if (command === "import-draft") return importDraft(issuer, flags[0]);
    return exclusive(resolve(work, "publish.lock"), () => publish(issuer));
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : "Equity profile command failed");
  process.exitCode = 1;
}
