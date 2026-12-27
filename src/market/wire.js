import { SaxesParser } from "saxes";

const source = "Federal Reserve Board";
const feed = "https://www.federalreserve.gov/feeds/press_all.xml";
const maxBytes = 256 * 1024;
const fields = new Set(["title", "link", "description", "category", "pubDate"]);
const entities = { amp: "&", apos: "'", gt: ">", lt: "<", quot: '"', nbsp: " " };

function plainText(input) {
  return input
    .replace(/&(#x[\da-f]+|#\d+|amp|apos|gt|lt|quot|nbsp);/gi, (match, entity) => {
      if (!entity.startsWith("#")) return entities[entity] ?? match;
      const number = entity.slice(1);
      const codePoint = number.startsWith("x") ? Number.parseInt(number.slice(1), 16) : Number(number);
      return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : " ";
    })
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function itemFromRelease(release) {
  const link = URL.parse(release.link?.trim() ?? "");
  const publishedAt = Date.parse(release.pubDate ?? "");
  const title = plainText(release.title ?? "");
  if (link?.origin !== "https://www.federalreserve.gov" ||
    !/^\/newsevents\/pressreleases\/[a-z0-9]+\.htm$/i.test(link.pathname) ||
    !Number.isFinite(publishedAt) || !title) return null;

  const description = plainText(release.description ?? "");
  return {
    id: "fed:" + link.pathname.slice("/newsevents/pressreleases/".length, -4),
    source, sourceUrl: link.origin + link.pathname, publishedAt, observedAt: null,
    category: "Markets", sourceCategory: plainText(release.category ?? ""), title,
    summary: description && description !== title ? description : null, instruments: [],
  };
}

export function parseOfficialWire(xml) {
  const parser = new SaxesParser();
  const stack = [];
  const items = new Map();
  let release;
  let isRss = false;

  parser.on("doctype", () => { throw new Error("Unexpected document type in RSS"); });
  parser.on("opentag", ({ name }) => {
    stack.push(name);
    if (stack.length === 1) isRss = name === "rss";
    if (isRss && stack.length === 3 && stack[1] === "channel" && name === "item") release = {};
  });
  const append = value => {
    const field = stack[3];
    if (release && fields.has(field)) release[field] = (release[field] ?? "") + value;
  };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    if (stack.length === 3 && release) {
      const item = itemFromRelease(release);
      if (item && !items.has(item.id)) items.set(item.id, item);
      release = undefined;
    }
    stack.pop();
  });
  parser.write(xml).close();
  if (!isRss) throw new Error("Unexpected press release feed format");

  return [...items.values()].sort((a, b) => b.publishedAt - a.publishedAt || a.id.localeCompare(b.id)).slice(0, 30);
}

async function readFeed(response) {
  if (!response.ok || !response.body) throw new Error("Federal Reserve RSS HTTP " + response.status);
  if (Number(response.headers.get("Content-Length")) > maxBytes) {
    await response.body.cancel();
    throw new Error("Press release feed exceeds size limit");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let xml = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return xml + decoder.decode();
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("Press release feed exceeds size limit");
      }
      xml += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function queryOfficialWire() {
  try {
    const response = await fetch(feed, {
      headers: { Accept: "application/rss+xml, application/xml, text/xml" },
      signal: AbortSignal.timeout(5000),
    });
    const items = parseOfficialWire(await readFeed(response));
    return { source, state: "available", retrievedAt: Date.now(), items };
  } catch {
    return { source, state: "unavailable", retrievedAt: Date.now(), items: [] };
  }
}
