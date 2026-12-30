import { reviewAssetDocument } from "../src/research/asset-document-review.js";

const ids = process.argv.slice(2);
if (!ids.length || ids.length > 3 || new Set(ids).size !== ids.length) {
  throw new Error("Pass one to three distinct document IDs, optionally with =<previous SHA-256>.");
}
for (const entry of ids) {
  const [id, previousHash, extra] = entry.split("=");
  if (extra !== undefined || (previousHash !== undefined && !/^[a-f0-9]{64}$/.test(previousHash))) {
    throw new Error("Invalid prior SHA-256.");
  }
  console.log(JSON.stringify(await reviewAssetDocument(id, previousHash)));
}
