const day = 86_400_000;
const blsUrl = "https://api.bls.gov/publicAPI/v2/timeseries/data/";
const fredUrl = "https://fred.stlouisfed.org/graph/fredgraph.csv";
const blsSeries = {
  CUUR0000SA0: { id: "cpi", name: "Headline CPI · YoY", unit: "%", lag: 12, growth: true },
  CES0000000001: { id: "payrolls", name: "Nonfarm payrolls · MoM", unit: "thousand jobs", lag: 1 },
  LNS14000000: { id: "unemployment", name: "Unemployment rate", unit: "%" },
};

async function read(url, format, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(4500) });
  if (!response.ok) throw new Error("Economic series HTTP " + response.status);
  return response[format]();
}

function numeric(text) {
  return /^-?\d+(?:\.\d+)?$/.test(text ?? "") && Number.isFinite(Number(text)) ? Number(text) : null;
}

function monthBefore(period, months) {
  const date = new Date(period + "T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.toISOString().slice(0, 10);
}

function round(value) {
  return Number(value.toFixed(1));
}

function fact(meta, period, value, now, other = {}) {
  return { ...meta, period, value, retrievedAt: now, ...other };
}

export function parseBlsFacts(data, now) {
  if (data.status !== "REQUEST_SUCCEEDED" || !Array.isArray(data.Results?.series)) throw new Error("Invalid BLS series");
  const latest = new Date(now).toISOString().slice(0, 10);
  return data.Results.series.flatMap(series => {
    const config = blsSeries[series.seriesID];
    if (!config || !Array.isArray(series.data)) return [];
    const readings = new Map(series.data.flatMap(row => {
      const value = numeric(row.value);
      if (!/^\d{4}$/.test(row.year) || !/^M(?:0[1-9]|1[0-2])$/.test(row.period) || value === null) return [];
      const date = `${row.year}-${row.period.slice(1)}-01`;
      return date <= latest ? [[date, { value, preliminary: row.footnotes?.some(note => note.code === "P") === true }]] : [];
    }));
    const { lag, growth, ...metric } = config;
    const meta = { ...metric, cadence: "monthly", source: "BLS",
      sourceUrl: "https://data.bls.gov/timeseries/" + series.seriesID };
    return [...readings].sort(([a], [b]) => b.localeCompare(a)).slice(0, 3).flatMap(([period, reading]) => {
      const prior = lag ? readings.get(monthBefore(period, lag))?.value : undefined;
      if (lag && (prior === undefined || (growth && prior <= 0))) return [];
      const value = growth ? round((reading.value / prior - 1) * 100) : lag ? round(reading.value - prior) : reading.value;
      return [fact(meta, period, value, now, { preliminary: reading.preliminary })];
    });
  });
}

function blsFacts(now) {
  const year = new Date(now).getUTCFullYear();
  return read(blsUrl, "json", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ seriesid: Object.keys(blsSeries), startyear: String(year - 1), endyear: String(year) }),
  }).then(data => parseBlsFacts(data, now));
}

export function parseEconomicCsv(csv, id, now) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  if (!["observation_date,", "DATE,"].some(prefix => header === prefix + id)) throw new Error("Unexpected economic series " + id);
  const result = new Map();
  for (const row of rows) {
    const [period, amount] = row.split(",");
    const value = numeric(amount);
    const at = Date.parse(period);
    if (/^\d{4}-\d\d-\d\d$/.test(period) && Number.isFinite(at) && at <= now &&
        new Date(at).toISOString().slice(0, 10) === period && value !== null) result.set(period, value);
  }
  return new Map([...result].sort(([a], [b]) => b.localeCompare(a)));
}

function fredSeries(id, now, days) {
  const url = new URL(fredUrl);
  url.search = new URLSearchParams({ id, cosd: new Date(now - days * day).toISOString().slice(0, 10) }).toString();
  return read(url, "text").then(csv => parseEconomicCsv(csv, id, now));
}

function gdpFacts(now) {
  const id = "A191RL1Q225SBEA";
  return fredSeries(id, now, 420).then(readings => [...readings].slice(0, 3).map(([period, value]) =>
    fact({ id: "gdp", name: "Real GDP · Annualized QoQ", unit: "%", cadence: "quarterly", source: "BEA via FRED",
      sourceUrl: "https://fred.stlouisfed.org/series/" + id }, period, value, now)));
}

function pceFacts(now) {
  const id = "PCEPILFE";
  return fredSeries(id, now, 180).then(readings => [...readings].slice(0, 3).flatMap(([period, value]) => {
    const previous = readings.get(monthBefore(period, 1));
    if (!(previous > 0)) return [];
    return [fact({ id: "pce", name: "Core PCE · MoM", unit: "%", cadence: "monthly", source: "BEA via FRED",
      sourceUrl: "https://fred.stlouisfed.org/series/" + id }, period, round((value / previous - 1) * 100), now)];
  }));
}

async function targetRange(now) {
  const [lower, upper] = await Promise.all(["DFEDTARL", "DFEDTARU"].map(id => fredSeries(id, now, 32)));
  const period = [...lower.keys()].find(date => upper.has(date));
  if (!period || lower.get(period) > upper.get(period)) return [];
  return [fact({ id: "fed-target", name: "Fed funds target", unit: "%", cadence: "daily", source: "Federal Reserve via FRED",
    sourceUrl: "https://fred.stlouisfed.org/series/DFEDTARU" }, period, lower.get(period), now, { upper: upper.get(period) })];
}

export function reconcileEconomicFacts(previous = [], next, now) {
  const byKey = new Map(previous.map(item => [item.id + ":" + item.period, item]));
  const ordered = [];
  const ids = new Set(next.map(item => item.id));
  for (let item of next) {
    const prior = byKey.get(item.id + ":" + item.period);
    if (prior && item.upper === undefined) {
      if (prior.value !== item.value) item = { ...item, revision: { previous: prior.value, observedAt: now } };
      else if (prior.revision) item = { ...item, revision: prior.revision };
    }
    ordered.push(item);
  }
  return [...ordered, ...previous.filter(item => !ids.has(item.id) && now - item.retrievedAt < 7 * day)
    .map(item => ({ ...item, retained: true }))];
}

export async function queryEconomicFacts(previous, now) {
  const results = await Promise.allSettled([blsFacts(now), gdpFacts(now), pceFacts(now), targetRange(now)]);
  return reconcileEconomicFacts(previous, results.flatMap(result => result.status === "fulfilled" ? result.value : []), now);
}
