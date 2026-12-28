import { SaxesParser } from "saxes";
import { wireChannel } from "./wire-channels.js";

const maxItems = 30;
const hnApi = "https://hacker-news.firebaseio.com/v0";
const hnRetention = 6 * 60 * 60_000;
const globalVoicesLicense = { name: "CC BY 3.0", url: "https://creativecommons.org/licenses/by/3.0/" };
const fields = new Map([
  ["published", "pubDate"], ["a10:updated", "updated"], ["title", "title"], ["link", "link"], ["description", "description"],
  ["category", "categories"], ["pubDate", "pubDate"], ["guid", "guid"], ["comments", "comments"],
  ["source", "source"], ["copyright", "copyright"], ["license", "license"],
  ["dc:creator", "author"], ["content:encoded", "body"],
]);
const entities = { amp: "&", apos: "'", gt: ">", lt: "<", quot: '"', nbsp: " " };

function plainText(input = "") {
  return input
    .replace(/&(#x[\da-f]+|#\d+|amp|apos|gt|lt|quot|nbsp);/gi, (match, entity) => {
      if (!entity.startsWith("#")) return entities[entity.toLowerCase()] ?? match;
      const number = entity.slice(1).toLowerCase();
      const codePoint = number.startsWith("x") ? Number.parseInt(number.slice(1), 16) : Number(number);
      return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : " ";
    })
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function itemFromEntry(entry, publisher) {
  const link = URL.parse((publisher.referenceField === "comments" ? entry.comments : entry.link)?.trim() ?? "");
  const publishedAt = Date.parse(entry.pubDate ?? "");
  const updatedAt = publisher.useUpdated ? Date.parse(entry.updated ?? "") : NaN;
  const title = plainText(entry.title);
  if (link?.origin !== publisher.origin || !publisher.path.test(link.pathname) ||
    (!Number.isFinite(publishedAt) && !Number.isFinite(updatedAt)) || !title) return null;

  const rights = publisher.rights?.(entry, link);
  if (rights === null) return null;
  const queryId = publisher.queryId ? link.searchParams.get("id") : null;
  if (publisher.queryId && !/^\d+$/.test(queryId ?? "")) return null;

  const description = publisher.headlinesOnly ? "" : plainText(entry.description)
    .replace(/\s*The post .+ appeared first on .+\.?$/i, "").trim();
  const sourceCategories = [...new Set(entry.categories.map(category => plainText(category)).filter(Boolean))];
  const sourceUrl = link.origin + link.pathname + (queryId ? "?id=" + queryId : "");
  const original = publisher.id === "hn" ? URL.parse(entry.link?.trim() ?? "") : null;
  return {
    id: publisher.id + ":" + (rights?.itemId ?? queryId ?? link.pathname.split("/").filter(Boolean).at(-1).replace(/\.htm$/, "")),
    source: publisher.name, sourceUrl, publishedAt: Number.isFinite(publishedAt) ? publishedAt : null,
    observedAt: Number.isFinite(updatedAt) ? updatedAt : null,
    category: publisher.category, sourceCategory: sourceCategories[0] ?? "",
    title, summary: description && description !== title ? description : null, instruments: [],
    ...(original?.protocol === "https:" && !original.username && !original.password &&
      original.href !== sourceUrl ? { originalUrl: original.href } : {}),
    ...(rights?.metadata ?? {}),
    ...(sourceCategories.length > 1 ? { sourceCategories } : {}),
  };
}

function globalVoicesRights(entry, link) {
  // Global Voices generally licenses original work as CC BY 3.0. Feed entries
  // can also be supplied under a partner agreement. Require the feed's
  // first-party identifiers and exclude explicitly marked outside content.
  const author = plainText(entry.author);
  const guid = URL.parse(entry.guid?.trim() ?? "");
  const itemId = guid?.searchParams.get("p");
  const originalTag = entry.body?.match(
    /<p class=["']originally-published["']>\s*<small>Originally published on\s*<a href=["']([^"']+)["']/i,
  );
  const originalUrl = URL.parse(originalTag?.[1] ?? "");
  if (!author || guid?.origin !== link.origin || !/^\d+$/.test(itemId ?? "") ||
    originalUrl?.origin !== link.origin || originalUrl?.pathname !== link.pathname ||
    entry.source || entry.hasSourceUrl || entry.copyright || entry.license) return null;

  const notices = plainText(entry.body) + " " + plainText(entry.description);
  if (/\b(?:republish(?:ed|ing)?|all rights reserved|content[- ](?:sharing|partnership) agreement|used with permission|reproduced with permission)\b/i.test(notices)) {
    return null;
  }

  return {
    itemId,
    metadata: { author, license: globalVoicesLicense, attributionNote: "Publisher excerpt in plain text" },
  };
}

const publishers = [
  {
    id: "fed", name: "Federal Reserve Board", origin: "https://www.federalreserve.gov",
    feeds: ["https://www.federalreserve.gov/feeds/press_monetary.xml"], limit: 8,
    path: /^\/newsevents\/pressreleases\/monetary[a-z0-9]+\.htm$/i, category: "Markets",
  },
  {
    id: "bea", name: "U.S. Bureau of Economic Analysis", origin: "https://www.bea.gov",
    feeds: ["https://apps.bea.gov/rss/rss.xml"],
    path: /^\/news\/\d{4}\/[a-z0-9-]+\/?$/i, category: "Markets",
  },
  {
    id: "whitehouse", name: "The White House", origin: "https://www.whitehouse.gov",
    feeds: ["https://www.whitehouse.gov/briefings-statements/feed/"], limit: 8,
    path: /^\/briefings-statements\/\d{4}\/\d{2}\/[a-z0-9-]+\/?$/i, category: null,
    rights: (entry, link) => entry.hasSourceUrl || entry.source || entry.copyright || entry.license
      ? null : { itemId: link.pathname },
  },
  {
    id: "gv", name: "Global Voices", origin: "https://globalvoices.org",
    feeds: [
      "https://globalvoices.org/feed/",
      "https://globalvoices.org/-/world/middle-east-north-africa/feed/",
    ],
    path: /^\/\d{4}\/\d{2}\/\d{2}\/[^/]+\/$/, category: null, rights: globalVoicesRights,
  },
  {
    id: "council", name: "Council of the EU", origin: "https://www.consilium.europa.eu",
    feeds: ["https://www.consilium.europa.eu/en/rss/pressreleases.ashx"],
    path: /^\/en\/press\/press-releases\/\d{4}\/\d{2}\/\d{2}\/[^/]+\/?$/,
    category: null, limit: 8, headlinesOnly: true, useUpdated: true,
    rights: entry => {
      const subjects = entry.categories.join(" ");
      const title = plainText(entry.title);
      return /\b(sanctions?|restrictive measures|trade|energy|foreign affairs|ukraine|middle east)\b/i
        .test(subjects + " " + title) ? undefined : null;
    },
  },
  {
    id: "hn", name: "Hacker News", origin: "https://news.ycombinator.com",
    feeds: ["https://news.ycombinator.com/rss"], path: /^\/item$/, limit: 8,
    referenceField: "comments", queryId: true, headlinesOnly: true, category: null,
  },
  {
    id: "bls", name: "U.S. Bureau of Labor Statistics", origin: "https://www.bls.gov",
    feeds: ["https://www.bls.gov/feed/cpi.rss", "https://www.bls.gov/feed/empsit.rss"],
    path: /^\/news\.release\/archives\/(?:cpi|empsit)_\d{8}\.htm$/i, category: "Markets",
    atom: true, headlinesOnly: true, limit: 8,
  },
  {
    id: "eia", name: "U.S. Energy Information Administration", origin: "https://www.eia.gov",
    feeds: ["https://www.eia.gov/rss/todayinenergy.xml"], path: /^\/todayinenergy\/detail\.php$/i,
    queryId: true, limit: 6, category: null, encoding: "iso-8859-1",
  },
];

function orderedItems(items) {
  const unique = new Map();
  for (const item of items) if (!unique.has(item.id)) unique.set(item.id, item);
  return [...unique.values()]
    .sort((a, b) => (b.publishedAt ?? b.observedAt ?? 0) - (a.publishedAt ?? a.observedAt ?? 0) || a.id.localeCompare(b.id))
    .slice(0, maxItems);
}

function parseRss(xml, publisher) {
  const parser = new SaxesParser();
  const stack = [];
  const items = new Map();
  let entry;
  let fieldText = "";
  let validRoot = false;
  const depth = publisher.atom ? 2 : 3;

  parser.on("doctype", () => { throw new Error("Unexpected document type in RSS"); });
  parser.on("opentag", ({ name, attributes }) => {
    stack.push(name);
    if (stack.length === 1) validRoot = name === (publisher.atom ? "feed" : "rss");
    if (validRoot && stack.length === depth &&
        (publisher.atom ? name === "entry" : stack[1] === "channel" && name === "item")) entry = { categories: [] };
    if (entry && stack.length === depth + 1) {
      fieldText = "";
      if (publisher.atom && name === "link" && (!attributes.rel || attributes.rel === "alternate")) {
        fieldText = attributes.href ?? "";
      }
      if (name === "source" && attributes.url) entry.hasSourceUrl = true;
    }
  });
  const append = value => {
    if (entry && fields.has(stack[depth])) fieldText += value;
  };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    if (stack.length === depth + 1 && entry) {
      const field = fields.get(stack[depth]);
      if (field === "categories") entry.categories.push(fieldText);
      else if (field && fieldText) entry[field] = fieldText;
    }
    if (stack.length === depth && entry) {
      const item = itemFromEntry(entry, publisher);
      if (item && !items.has(item.id)) items.set(item.id, item);
      entry = undefined;
    }
    stack.pop();
  });
  parser.write(xml).close();
  if (!validRoot) throw new Error("Unexpected news feed format");
  return orderedItems([...items.values()]);
}

export function parseOfficialWire(xml) {
  return parseRss(xml, publishers[0]);
}

export async function readFeed(response, encoding = "utf-8", maxBytes = 512 * 1024) {
  if (!response.ok || !response.body) throw new Error("News RSS HTTP " + response.status);
  if (Number(response.headers.get("Content-Length")) > maxBytes) {
    await response.body.cancel();
    throw new Error("News feed exceeds size limit");
  }

  const reader = response.body.getReader();
  const decoder = encoding === "iso-8859-1" ? null : new TextDecoder();
  let size = 0;
  let xml = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return xml + (decoder?.decode() ?? "");
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("News feed exceeds size limit");
      }
      if (decoder) xml += decoder.decode(value, { stream: true });
      else for (const byte of value) xml += String.fromCharCode(byte);
    }
  } finally {
    reader.releaseLock();
  }
}

