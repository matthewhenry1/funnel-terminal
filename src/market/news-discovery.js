const publishers = [
  { id: "ap", name: "Associated Press", host: "apnews.com" },
  { id: "reuters", name: "Reuters", host: "reuters.com" },
];
const indexUrl = "https://api.gdeltproject.org/api/v2/doc/doc";
export const discoverySourceUrl = "https://www.gdeltproject.org/";

export function discoveryPublisherId(id) {
  return publishers.some(publisher => publisher.id === id);
}

function timestamp(value) {
  const match = typeof value === "string" && /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(value);
  return match ? Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`) : NaN;
}

export function parseDiscovery(articles, now) {
  const entries = new Map();
  for (const record of articles) {
    const url = URL.parse(record?.url ?? "");
    const publisher = publishers.find(item => url?.hostname === item.host || url?.hostname === "www." + item.host);
    const observedAt = timestamp(record?.seendate);
    const title = typeof record?.title === "string" ? record.title.trim() : "";
    if (!publisher || url.protocol !== "https:" || url.username || url.password || url.port || !title ||
        !Number.isFinite(observedAt) || observedAt > now ||
        (publisher.id === "ap" ? !url.pathname.startsWith("/article/") : !/\d{4}-\d{2}-\d{2}\/?$/.test(url.pathname))) continue;
    const sourceUrl = "https://" + (publisher.id === "ap" ? publisher.host : "www." + publisher.host) +
      url.pathname.replace(/\/$/, "");
    const id = publisher.id + ":" + sourceUrl;
    const entry = {
      id, source: publisher.name, title, sourceUrl, publishedAt: null, observedAt,
      discoverySourceUrl, summary: null, category: null, sourceCategory: "", instruments: [],
    };
    if (!entries.has(id) || entries.get(id).observedAt > observedAt) entries.set(id, entry);
  }
  return [...entries.values()].sort((a, b) => b.observedAt - a.observedAt || a.id.localeCompare(b.id));
}

export async function queryDiscoveryNews() {
  const retrievedAt = Date.now();
  let state = "available";
  let items = [];
  try {
    const url = new URL(indexUrl);
    url.search = new URLSearchParams({
      query: "(domainis:reuters.com OR domainis:apnews.com) sourcelang:english",
      mode: "artlist", format: "json", sort: "datedesc", timespan: "72h", maxrecords: "75",
    }).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (!response.ok) throw new Error("Discovery index unavailable");
    const { articles = [] } = await response.json();
    if (!Array.isArray(articles)) throw new Error("Unexpected discovery index response");
    items = parseDiscovery(articles, Date.now());
  } catch {
    state = "unavailable";
  }
  return { source: "GDELT", retrievedAt, items, state, sources: publishers.map(({ id, name }) => ({ id, name, state })) };
}
