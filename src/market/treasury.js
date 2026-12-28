import { treasuryIds } from "./instruments.js";

const source = "U.S. Treasury";
const sourceUrl = "https://home.treasury.gov/treasury-daily-interest-rate-xml-feed";
const archiveUrl = "https://home.treasury.gov/system/files/276/yield-curve-rates-1990-2024.csv";
const archiveLastYear = 2024;
const annualLimit = 8;
const staleAfter = 5 * 86_400_000;
const maturities = {
  US3M: "3 Mo", US2Y: "2 Yr", US3Y: "3 Yr", US5Y: "5 Yr", US10Y: "10 Yr", US30Y: "30 Yr",
};
const spreads = { US10Y2Y: "US2Y", US10Y3M: "US3M" };

async function readCsv(url, timeout = 5000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error("Treasury HTTP " + response.status);
  return response.text();
}

function treasuryYear(year) {
  const url = new URL("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/" + year + "/all");
  url.search = new URLSearchParams({ type: "daily_treasury_yield_curve",
    field_tdr_date_value: String(year), page: "", _format: "csv" }).toString();
  return readCsv(url);
}

function fields(line) {
  return line.split(",").map(field => field.replaceAll('"', "").trim());
}

function observationDate(field) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(field);
  if (!match) return null;
  const [, month, day, yearText] = match;
  const shortYear = Number(yearText);
  const year = yearText.length === 4 ? shortYear : (shortYear >= 90 ? 1900 : 2000) + shortYear;
  const at = Date.UTC(year, Number(month) - 1, Number(day));
  const date = new Date(at);
  return date.getUTCMonth() + 1 === Number(month) && date.getUTCDate() === Number(day) ? at : null;
}

export function parseTreasuryCurve(csv) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const headings = fields(header);
  const columns = Object.entries(maturities).map(([id, label]) => [id, headings.indexOf(label)])
    .filter(([, index]) => index >= 0);
  if (!columns.some(([id]) => id === "US10Y")) throw new Error("Treasury feed missing 10-year column");
  const byDate = new Map();
  for (const row of rows) {
    const cells = fields(row);
    const at = observationDate(cells[0]);
    if (at === null) continue;
    const yields = Object.fromEntries(columns.flatMap(([id, index]) => {
      const cell = cells[index];
      return /^-?\d+(?:\.\d+)?$/.test(cell) && Number.isFinite(Number(cell)) ? [[id, Number(cell)]] : [];
    }));
    for (const [id, short] of Object.entries(spreads)) {
      if (yields.US10Y !== undefined && yields[short] !== undefined) {
        yields[id] = Math.round((yields.US10Y - yields[short]) * 100);
      }
    }
    byDate.set(at, yields);
  }
  return [...byDate].sort(([a], [b]) => a - b);
}

function curvePoints(rows, id) {
  return rows.flatMap(([at, yields]) => yields[id] === undefined ? [] : [{ at, value: yields[id] }]);
}

export function treasuryPoints(csv) {
  return curvePoints(parseTreasuryCurve(csv), "US10Y");
}

export async function queryTreasuryHistory(now, id = "US10Y") {
  const year = new Date(now).getUTCFullYear();
  const firstYear = Math.max(archiveLastYear + 1, year - annualLimit + 1);
  const years = Array.from({ length: Math.max(0, year - firstYear + 1) }, (_, index) => firstYear + index);
  const parse = csv => curvePoints(parseTreasuryCurve(csv), id);
  const [archive, ...annual] = await Promise.all([
    readCsv(archiveUrl, 3000).then(parse).catch(() => []),
    ...years.map(year => treasuryYear(year).then(parse).catch(() => [])),
  ]);
  const points = [...archive, ...annual.flat()].filter(({ at }) => at <= now);
  const complete = archive[0]?.at === Date.UTC(1990, 0, 2) && firstYear === archiveLastYear + 1 &&
    annual.every((rows, index) => rows.length && new Date(rows[0].at).getUTCFullYear() === years[index]) &&
    now - (points.at(-1)?.at ?? 0) <= staleAfter;
  return { source, sourceUrl, points, complete };
}

export async function treasuryQuotes(now = Date.now()) {
  const date = new Date(now);
  const year = date.getUTCFullYear();
  const load = year => treasuryYear(year).then(parseTreasuryCurve).catch(() => []);
  let rows = await load(year);
  if (rows.length < 30 && date.getUTCMonth() < 2) rows = [...await load(year - 1), ...rows];
  rows = rows.filter(([at]) => at <= now);
  return treasuryIds.map(id => {
    const unit = Object.hasOwn(spreads, id) ? "bp" : "%";
    const points = curvePoints(rows, id).slice(-30);
    const latest = points.at(-1);
    if (!latest) return { id, state: "unavailable", source, sourceUrl, unit };
    const previous = points.at(-2);
    const multiplier = Object.hasOwn(spreads, id) ? 1 : 100;
    return { id, state: "available", source, sourceUrl, unit, value: latest.value,
      change: previous ? Math.round((latest.value - previous.value) * multiplier) : null,
      changeUnit: "bp", comparison: "Previous daily observation", points,
      comparisonWindow: previous ? { from: previous.at, to: latest.at } : null,
      observation: { source, observedAt: latest.at, retrievedAt: now, freshness: "daily",
        isStale: now - latest.at > staleAfter },
    };
  });
}
