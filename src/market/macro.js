export const wtiSource = "U.S. Energy Information Administration via FRED";

const day = 86_400_000;
const series = "DCOILWTICO";
const sourceUrl = "https://fred.stlouisfed.org/series/" + series;
const mirrorUrl = "https://raw.githubusercontent.com/datasets/oil-prices/main/data/wti-daily.csv";
const mirrorSource = "U.S. Energy Information Administration via DataHub";
const comparison = "Previous published daily observation";

// This daily spot series usually publishes several observations together each week.
const staleAfter = 12 * day;

export function parseWtiPoints(csv) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  if (!/^(?:(?:observation_date|DATE),DCOILWTICO|Date,Price)$/.test(header)) {
    throw new Error("Unexpected WTI series header");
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

async function loadPoints(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
  if (!response.ok) throw new Error("WTI feed HTTP " + response.status);
  const points = parseWtiPoints(await response.text());
  if (!points.length || points.at(-1).at > Date.now()) throw new Error("No current WTI observation");
  return points;
}

export async function wtiQuote() {
  const url = new URL("https://fred.stlouisfed.org/graph/fredgraph.csv");
  url.searchParams.set("id", series);
  url.searchParams.set("cosd", new Date(Date.now() - 70 * day).toISOString().slice(0, 10));
  let source = wtiSource;
  let reference = sourceUrl;
  let points;
  try {
    points = await loadPoints(url);
  } catch {
    points = await loadPoints(mirrorUrl);
    source = mirrorSource;
    reference = "https://github.com/datasets/oil-prices";
  }
  const retrievedAt = Date.now();
  const latest = points.at(-1);
  const previous = points.at(-2);
  return {
    id: "WTI", state: "available", source, sourceUrl: reference,
    unit: "USD/bbl", value: latest.value,
    change: previous && previous.value > 0 ? ((latest.value - previous.value) / previous.value) * 100 : null,
    changeUnit: "%", comparison, points: points.slice(-30),
    observation: { source, observedAt: latest.at, retrievedAt,
      freshness: "daily", isStale: retrievedAt - latest.at > staleAfter },
  };
}
