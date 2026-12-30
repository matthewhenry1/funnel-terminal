// One-off review of the public pages. This does not poll or publish any data.
import { readFile, stat } from "node:fs/promises";
import { batchSchema, walletId } from "../src/research/traders/contract.js";

const origin = "https://dextrading.com";
const maxBytes = 512 * 1024;
const sources = { robinhood: "Robinhood Chain", solana: "Solana", eth: "Ethereum" };
const savedPage = process.argv[2];

async function readPage(url) {
  if (savedPage) {
    const info = await stat(savedPage);
    if (info.size > maxBytes) throw new Error("Saved leaderboard exceeds the snapshot size budget");
    return { html: await readFile(savedPage, "utf8"), retrievedAt: Math.floor(info.mtimeMs) };
  }
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!response.ok || !response.body) throw new Error("Public leaderboard unavailable");
  const decoder = new TextDecoder();
  const chunks = [];
  const reader = response.body.getReader();
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error("Public leaderboard exceeds the snapshot size budget");
      chunks.push(decoder.decode(value, { stream: true }));
    }
  } finally {
    await reader.cancel();
  }
  return { html: chunks.join("") + decoder.decode(), retrievedAt: Date.now() };
}

function parseBoard(html, network, sourceUrl, retrievedAt) {
  const start = html.indexOf('id="traders-now"');
  if (start < 0) throw new Error("Public ranking section missing for " + network);
  const section = html.slice(start).replace(/[\u2066-\u2069]/g, "");
  const updated = section.match(new RegExp("As of ([^<]+? UTC), the most profitable " + sources[network] + " trader"))?.[1];
  const observedAt = updated ? Date.parse(updated) : NaN;
  const evidence = {
    source: "dextrading", sourceUrl, observedAt: Number.isFinite(observedAt) ? observedAt : null,
    retrievedAt, freshness: "delayed",
    coverage: "Public 30-day ranking snapshot of DexTrading-covered wallets. Rounded USD profit taken and published win rates. Source excludes bots and token launchers.",
  };
  const rows = new RegExp('<a href="/wallet/([a-zA-Z0-9]+)/' + network + '"[^>]*>[^<]*</a><p[^>]*>([^<]+)</p>', "g");
  const byWallet = new Map();
  for (const [, address, metrics] of section.matchAll(rows)) {
    const id = walletId(network, address);
    const match = metrics.match(/([+−-]?)\$([\d,.]+)([KMB]?)\s+taken in 30 days/i);
    if (!match || !id || byWallet.has(id)) continue;
    const [, sign, number, suffix] = match;
    const pnl = (sign === "−" || sign === "-" ? -1 : 1) * Number(number.replaceAll(",", "")) *
      ({ K: 1e3, M: 1e6, B: 1e9 }[suffix.toUpperCase()] ?? 1);
    const winRate = metrics.match(/([\d.]+)%\s+win rate/i)?.[1];
    if (!Number.isFinite(pnl)) continue;
    byWallet.set(id, {
      trader: { ...evidence, id, network, address, labels: ["Published ranking"], typicalHoldMinutes: null,
        sourceUrl: origin + "/wallet/" + address + "/" + network },
      performance: { ...evidence, traderId: id, market: null, timeframe: "30d", basis: "realized", unit: "USD",
        pnl, roiPct: null, winRatePct: winRate === undefined ? null : Number(winRate), tradeCount: null },
    });
    if (byWallet.size >= 20) break;
  }
  if (!byWallet.size) throw new Error("Public ranking format changed for " + network);
  const entries = [...byWallet.values()];
  return batchSchema.parse({ traders: entries.map(row => row.trader), performance: entries.map(row => row.performance),
    positions: [], activity: [], flows: [] });
}

const snapshots = [];
for (const network of Object.keys(sources)) {
  const url = origin + "/top-traders?network=" + network;
  const { html, retrievedAt } = await readPage(url, network);
  snapshots.push({ lane: "dex-" + network, checkedAt: retrievedAt, retrievedAt, state: "current", reason: null,
    batch: parseBoard(html, network, url, retrievedAt) });
}
console.log(JSON.stringify(snapshots));
