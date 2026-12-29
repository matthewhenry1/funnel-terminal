import { tendiesFallbackRpcUrl } from "../src/market/tendies.js";
import { recencyControlWindowMs, replayPaperPair } from "../src/onchain/alpha-paper-replay.js";
import { alphaRpc } from "../src/onchain/robinhood-launches.js";

const cursor = Number(process.argv[2]);
const origin = new URL(process.argv[3] ?? "https://terminal.matthewhenry.dev");
if (!Number.isSafeInteger(cursor) || cursor < 1) {
  console.error("Usage: node scripts/probe-alpha-paper-pair.mjs PUBLICATION_CURSOR [TERMINAL_ORIGIN]");
  process.exit(2);
}
const journalPageLimit = 3;
const rpc = requests => alphaRpc(requests, fetch, tendiesFallbackRpcUrl);
const read = async (path, query) => {
  const url = new URL("/api/alpha/" + path, origin);
  url.search = new URLSearchParams(query);
  const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`alpha_${path}_http_${response.status}`);
  return response.json();
};

async function readPublication() {
  let after = cursor - 1;
  let head = null;
  let publication;
  for (let i = 0; i < journalPageLimit; i++) {
    const page = await read("events", { after, includeSignals: true, limit: 100 });
    if (page.state !== "ok") throw new Error("journal_" + page.state);
    head ??= page.head;
    publication ??= page.events.find(event => event.cursor === cursor && event.kind === "signal.published");
    if (page.events.some(event => event.kind === "signal.publication_corrected" &&
        event.evidence.originalCursor === cursor && event.cursor <= head)) throw new Error("publication_corrected");
    if (page.nextCursor >= head) {
      if (!publication) throw new Error("publication_not_found");
      return publication;
    }
    if (page.nextCursor <= after) break;
    after = page.nextCursor;
  }
  throw new Error("journal_coverage_incomplete");
}

let result;
try {
  const publication = await readPublication();
  const { receivedAt: publishedAt, evidence } = publication;
  if (evidence.quoteUnit !== "ETH") throw new Error("unsupported_quote_unit");
  const [dossier, catalog] = await Promise.all([
    read("token", { id: evidence.candidate.id }),
    read("launches", { since: Math.max(0, publishedAt - recencyControlWindowMs), until: publishedAt, limit: 100 }),
  ]);
  result = await replayPaperPair({ publication, signalLaunch: dossier.launch, sample: dossier.paperOutcome, catalog, rpc });
} catch (error) {
  result = { cursor, status: "unmeasured", reason: error.message };
  process.exitCode = 1;
}
console.log(JSON.stringify({ terminal: origin.origin, rpcSource: "Pinax Robinhood Chain RPC",
  checkedAt: Date.now(), ...result }, null, 2));
