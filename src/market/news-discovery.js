import { SaxesParser } from "saxes";
import { readFeed } from "./wire.js";
import { canonicalArticleUrl } from "./article-url.js";

const publishers = [
  { id: "ap", name: "Associated Press", host: "apnews.com" },
  { id: "reuters", name: "Reuters", host: "reuters.com" },
];
export const discoveryWindow = 72 * 60 * 60_000;
const mirrorUrl = "https://data.gdeltproject.org/gdeltv3/gal/feed.rss";
const indexUrl = "https://api.gdeltproject.org/api/v2/doc/doc";
export const gdeltSource = { id: "gdelt", name: "GDELT Article List" };
const preferredPublishers = [
  { id: "ap", name: "Associated Press", hosts: ["apnews.com"], path: /^\/article\/.+/ },
  { id: "reuters", name: "Reuters", hosts: ["reuters.com"], path: /\d{4}-\d{2}-\d{2}$/ },
  { id: "bbc", name: "BBC", hosts: ["bbc.com", "bbc.co.uk"], path: /^\/news\/(?:articles\/|live\/|.*-\d+$)/ },
  { id: "bloomberg", name: "Bloomberg", hosts: ["bloomberg.com"], path: /^\/news\/(?:articles|features)\/\d{4}-\d{2}-\d{2}\// },
  { id: "cnbc", name: "CNBC", hosts: ["cnbc.com"], path: /^\/\d{4}\/\d{2}\/\d{2}\/.+\.html$/ },
  { id: "ft", name: "Financial Times", hosts: ["ft.com"], path: /^\/content\/[0-9a-f-]{36}$/i },
  { id: "guardian", name: "The Guardian", hosts: ["theguardian.com"], path: /\/\d{4}\/[a-z]{3}\/\d{2}\/[^/]+$/ },
  { id: "dw", name: "Deutsche Welle", hosts: ["dw.com"], path: /\/(?:a|live)-\d+$/ },
];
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

function readArticleList(xml) {
  const parser = new SaxesParser();
  const path = [];
  const articles = [];
  let rss = false;
  let channel = false;
  let entry;
  let value = "";
  const fields = new Map([["link", "url"], ["title", "title"], ["pubDate", "seendate"]]);
  parser.on("doctype", () => { throw new Error("Unexpected article-list document type"); });
  parser.on("opentag", ({ name }) => {
    path.push(name);
    if (path.length === 1) rss = name === "rss";
    if (rss && path.length === 2 && name === "channel") channel = true;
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
  if (!channel) throw new Error("Invalid article-list RSS");
  return articles;
}

export function parseDiscoveryMirror(xml, now) {
  // The mirror's RSS date is the GDELT observation time, not a publisher timestamp.
  return parseDiscovery(readArticleList(xml), now, Date.parse);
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


function preferredArticle(link) {
  if (!link) return null;
  const host = link.hostname.replace(/^www\./, "");
  return preferredPublishers.find(publisher => publisher.hosts.includes(host) && publisher.path.test(link.pathname));
}

export function isGdeltPublisher(value) {
  return [gdeltSource, ...preferredPublishers].some(({ id, name }) => [id, name.toLowerCase()].includes(value));
}

export function isGdeltArticle(item) {
  const link = canonicalArticleUrl(item.sourceUrl);
  const publisher = preferredArticle(link);
  return Boolean(publisher && item.id.startsWith("gdelt:" + publisher.id + ":") &&
    item.source === publisher.name && item.discoverySourceUrl === discoverySourceUrl);
}

function preferredArticles(articles, now) {
  return articles.flatMap(article => {
    const link = canonicalArticleUrl(article.url);
    const publisher = preferredArticle(link);
    const title = article.title?.trim().slice(0, 400);
    const observedAt = Date.parse(article.seendate);
    if (!publisher || link.href.length > 600 || !title || !Number.isFinite(observedAt) || observedAt <= 0 ||
        observedAt > now || observedAt < now - discoveryWindow) return [];
    const canonicalPath = link.pathname;
    // These article routes carry the article identity in the path.
    link.search = "";
    return [{ id: "gdelt:" + publisher.id + ":" + canonicalPath, source: publisher.name, sourceUrl: link.href,
      title, publishedAt: null, observedAt, retrievedAt: now, discoverySourceUrl,
      attributionNote: "Discovered via GDELT", summary: null, category: null, sourceCategory: "", instruments: [] }];
  });
}

export function parseArticleList(xml, now) {
  return preferredArticles(readArticleList(xml), now);
}

export async function loadArticleArchive(at, now) {
  const stamp = new Date(at).toISOString().slice(0, 16).replace(/\D/g, "") + "00";
  const response = await fetch(new URL(stamp + ".gal.json.gz", mirrorUrl),
    { signal: AbortSignal.timeout(6500), redirect: "manual" });
  if (!response.ok || !response.body) return [];
  const length = Number(response.headers.get("Content-Length"));
  if (length > 2 * 1024 * 1024) return [];
  const compressed = new Uint8Array(await response.arrayBuffer());
  if (compressed.length > 2 * 1024 * 1024 || compressed[0] !== 0x1f || compressed[1] !== 0x8b) return [];
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
  const data = await readFeed(new Response(stream), "utf-8", 12 * 1024 * 1024);
  const articles = [];
  for (const line of data.split("\n")) {
    if (!/https:\/\/(?:www\.)?(?:apnews\.com|reuters\.com|bloomberg\.com|cnbc\.com|bbc\.(?:com|co\.uk)|ft\.com|theguardian\.com|dw\.com)\//i.test(line)) continue;
    try {
      const item = JSON.parse(line);
      articles.push({ url: item.url, title: item.title, seendate: new Date(at).toISOString() });
    } catch {
      // Ignore malformed rows in an otherwise usable archive.
    }
  }
  return preferredArticles(articles, now);
}

export async function loadArticleList(previous, now = Date.now()) {
  const headers = {};
  if (previous.etag) headers["If-None-Match"] = previous.etag;
  if (previous.lastModified) headers["If-Modified-Since"] = previous.lastModified;
  const response = await fetch(mirrorUrl, { headers, redirect: "manual", signal: AbortSignal.timeout(6500) });
  const status = response.status;
  const modified = Date.parse(response.headers.get("Last-Modified") ?? previous.lastModified);
  const fresh = !Number.isFinite(modified) || now - modified <= 15 * 60_000;
  if (status === 304 && previous.retrievedAt != null && fresh) return { status, available: true };
  if (!response.ok) {
    return { status, available: false, retryAt: retryAt(response.headers.get("Retry-After"), now) };
  }
  const items = parseArticleList(await readFeed(response, "utf-8", 4 * 1024 * 1024), now);
  return { status, available: fresh, items,
    etag: response.headers.get("ETag"), lastModified: response.headers.get("Last-Modified") };
}

export function articleListSnapshot(state = {}, now = Date.now()) {
  const items = (state.items ?? []).filter(item => item.observedAt >= now - discoveryWindow);
  const available = state.available && now - state.checkedAt <= 15 * 60_000;
  return { source: gdeltSource.name, state: available ? "available" : items.length ? "partial" : "unavailable",
    retrievedAt: state.retrievedAt ?? null, items, sources: [{ ...gdeltSource,
      state: available ? "available" : "unavailable",
      ...(!available && items.length && { retainedAt: state.retrievedAt }),
      ...(state.checkedAt != null && { delivery: [{ checkedAt: state.checkedAt,
        httpStatus: state.httpStatus ?? null, eligible: state.eligible ?? null, accepted: items.length }] }),
    }] };
}
