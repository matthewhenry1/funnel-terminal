import { cloudflarePublishedClose } from "./published-equity-close.js";
import { massiveEquityIds, massiveSource, queryMassiveQuotes } from "./massive-equities.js";
import { withSessionComparison } from "./equity-comparison.js";
import { tendies } from "./instruments.js";
import { wtiQuote, wtiSource } from "./macro.js";
import { queryOfficialWire } from "./wire.js";
import { queryTendiesPool, tendiesPoolAddress } from "./tendies.js";
import { equityReferenceIds, equityReferenceSource, queryAnthropicReference, queryEquityReferences } from "./equities.js";
import { cryptoIds, cryptoSource, queryCryptoQuotes } from "./crypto.js";

const treasurySource = "U.S. Treasury";
const dexSource = "DEX Screener";
const treasurySourceUrl = "https://home.treasury.gov/treasury-daily-interest-rate-xml-feed";
const treasuryArchiveUrl = "https://home.treasury.gov/system/files/276/yield-curve-rates-1990-2024.csv";
const treasuryArchiveLastYear = 2024;
const treasuryAnnualLimit = 8;
const dexSourceUrl = "https://docs.dexscreener.com/api/reference";
const day = 86_400_000;

async function read(url, format, timeout = 5000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error("Upstream HTTP " + response.status);
  return response[format]();
}

function treasuryYear(year) {
  const url = new URL("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/" + year + "/all");
  url.search = new URLSearchParams({ type: "daily_treasury_yield_curve",
    field_tdr_date_value: String(year), page: "", _format: "csv" }).toString();
  return read(url, "text");
}

export function treasuryPoints(csv) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const column = header.split(",").findIndex(field => field.replaceAll('"', "").trim() === "10 Yr");
  if (column < 0) throw new Error("Treasury feed missing 10-year column");
  return rows.flatMap(row => {
    const fields = row.split(",").map(field => field.replaceAll('"', "").trim());
    const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(fields[0]);
    const value = parseNumber(fields[column]);
    if (!date || value === null) return [];
    const [, month, dayOfMonth, yearText] = date;
    const shortYear = Number(yearText);
    const year = yearText.length === 4 ? shortYear : (shortYear >= 90 ? 1900 : 2000) + shortYear;
    const at = Date.UTC(year, Number(month) - 1, Number(dayOfMonth));
    const parsed = new Date(at);
    if (parsed.getUTCMonth() + 1 !== Number(month) || parsed.getUTCDate() !== Number(dayOfMonth)) return [];
    return [{ at, value }];
  }).sort((a, b) => a.at - b.at);
}

export async function queryTreasuryHistory(now) {
  const year = new Date(now).getUTCFullYear();
  const firstAnnualYear = Math.max(treasuryArchiveLastYear + 1, year - treasuryAnnualLimit + 1);
  const years = Array.from({ length: Math.max(0, year - firstAnnualYear + 1) }, (_, index) => firstAnnualYear + index);
  const [archive, ...annual] = await Promise.all([
    read(treasuryArchiveUrl, "text", 3000).then(treasuryPoints).catch(() => []),
    ...years.map(year => treasuryYear(year).then(treasuryPoints).catch(() => [])),
  ]);
  const points = [...archive, ...annual.flat()].filter(({ at }) => at <= now);
  const complete = archive[0]?.at === Date.UTC(1990, 0, 2) && firstAnnualYear === treasuryArchiveLastYear + 1 &&
    annual.every((rows, index) => rows.length && new Date(rows[0].at).getUTCFullYear() === years[index]) &&
    now - (points.at(-1)?.at ?? 0) <= 5 * day;
  return { source: treasurySource, sourceUrl: treasurySourceUrl, points, complete };
}