async function queryPublisher(publisher) {
  const feeds = await Promise.allSettled(publisher.feeds.map(async feed => {
    const response = await fetch(feed, {
      headers: {
        Accept: "application/atom+xml, application/rss+xml, application/xml, text/xml",
        "User-Agent": "Funnel Terminal research (+https://terminal.matthewhenry.dev)",
      },
      signal: AbortSignal.timeout(5000),
    });
    return parseRss(await readFeed(response, publisher.encoding), publisher);
  }));
  const available = feeds.filter(feed => feed.status === "fulfilled");
  const items = available.flatMap(feed => feed.value);
  if (publisher.id === "hn" && !items.length) {
    const fallback = await queryHackerNewsApi(publisher).catch(() => null);
    // A real but empty RSS document is still an available feed.
    if (fallback !== null) return { id: publisher.id, name: publisher.name, state: "available", items: fallback };
  }
  return {
    id: publisher.id, name: publisher.name, state: available.length ? "available" : "unavailable",
    items: orderedItems(items).slice(0, publisher.limit ?? maxItems),
  };
}

async function hnJson(path) {
  const response = await fetch(hnApi + path, {
    headers: { Accept: "application/json" }, signal: AbortSignal.timeout(3000),
  });
  return JSON.parse(await readFeed(response, "utf-8", 64 * 1024));
}

