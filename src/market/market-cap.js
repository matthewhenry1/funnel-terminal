import { alphaRpc, quantity, robinhoodChainId } from "../onchain/robinhood-launches.js";
import { cryptoArchiveLicense, cryptoArchiveSource } from "./crypto-archive.js";
import { tendies } from "./instruments.js";
import { filedShares, queryFiledShares } from "./shares-outstanding.js";
import { tendiesFallbackRpcUrl } from "./tendies.js";

const day = 86_400_000;
const hypeToken = "0x0d01dc56dcaaca66ad901c959b4011ec";
const tendiesCirculating = 1_000_000_000;
const positive = value => Number.isFinite(value) && value > 0;
const solanaSource = {
  basis: "circulating_supply", source: "Solana", sourceUrl: "https://solana.com/developers/docs/rpc/http/getsupply",
};
// Finalized supply at mainnet slot 487149885. The same age limit applies to this snapshot.
const initialSolanaSupply = {
  ...solanaSource, units: 596746314.7844105, observedAt: Date.parse("2026-12-28T21:42:57.120Z"),
};

async function json(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(6500) });
  if (!response.ok) throw new Error("Capitalization source HTTP " + response.status);
  return response.json();
}

async function coinMetricsCaps(now) {
  const url = new URL("https://community-api.coinmetrics.io/v4/timeseries/asset-metrics");
  url.search = new URLSearchParams({
    assets: "btc,eth", metrics: "CapMrktCurUSD", frequency: "1d",
    start_time: new Date(now - 5 * day).toISOString().slice(0, 10), page_size: "20",
  });
  const result = await json(url);
  const available = {};
  for (const row of result.data) {
    if (row.asset !== "btc" && row.asset !== "eth") continue;
    const id = row.asset.toUpperCase();
    const observedAt = Date.parse(row.time);
    const valueUsd = Number(row.CapMrktCurUSD);
    if (!positive(valueUsd) || !positive(observedAt) || observedAt > now || observedAt <= (available[id]?.observedAt ?? 0)) continue;
    available[id] = { basis: "reported", valueUsd, observedAt, source: cryptoArchiveSource,
      sourceUrl: "https://coverage.coinmetrics.io/asset-metrics/CapMrktCurUSD", license: cryptoArchiveLicense };
  }
  return available;
}

async function solanaRpcSupply() {
  const result = await json("https://api.mainnet.solana.com", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSupply",
      params: [{ commitment: "finalized", excludeNonCirculatingAccountsList: true }] }),
  });
  const supply = result.result?.value;
  if (result.id !== 1 || !positive(supply?.circulating) || !(supply.total >= supply.circulating)) throw new Error("Missing SOL supply");
  return supply.circulating / 1e9;
}

async function solanaSupply(now) {
  const units = await solanaRpcSupply().catch(async () => {
    // The mainnet supply endpoint can still answer when the full JSON-RPC method is unavailable.
    const response = await fetch("https://api.mainnet-beta.solana.com/v0/circulating-supply", {
      signal: AbortSignal.timeout(6500),
    });
    if (!response.ok) throw new Error("Solana supply HTTP " + response.status);
    const value = Number(await response.text());
    if (!positive(value)) throw new Error("Missing SOL supply");
    return value;
  });
  return { SOL: { ...solanaSource, units, observedAt: now } };
}

async function hyperliquidSupply(now) {
  const result = await json("https://api.hyperliquid.xyz/info", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "tokenDetails", tokenId: hypeToken }),
  });
  const units = Number(result.circulatingSupply);
  if (result.name !== "HYPE" || !positive(units) || !(Number(result.totalSupply) >= units)) throw new Error("Missing HYPE supply");
  return { HYPE: { basis: "circulating_supply", units, observedAt: now, source: "Hyperliquid",
    sourceUrl: "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot#retrieve-token-details" } };
}

async function tendiesSupply(now) {
  const requests = [
    { method: "eth_chainId", params: [] },
    ...["0x313ce567", "0x18160ddd"].map(data =>
      ({ method: "eth_call", params: [{ to: tendies.contract, data }, "finalized"] })),
  ];
  const [chain, decimalsRaw, supplyRaw] = await alphaRpc(requests)
    .catch(() => alphaRpc(requests, fetch, tendiesFallbackRpcUrl));
  const words = [decimalsRaw, supplyRaw];
  if (quantity(chain) !== robinhoodChainId || words.some(word => !/^0x[0-9a-f]{64}$/i.test(word ?? ""))) {
    throw new Error("Missing TENDIES supply");
  }
  const decimals = BigInt(decimalsRaw);
  // The public circulating count is usable only while it matches the finalized onchain total.
  if (decimals > 36n || BigInt(supplyRaw) !== BigInt(tendiesCirculating) * 10n ** decimals) return { TENDIES: null };
  return { TENDIES: { basis: "circulating_supply", units: tendiesCirculating, observedAt: now,
    source: "Robinhood Chain · OpenSea circulating supply",
    sourceUrl: "https://opensea.io/token/robinhood/" + tendies.contract.toLowerCase() + "/stats" } };
}

export async function queryMarketCapInputs(previous = {}, now = Date.now()) {
  const inputs = await Promise.allSettled([
    queryFiledShares(previous, now), coinMetricsCaps(now), solanaSupply(now), hyperliquidSupply(now), tendiesSupply(now),
  ]);
  return Object.assign({ ...filedShares, SOL: initialSolanaSupply, ...previous },
    ...inputs.filter(result => result.status === "fulfilled").map(result => result.value));
}

export function marketCapForQuote(quote, inputs, now) {
  const input = inputs?.[quote.id] ?? (quote.id === "SOL" ? initialSolanaSupply : filedShares[quote.id]);
  if (!input || !positive(input.observedAt) || input.observedAt > now) return null;
  const { valueUsd, observedAt, basis, source, sourceUrl, license } = input;
  if (basis === "reported") {
    return now - observedAt <= 4 * day && positive(valueUsd) ?
      { valueUsd, observedAt, basis, source, sourceUrl, ...(license && { license }) } : null;
  }

  const maxAge = basis !== "shares" ? 3 * day : ["SPY", "QQQ"].includes(quote.id) ? 240 * day : 160 * day;
  const priceAt = quote.observation?.observedAt;
  if (quote.state !== "available" || quote.unit !== "USD" || !positive(quote.value) ||
      !positive(priceAt) || priceAt > now || now - priceAt > 7 * day || now - observedAt > maxAge ||
      (basis === "shares" && priceAt < observedAt)) return null;

  const value = quote.value * input.units;
  if (!positive(value)) return null;
  return { valueUsd: value, observedAt: priceAt, basis, source, sourceUrl, units: input.units,
    unitsObservedAt: observedAt, priceSource: quote.source };
}
