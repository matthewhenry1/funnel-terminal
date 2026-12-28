import { SaxesParser } from "saxes";
import { readFeed } from "./wire.js";

const publishers = [
  { id: "ap", name: "Associated Press", host: "apnews.com" },
  { id: "reuters", name: "Reuters", host: "reuters.com" },
];
export const discoveryWindow = 72 * 60 * 60_000;
const mirrorUrl = "https://data.gdeltproject.org/gdeltv3/gal/feed.rss";
const indexUrl = "https://api.gdeltproject.org/api/v2/doc/doc";
export const discoverySourceUrl = "https://www.gdeltproject.org/";

export function discoveryPublisherId(id) {
  return publishers.some(publisher => publisher.id === id);
}

function timestamp(value) {
  const match = typeof value === "string" && /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(value);
  return match ? Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`) : NaN;
}

export function parseDiscovery(articles, now, readTime = timestamp) {
  const entries = new Map();
  for (const record of articles) {
    const url = URL.parse(record?.url ?? "");
    const publisher = publishers.find(item => url?.hostname === item.host || url?.hostname === "www." + item.host);
    const observedAt = readTime(record?.seendate);
    const title = typeof record?.title === "string" ? record.title.trim().slice(0, 400) : "";
    if (!publisher || url.protocol !== "https:" || url.username || url.password || url.port || !title ||
        !Number.isFinite(observedAt) || observedAt > now || observedAt < now - discoveryWindow ||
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

export function discoverySnapshot(items, retrievedAt, indexAvailable, mirrorAvailable = false) {
  const sources = publishers.map(({ id, name }) => ({
    id, name, state: indexAvailable || (mirrorAvailable && items.some(item => item.id.startsWith(id + ":")))
      ? "available" : "unavailable",
  }));
  return {
    source: "GDELT", retrievedAt, items, sources,
    state: sources.some(source => source.state === "available") ? "available" : "unavailable",
  };
}

function retryAt(value, now) {
  if (!value) return null;
  const seconds = Number(value);
  const at = Number.isFinite(seconds) ? now + seconds * 1000 : Date.parse(value);
  return Number.isFinite(at) && at > now ? at : null;
}

export async function loadDiscoveryIndex() {
  let failure = "network";
  try {
    const url = new URL(indexUrl);
    url.search = new URLSearchParams({
      query: "(domainis:reuters.com OR domainis:apnews.com) sourcelang:english",
      mode: "artlist", format: "json", sort: "datedesc", timespan: "72h", maxrecords: "75",
    }).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(6500) });
    if (!response.ok) {
      console.warn("GDELT DOC request failed", response.status);
      return { items: [], available: false, retryAt: retryAt(response.headers.get("Retry-After"), Date.now()) };
    }
    failure = "invalid response";
    const data = await response.json();
    if (!Array.isArray(data?.articles)) throw new Error(failure);
    return { items: parseDiscovery(data.articles, Date.now()), available: true };
  } catch (error) {
    console.warn("GDELT DOC request failed", error.name === "TimeoutError" ? "timeout" : failure);
    return { items: [], available: false };
  }
}

export async function queryDiscoveryNews() {
  const { items, available } = await loadDiscoveryIndex();
  return discoverySnapshot(items, Date.now(), available);
}

export function parseDiscoveryMirror(xml, now) {
  const parser = new SaxesParser();
  const path = [];
  const articles = [];
  let rss = false;
  let entry;
  let value = "";
  const fields = new Map([["link", "url"], ["title", "title"], ["pubDate", "seendate"]]);
  parser.on("doctype", () => { throw new Error("Unexpected article-list document type"); });
  parser.on("opentag", ({ name }) => {
    path.push(name);
    if (path.length === 1) rss = name === "rss";
    if (rss && path.length === 3 && path[1] === "channel" && name === "item") entry = {};
    if (entry && path.length === 4) value = "";
  });
  const append = text => { if (entry && path.length === 4) value += text; };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    if (entry && path.length === 4 && fields.has(path[3])) entry[fields.get(path[3])] = value.trim();
    if (entry && path.length === 3) {
      articles.push(entry);
      entry = undefined;
    }
    path.pop();
  });
  parser.write(xml).close();
  if (!rss) throw new Error("Invalid article-list RSS");
  // The mirror's RSS date is the GDELT observation time, not a publisher timestamp.
  return parseDiscovery(articles, now, Date.parse);
}

export async function loadDiscoveryMirror() {
  try {
    const response = await fetch(mirrorUrl, { signal: AbortSignal.timeout(6500) });
    const items = parseDiscoveryMirror(await readFeed(response, "utf-8", 2 * 1024 * 1024), Date.now());
    return { items, available: true };
  } catch (error) {
    console.warn("GDELT article-list request failed", error.name === "TimeoutError" ? "timeout" : "HTTP or invalid feed");
    return { items: [], available: false };
  }
}