async function queryHackerNewsApi(publisher) {
  const ids = await hnJson("/topstories.json");
  if (!Array.isArray(ids)) throw new Error("Invalid Hacker News story list");
  const candidates = [...new Set(ids.slice(0, 20).filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, 12);
  const stories = [];
  let fetched = 0;
  const now = Date.now();
  for (let offset = 0; offset < candidates.length && stories.length < publisher.limit; offset += 4) {
    const batch = await Promise.all(candidates.slice(offset, offset + 4).map(async id => {
      const item = await hnJson("/item/" + id + ".json").catch(() => undefined);
      if (item === undefined) return null;
      fetched += 1;
      if (item?.id !== id || item.type !== "story" || item.dead || item.deleted ||
          typeof item.title !== "string" || !Number.isSafeInteger(item.time) || item.time <= 0 || item.time * 1000 > now) return null;
      return itemFromEntry({
        title: item.title, pubDate: new Date(item.time * 1000).toISOString(), categories: [],
        comments: publisher.origin + "/item?id=" + id, link: typeof item.url === "string" ? item.url : undefined,
      }, publisher);
    }));
    stories.push(...batch.filter(Boolean));
  }
  if (!fetched && ids.length) throw new Error("Hacker News stories unavailable");
  return orderedItems(stories).slice(0, publisher.limit);
}

export async function queryOfficialWire(previous) {
  const results = await Promise.all(publishers.map(queryPublisher));
  const now = Date.now();
  const tech = results.find(result => result.id === "hn");
  const previousHn = previous?.sources?.find(source => source.id === "hn");
  const retainedAt = previousHn?.retainedAt ?? (previousHn?.state === "available" ? previous.retrievedAt : undefined);
  if (tech.state === "unavailable" && retainedAt != null && now - retainedAt < hnRetention) {
    const retained = previous.items.filter(item => item.id.startsWith("hn:"));
    if (retained.length) {
      tech.items = retained;
      tech.retainedAt = retainedAt;
    }
  }
  return {
    source: "Publisher feeds",
    state: results.some(result => result.state === "available") ? "available" : "unavailable",
    retrievedAt: now,
    sources: results.map(({ id, name, state, retainedAt }) => ({ id, name, state, ...(retainedAt !== undefined && { retainedAt }) })),
    items: ["markets", "tech", "world"].flatMap(channel =>
      orderedItems(results.filter(result => wireChannel(result.id) === channel).flatMap(result => result.items)))
      .sort((a, b) => (b.publishedAt ?? b.observedAt ?? 0) - (a.publishedAt ?? a.observedAt ?? 0) || a.id.localeCompare(b.id)),
  };
}
