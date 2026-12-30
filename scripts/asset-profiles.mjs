import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { normalizeAssetId } from "../src/research/asset-identity.js";
import { assetPublication, assetResearchOutput, publishedAssetResearch } from "../src/research/asset-profile-contract.js";
import { assetDigest } from "../src/research/asset-profiles.js";

const [action, rawId, file, ...extra] = process.argv.slice(2);
const id = normalizeAssetId(rawId);
if (!id || extra.length || !((action === "import-draft" && file) || (action === "publish" && !file))) {
  throw new Error("Usage: npm run asset:profiles -- import-draft ID FILE | publish ID");
}
const work = resolve(".asset-profile-work");
const draftPath = resolve(work, encodeURIComponent(id) + ".draft.json");
const publications = new URL("../src/research/published-asset-research.json", import.meta.url);
const read = async path => JSON.parse(await readFile(path, "utf8"));

await mkdir(work, { recursive: true, mode: 0o700 });
if (action === "import-draft") {
  const status = assetResearchOutput.parse(await read(resolve(file)));
  if (status.status !== "draft_ready" || !status.draft || status.assetId !== id || status.draft.profile.assetId !== id) {
    throw new Error("Use the authenticated status response for the requested asset");
  }
  await writeFile(draftPath, JSON.stringify({ reviewed: false, draft: status.draft }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  console.log("Draft ready for review at " + draftPath);
} else {
  const lockPath = resolve(work, "publish.lock");
  const lock = await open(lockPath, "wx", 0o600);
  const temporary = new URL(publications.href + "." + process.pid + ".tmp");
  try {
    const { reviewed, draft } = await read(draftPath);
    if (reviewed !== true || draft?.profile?.assetId !== id) throw new Error("Review the evidence and set reviewed to true before publishing");
    const records = publishedAssetResearch.parse(await read(publications));
    const entry = assetPublication.parse({ publishedAt: Date.now(), draft, revision: await assetDigest(draft.profile) });
    if (entry.draft.generatedAt > entry.publishedAt ||
        entry.draft.profile.evidence.some(item => item.retrievedAt > entry.publishedAt)) {
      throw new Error("An evidence timestamp is later than publication");
    }
    if (records[id]?.revision !== entry.revision) {
      records[id] = entry;
      await writeFile(temporary, JSON.stringify(records, null, 2) + "\n", { mode: 0o644, flag: "wx" });
      await rename(temporary, publications);
      console.log("Approved " + id + " for the next build");
    } else console.log("The latest approved revision matches this draft.");
  } finally {
    await lock.close();
    await rm(lockPath, { force: true });
    await rm(temporary, { force: true });
  }
}