function parseNumber(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

async function treasuryQuote() {
  const now = new Date();
  const year = now.getUTCFullYear();
  let points;
  try {
    points = treasuryPoints(await treasuryYear(year));
  } catch (error) {
    if (now.getUTCMonth() !== 0) throw error;
    points = [];
  }
  if (points.length < 20 && now.getUTCMonth() === 0) {
    try {
      points = [...treasuryPoints(await treasuryYear(year - 1)), ...points];
    } catch {
      // The latest daily observations remain useful when prior-year history is unavailable.
    }
  }
  const latest = points.at(-1);
  if (!latest) throw new Error("Treasury feed contained no observations");
  const previous = points.at(-2);
  const retrievedAt = Date.now();
  return {
    id: "US10Y", state: "available", source: treasurySource, sourceUrl: treasurySourceUrl, value: latest.value,
    change: previous ? Math.round((latest.value - previous.value) * 100) : null,
    changeUnit: "bp", comparison: "Previous daily observation", points: points.slice(-30),
    observation: { source: treasurySource, observedAt: latest.at, retrievedAt, freshness: "daily",
      isStale: retrievedAt - latest.at > 5 * day },
  };
}

export function selectTendiesPool(pools) {
  return pools.filter(pool => pool.chainId === "robinhood" &&
    pool.baseToken?.address?.toLowerCase() === tendies.contract.toLowerCase() &&
    parseNumber(pool.priceUsd) > 0 && parseNumber(pool.liquidity?.usd) > 0)
    .sort((a, b) => Number(b.liquidity.usd) - Number(a.liquidity.usd))[0];
}

async function dexTendiesQuote() {
  const forTrackedPair = pools => selectTendiesPool((pools ?? []).filter(
    item => item.pairAddress?.toLowerCase() === tendiesPoolAddress.toLowerCase(),
  ));
  const pairResponse = await read("https://api.dexscreener.com/latest/dex/pairs/robinhood/" + tendiesPoolAddress,
    "json", 2300).catch(() => null);
  const pool = forTrackedPair(pairResponse?.pairs) ?? forTrackedPair(
    await read("https://api.dexscreener.com/token-pairs/v1/robinhood/" + tendies.contract, "json", 1800),
  );
  if (!pool) return { id: tendies.id, state: "no-market", source: dexSource, sourceUrl: dexSourceUrl };
  return {
    id: tendies.id, state: "available", source: dexSource, sourceUrl: dexSourceUrl,
    value: parseNumber(pool.priceUsd), change: parseNumber(pool.priceChange?.h24),
    changeUnit: "%", comparison: "Rolling 24 hours", points: [],
    observation: { source: dexSource, observedAt: null, retrievedAt: Date.now(),
      freshness: "snapshot", isStale: false },
    market: { pool: pool.pairAddress, pair: pool.baseToken.symbol + " / " + pool.quoteToken.symbol,
      liquidity: parseNumber(pool.liquidity?.usd), volume24h: parseNumber(pool.volume?.h24) },
  };
}

async function tendiesQuote() {
  const dex = await dexTendiesQuote().catch(() => null);
  if (dex?.state === "available") return dex;
  try {
    return await queryTendiesPool();
  } catch (error) {
    if (dex) return dex;
    throw error;
  }
}

const quoteSources = [
  { id: "ANT", source: equityReferenceSource, load: queryAnthropicReference },
  { id: "US10Y", source: treasurySource, sourceUrl: treasurySourceUrl, load: treasuryQuote },
  { id: "WTI", source: wtiSource, sourceUrl: "https://fred.stlouisfed.org/series/DCOILWTICO", load: wtiQuote },
  { id: tendies.id, source: dexSource, sourceUrl: dexSourceUrl, load: tendiesQuote },
];

async function loadQuote({ load, ...metadata }) {
  try {
    return await load();
  } catch (error) {
    console.warn("Market data source unavailable", metadata.id, error.message);
    return { ...metadata, state: "unavailable" };
  }
}

export async function queryHistoryAnchor(id) {
  if (id === "NET") return cloudflarePublishedClose();
  const options = { includeComparison: false };
  if (id === "ANT") {
    return loadQuote({ id, source: equityReferenceSource, load: () => queryAnthropicReference(options) });
  }
  const individual = quoteSources.find(source => source.id === id);
  if (individual) return loadQuote(individual);
  if (cryptoIds.includes(id)) return (await queryCryptoQuotes([id], options))[0];
  if (equityReferenceIds.includes(id)) return (await queryEquityReferences([id], options))[0];
  return null;
}

async function equityQuotesFor(key) {
  if (!key) return [...await queryEquityReferences(), cloudflarePublishedClose()];
  const quotes = await queryMassiveQuotes(key).catch(() => []);
  const received = new Set(quotes.map(item => item.id));
  const missingReferences = equityReferenceIds.filter(id => id !== "XAU" && !received.has(id));
  const fallback = await queryEquityReferences([...missingReferences, "XAU"]);
  const covered = new Set([...received, ...fallback.map(item => item.id)]);
  const anthropic = covered.has("ANT") ? [] : [
    await loadQuote({ id: "ANT", source: equityReferenceSource, load: queryAnthropicReference }),
  ];
  return [...quotes, ...fallback, ...anthropic, ...(received.has("NET") ? [] : [cloudflarePublishedClose()]),
    ...massiveEquityIds.filter(id => id !== "ANT" && id !== "NET" && !covered.has(id))
      .map(id => ({ id, source: massiveSource, state: "unavailable" }))];
}

export async function queryMarketData(equityKey) {
  const [individualQuotes, cryptoQuotes, equityQuotes, wire] = await Promise.all([
    Promise.all(quoteSources.filter(source => !equityKey || source.id !== "ANT").map(loadQuote)),
    queryCryptoQuotes().catch(() => cryptoIds.map(id => ({ id, source: cryptoSource, state: "unavailable" }))),
    equityQuotesFor(equityKey),
    queryOfficialWire(),
  ]);
  const quotes = [...individualQuotes, ...cryptoQuotes, ...equityQuotes].map(quote =>
    massiveEquityIds.includes(quote.id) ? withSessionComparison(quote) : quote);
  return { simulated: false, quotes, wire };
}
