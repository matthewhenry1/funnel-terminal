import { assetDigest } from "./asset-profiles.js";
import { readBoundedBody } from "./asset-profile-sources.js";
import { source } from "./asset-profile-seeds.js";

const hyperRoot = "https://hyperliquid.gitbook.io/hyperliquid-docs/";
const pumpRoot = "https://raw.githubusercontent.com/pump-fun/pump-public-docs/refs/heads/main/docs/";
const documents = new Map([
  ["hyper-staking", [hyperRoot + "hypercore/staking.md", "Hyperliquid Docs", "Basics and HyperBFT consensus"]],
  ["hyper-fees", [hyperRoot + "trading/fees.md", "Hyperliquid Docs", "Fees and Assistance Fund"]],
  ["pump-program", [pumpRoot + "PUMP_PROGRAM_README.md", "Pump", "State: Bonding curve"]],
]);

// Operator invocation only. The public read path never accepts URLs or starts research.
export async function reviewAssetDocument(id, previousHash, fetcher = fetch, now = Date.now()) {
  const approved = documents.get(id);
  if (!approved) throw new Error("unsupported_source");
  const [url, publisher, location] = approved;
  const response = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(8000) });
  if (!response.ok || !/^text\/(?:markdown|plain)(?:;|$)/i.test(response.headers.get("Content-Type") ?? "")) {
    await response.body?.cancel();
    throw new Error(response.status === 429 ? "rate_limited" : "unsupported_document_response");
  }
  const document = await readBoundedBody(response, 256_000);
  const contentHash = await assetDigest(document);
  return { changed: contentHash !== previousHash, evidence: source(id, publisher, url, location, {
    retrievedAt: now, contentHash, documentRevision: contentHash, extractionPolicy: "approved_markdown_review_v1",
  }) };
}
