export const wtiSource = "U.S. Energy Information Administration via FRED";

const day = 86_400_000;
const oilSeries = {
  WTI: { series: "DCOILWTICO", first: Date.UTC(1986, 0, 2), mirror: "wti-daily" },
  BRENT: { series: "DCOILBRENTEU", first: Date.UTC(1987, 4, 20), mirror: "brent-daily" },
};
export const oilQuoteIds = Object.keys(oilSeries);
const mirrorBase = "https://raw.githubusercontent.com/datasets/oil-prices/main/data/";
const mirrorSource = "U.S. Energy Information Administration via DataHub";
const comparison = "Previous published daily observation";

// This daily spot series usually publishes several observations together each week.
const staleAfter = 12 * day;

export function parseWtiPoints(csv) {
  return parseOilPoints(csv, "WTI", /^Date,Price\r?\n/.test(csv.trimStart()));
}

function parseOilPoints(csv, id, mirror = false) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const { series } = oilSeries[id];
  if (mirror ? header !== "Date,Price" : ![`observation_date,${series}`, `DATE,${series}`].includes(header)) {
    throw new Error("Unexpected " + id + " series header");
  }
  const points = new Map();
  for (const row of rows) {
    const [date, price] = row.split(",");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^-?\d+(?:\.\d+)?$/.test(price)) continue;
    const at = Date.parse(date);
    const value = Number(price);
    if (Number.isFinite(at) && Number.isFinite(value) && new Date(at).toISOString().slice(0, 10) === date) {
      points.set(at, value);
    }
  }
  return [...points].sort(([left], [right]) => left - right).map(([at, value]) => ({ at, value }));
}

async function loadPoints(url, now, id, mirror = false) {
  const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
  if (!response.ok) throw new Error(id + " feed HTTP " + response.status);
  const points = parseOilPoints(await response.text(), id, mirror);
  if (!points.length || points.at(-1).at > now) throw new Error("No current " + id + " observation");
  return points;
}

async function loadOilSeries(id, now, all) {
  const { series, mirror } = oilSeries[id];
  const sourceUrl = "https://fred.stlouisfed.org/series/" + series;
  const url = new URL("https://fred.stlouisfed.org/graph/fredgraph.csv");
  url.searchParams.set("id", series);
  if (!all) url.searchParams.set("cosd", new Date(now - 70 * day).toISOString().slice(0, 10));
  let source = wtiSource;
  let reference = sourceUrl;
  let points;
  try {
    points = await loadPoints(url, now, id);
  } catch {
    points = await loadPoints(mirrorBase + mirror + ".csv", now, id, true);
    source = mirrorSource;
    reference = "https://github.com/datasets/oil-prices";
  }
  return { points, source, sourceUrl: reference };
}

export async function queryOilHistory(id, now) {
  const series = await loadOilSeries(id, now, true);
  const complete = series.points[0].at === oilSeries[id].first && now - series.points.at(-1).at <= staleAfter;
  return { ...series, complete };
}

export function wtiQuote() {
  return oilQuote("WTI");
}

async function oilQuote(id) {
  const { points, source, sourceUrl } = await loadOilSeries(id, Date.now(), false);
  const retrievedAt = Date.now();
  const latest = points.at(-1);
  const previous = points.at(-2);
  return {
    id, state: "available", source, sourceUrl,
    unit: "USD/bbl", value: latest.value,
    change: previous && previous.value > 0 ? ((latest.value - previous.value) / previous.value) * 100 : null,
    changeUnit: "%", comparison, points: points.slice(-30),
    observation: { source, observedAt: latest.at, retrievedAt,
      freshness: "daily", isStale: retrievedAt - latest.at > staleAfter },
  };
}

export function oilQuotes(ids = oilQuoteIds) {
  return Promise.all(ids.map(id => oilQuote(id).catch(() => ({
    id, state: "unavailable", source: wtiSource, sourceUrl: "https://fred.stlouisfed.org/series/" + oilSeries[id].series,
  }))));
}
