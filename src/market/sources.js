import { tendies } from "./instruments.js";
import { wtiQuote, wtiSource } from "./macro.js";
import { queryOfficialWire } from "./wire.js";
import { queryTendiesPool } from "./tendies.js";
import { queryEquityReferences } from "./equities.js";
import { cryptoIds, cryptoSource, queryCryptoQuotes } from "./crypto.js";

const treasurySource = "U.S. Treasury";
const dexSource = "DEX Screener";
const treasurySourceUrl = "https://home.treasury.gov/treasury-daily-interest-rate-xml-feed";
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
    const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(fields[0]);
    const value = parseNumber(fields[column]);
    if (!date || value === null) return [];
    const [, month, dayOfMonth, year] = date;
    return [{ at: Date.UTC(Number(year), Number(month) - 1, Number(dayOfMonth)), value }];
  }).sort((a, b) => a.at - b.at);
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
  const pools = await read("https://api.dexscreener.com/token-pairs/v1/robinhood/" + tendies.contract, "json", 2000);
  const pool = selectTendiesPool(pools);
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
  { id: "US10Y", source: treasurySource, sourceUrl: treasurySourceUrl, load: treasuryQuote },
  { id: "WTI", source: wtiSource, sourceUrl: "https://fred.stlouisfed.org/series/DCOILWTICO", load: wtiQuote },
  { id: tendies.id, source: dexSource, sourceUrl: dexSourceUrl, load: tendiesQuote },
];

export async function queryMarketData() {
  const [individualQuotes, cryptoQuotes, equityQuotes, wire] = await Promise.all([
    Promise.all(quoteSources.map(async ({ load, ...metadata }) => {
      try {
        return await load();
      } catch (error) {
        console.warn("Market data source unavailable", metadata.id, error.message);
        return { ...metadata, state: "unavailable" };
      }
    })),
    queryCryptoQuotes().catch(() => cryptoIds.map(id => ({ id, source: cryptoSource, state: "unavailable" }))),
    queryEquityReferences(),
    queryOfficialWire(),
  ]);
  return { simulated: false, quotes: [...individualQuotes, ...cryptoQuotes, ...equityQuotes], wire };
}
