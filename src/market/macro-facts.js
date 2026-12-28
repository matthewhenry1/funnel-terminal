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

export async function queryEconomicFacts(previous, now, readWire) {
  const results = await Promise.allSettled([blsFacts(now), gdpFacts(now), pceFacts(now), targetRange(now)]);
  const primary = results.flatMap(result => result.status === "fulfilled" ? result.value : []);
  const coverage = new Set(primary.map(item => item.id));
  const fallback = coverage.size < 6 && readWire
    ? await readWire().then(wire => queryPublisherFacts(wire, now, primary)).catch(() => []) : [];
  return reconcileEconomicFacts(previous, [...primary, ...fallback], now);
}

function releasePeriod(item) {
  if (!Number.isFinite(item.publishedAt)) return null;
  const month = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b/i.exec(item.title);
  if (!month) return null;
  const index = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
    .indexOf(month[0].slice(0, 3).toLowerCase());
  const published = new Date(item.publishedAt);
  const explicitYear = /\b20\d{2}\b/.exec(item.title);
  const year = explicitYear ? Number(explicitYear[0]) : published.getUTCFullYear() - Number(index > published.getUTCMonth());
  return new Date(Date.UTC(year, index, 1)).toISOString().slice(0, 10);
}

function reportedFact(item, id, name, period, value, now, other = {}) {
  return fact({ id, name, unit: "%", cadence: "monthly", source: item.source, sourceUrl: item.sourceUrl,
    publishedAt: item.publishedAt, ...other }, period, value, now);
}

export function factsFromWire(items, now) {
  const result = [];
  for (const item of items) {
    if (!(item.publishedAt > 0 && item.publishedAt <= now)) continue;
    const period = releasePeriod(item);
    if (item.id.startsWith("bls:empsit_") && period) {
      const payrolls = /\bpayroll employment\s*\(([+\-−]?\d[\d,]*)\)/i.exec(item.title);
      const unemployment = /\b(?:jobless|unemployment) rate\s*\((\d+(?:\.\d+)?)%\)/i.exec(item.title);
      if (payrolls) result.push(reportedFact(item, "payrolls", "Nonfarm payrolls · MoM", period,
        Number(payrolls[1].replaceAll(",", "").replace("−", "-")) / 1000, now, { unit: "thousand jobs", preliminary: true }));
      if (unemployment) result.push(reportedFact(item, "unemployment", "Unemployment rate", period, Number(unemployment[1]), now));
    }
    if (item.id.startsWith("bls:cpi_") && period) {
      const cpi = /^CPI for all items (increases|decreases) (\d+(?:\.\d+)?)% in\b/i.exec(item.title);
      if (cpi) result.push(reportedFact(item, "cpi-mom", "Headline CPI · MoM", period, Number(cpi[2]) * (cpi[1] === "decreases" ? -1 : 1), now));
    }
    if (item.id.startsWith("bea:") && /^(GDP|Gross Domestic Product)\b/i.test(item.title)) {
      const quarter = /\b([1-4])(?:st|nd|rd|th) Quarter (20\d{2})\b/i.exec(item.title);
      const growth = /^Real gross domestic product \(GDP\) (increased|decreased) at an annual rate of (\d+(?:\.\d+)?) percent/i.exec(item.summary ?? "");
      if (quarter && growth) {
        const period = new Date(Date.UTC(Number(quarter[2]), (Number(quarter[1]) - 1) * 3, 1)).toISOString().slice(0, 10);
        result.push(reportedFact(item, "gdp", "Real GDP · Annualized QoQ", period,
          Number(growth[2]) * (growth[1] === "decreased" ? -1 : 1), now, { cadence: "quarterly" }));
      }
    }
  }
  return result;
}

function plainRelease(html) {
  return html.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/\s+/g, " ");
}

async function reportedCorePce(item, now) {
  const period = releasePeriod(item);
  if (!period) return [];
  const html = plainRelease(await read(item.sourceUrl, "text"));
  const match = /From the preceding month, the PCE price index.{0,160}?percent\s*\.\s*Excluding food and energy, the PCE price index (increased|decreased) (\d+(?:\.\d+)?) percent/i.exec(html);
  if (!match) return [];
  return [reportedFact(item, "pce", "Core PCE · MoM", period, Number(match[2]) * (match[1] === "decreased" ? -1 : 1), now)];
}

function fraction(text) {
  const match = /^(\d+(?:\.\d+)?)(?:[ -](\d+)\/(\d+))?$/.exec(text);
  if (!match) return NaN;
  return Number(match[1]) + (match[2] ? Number(match[2]) / Number(match[3]) : 0);
}

async function reportedTarget(item, now) {
  const html = plainRelease(await read(item.sourceUrl, "text"));
  const bound = "(\\d+(?:\\.\\d+)?(?:[ -]\\d+/\\d+)?)";
  const match = new RegExp("target range for the federal funds rate(?:\\s+by\\s+[^,.]{1,35})?\\s+(?:at|to|of)\\s+" + bound +
    "\\s+(?:to|through)\\s+" + bound + "\\s+percent", "i").exec(html);
  if (!match) return [];
  const [lower, upper] = match.slice(1).map(fraction);
  if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower > upper) return [];
  return [reportedFact(item, "fed-target", "Fed funds target", new Date(item.publishedAt).toISOString().slice(0, 10), lower,
    now, { upper, cadence: "daily" })];
}

export async function queryPublisherFacts(wire, now, known) {
  const items = wire.items.filter(item => item.publishedAt > 0 && item.publishedAt <= now)
    .toSorted((a, b) => b.publishedAt - a.publishedAt);
  const facts = factsFromWire(items, now);
  const detail = [];
  const alreadyAvailable = id => known.some(fact => fact.id === id && !fact.retained);
  const pce = items.find(item => item.id.startsWith("bea:personal-income-and-outlays-"));
  const policy = items.find(item => /^fed:monetary\d{8}a$/.test(item.id) && /FOMC statement/i.test(item.title));
  if (pce && !alreadyAvailable("pce")) detail.push(reportedCorePce(pce, now));
  if (policy && !alreadyAvailable("fed-target")) detail.push(reportedTarget(policy, now));
  const extras = await Promise.allSettled(detail);
  const unique = new Map();
  for (const item of [...facts, ...extras.flatMap(response => response.status === "fulfilled" ? response.value : [])]) {
    if (alreadyAvailable(item.id) || (item.id === "cpi-mom" && alreadyAvailable("cpi"))) continue;
    const key = item.id + ":" + item.period;
    if (!unique.has(key)) unique.set(key, item);
  }
  return [...unique.values()];
}
