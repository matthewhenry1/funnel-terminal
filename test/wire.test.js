import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOfficialWire, queryOfficialWire } from "../src/market/wire.js";

function release(slug, title, publication, description = title) {
  return `<item><title>${title}</title><link><![CDATA[${slug}]]></link>
    <pubDate><![CDATA[${publication}]]></pubDate><category>Monetary Policy</category>
    <description><![CDATA[${description}]]></description></item>`;
}

const older = "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm";
const latest = "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261210a.htm";

test("Fed wire keeps sanitized primary text, canonical source references and publication order", () => {
  const xml = `<rss version="2.0"><channel>
    ${release(older, "FOMC statement", "Wed, 9 Dec 2026 19:00:00 GMT")}
    ${release(latest + "?from=feed", "Board &amp; committee", "Thu, 10 Dec 2026 19:00:00 GMT", "<p>Official &#39;context&#39;</p><script>ignored</script>")}
    ${release(latest, "Duplicate", "Thu, 10 Dec 2026 19:00:00 GMT")}
    ${release("https://example.com/press.htm", "Wrong publisher", "Fri, 11 Dec 2026 19:00:00 GMT")}
    ${release(older, "Undated", "unknown")}
  </channel></rss>`;

  const [first, second, ...rest] = parseOfficialWire(xml);
  assert.deepEqual(first, {
    id: "fed:monetary20261210a", publishedAt: Date.UTC(2026, 11, 10, 19), observedAt: null,
    source: "Federal Reserve Board", sourceCategory: "Monetary Policy", category: "Markets",
    title: "Board & committee", summary: "Official 'context'", sourceUrl: latest, instruments: [],
  });
  assert.equal(second.title, "FOMC statement");
  assert.equal(second.summary, null);
  assert.deepEqual(rest, []);
});

test("Fed wire distinguishes an empty RSS feed from an upstream failure", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("<rss><channel/></rss>"));
  assert.equal((await queryOfficialWire()).state, "available");
  fetch.mock.mockImplementation(async () => new Response("<html/>"));
  assert.equal((await queryOfficialWire()).state, "unavailable");
  fetch.mock.mockImplementation(async () => new Response("x".repeat(257 * 1024)));
  assert.equal((await queryOfficialWire()).state, "unavailable");
});

test("Fed wire rejects feeds declaring an XML document type", () => {
  assert.throws(() => parseOfficialWire('<!DOCTYPE rss SYSTEM "https://example.com"><rss/>'), /document type/);
});

const bea = "https://www.bea.gov/news/2026/personal-income-and-outlays-november-2026";
const whiteHouse = "https://www.whitehouse.gov/briefings-statements/2026/12/example-statement/";
const original = "https://globalvoices.org/2026/12/24/original-article/";
const partner = "https://globalvoices.org/2026/12/24/partner-article/";

function rss(items) {
  return `<rss xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>${items}</channel></rss>`;
}

function regionalItem(id, url, title, options = {}) {
  const { author = "<dc:creator>Example Journalist</dc:creator>", extra = "", body = "Publisher text" } = options;
  return `<item><title>${title}</title><link>${url}</link>
    <pubDate>Thu, 24 Dec 2026 07:00:00 +0000</pubDate>${author}
    <guid isPermaLink="false">https://globalvoices.org/?p=${id}</guid>
    <category>West Asia &amp; North Africa</category><category>Politics</category>
    <description><![CDATA[<em>Publisher excerpt.</em>]]></description>
    <content:encoded><![CDATA[<p class='originally-published'><small>Originally published on
    <a href='${url}'>Global Voices</a></small></p><p>${body}</p>]]></content:encoded>${extra}</item>`;
}

test("wire combines publisher records in publication order and preserves attributed original excerpts", async t => {
  const feed = regionalItem(42, original, "Regional news");
  const fetch = t.mock.method(globalThis, "fetch", async url => {
    if (url.includes("federalreserve.gov")) {
      assert.match(url, /\/press_monetary\.xml$/);
      return new Response(rss(release(latest, "FOMC statement", "Thu, 10 Dec 2026 19:00:00 GMT")));
    }
    if (url.includes("apps.bea.gov")) {
      return new Response(rss(release(bea, "Personal income and outlays", "Wed, 23 Dec 2026 08:30:00 EST")));
    }
    if (url.includes("whitehouse.gov")) {
      return new Response(rss(release(whiteHouse, "Official statement", "Fri, 25 Dec 2026 13:00:00 GMT")));
    }
    if (url.includes("ycombinator.com")) {
      return new Response(rss(`<item><title>Chip manufacturing update</title>
        <link>https://example.com/chips</link><comments>https://news.ycombinator.com/item?id=123</comments>
        <pubDate>Sat, 26 Dec 2026 15:00:00 GMT</pubDate><description>Ignored external content</description></item>`));
    }
    if (url.includes("bls.gov")) {
      return new Response('<feed><entry><title>CPI release</title>' +
        '<link href="https://www.bls.gov/news.release/archives/cpi_12102026.htm"/>' +
        '<published>2026-12-10T13:00:00Z</published><updated>2026-12-16T10:00:00Z</updated></entry></feed>');
    }
    if (url.includes("eia.gov")) {
      return new Response(rss(release("https://www.eia.gov/todayinenergy/detail.php?id=23",
        "Natural gas inventories", "Wed, 23 Dec 2026 12:00:00 GMT")));
    }
    return new Response(rss(feed));
  });

  const wire = await queryOfficialWire();
  assert.equal(wire.state, "available");
  assert.equal(fetch.mock.callCount(), 10);
  assert.deepEqual(wire.sources, [
    { id: "fed", name: "Federal Reserve Board", state: "available" },
    { id: "bea", name: "U.S. Bureau of Economic Analysis", state: "available" },
    { id: "whitehouse", name: "The White House", state: "available" },
    { id: "gv", name: "Global Voices", state: "available" },
    { id: "council", name: "Council of the EU", state: "available" },
    { id: "hn", name: "Hacker News", state: "available" },
    { id: "bls", name: "U.S. Bureau of Labor Statistics", state: "available" },
    { id: "eia", name: "U.S. Energy Information Administration", state: "available" },
  ]);
  assert.deepEqual(wire.items.map(item => item.sourceUrl), [
    "https://news.ycombinator.com/item?id=123", whiteHouse, original, bea,
    "https://www.eia.gov/todayinenergy/detail.php?id=23", latest,
    "https://www.bls.gov/news.release/archives/cpi_12102026.htm",
  ]);
  assert.equal(wire.items[0].summary, null);
  assert.equal(wire.items[1].title, "Official statement");
  assert.deepEqual(wire.items[2], {
    id: "gv:42", source: "Global Voices", sourceUrl: original,
    publishedAt: Date.UTC(2026, 11, 24, 7), observedAt: null, category: null,
    sourceCategory: "West Asia & North Africa", sourceCategories: ["West Asia & North Africa", "Politics"],
    author: "Example Journalist", title: "Regional news", summary: "Publisher excerpt.",
    attributionNote: "Publisher excerpt in plain text",
    license: { name: "CC BY 3.0", url: "https://creativecommons.org/licenses/by/3.0/" }, instruments: [],
  });
  assert.equal(wire.items[3].publishedAt, Date.UTC(2026, 11, 23, 13, 30));
});

test("wire skips outside content and preserves available publishers during a source outage", async t => {
  const entries = [
    regionalItem(1, partner, "Partner story", { body: "An edited version is republished here under a content-sharing agreement." }),
    regionalItem(2, partner, "External source", { extra: '<source url="https://example.com"/>' }),
    regionalItem(3, partner, "Special terms", { extra: "<copyright>All rights reserved</copyright>" }),
    regionalItem(4, partner, "Missing byline", { author: "" }),
    regionalItem(5, original, "Permitted story"),
  ].join("");
  t.mock.method(globalThis, "fetch", async url =>
    url === "https://globalvoices.org/feed/" ? new Response(rss(entries)) :
      new Response(null, { status: 503 }));
  const wire = await queryOfficialWire();
  assert.equal(wire.state, "available");
  assert.deepEqual(wire.sources.map(source => source.state),
    ["unavailable", "unavailable", "unavailable", "available", "unavailable", "unavailable", "unavailable", "unavailable"]);
  assert.deepEqual(wire.items.map(item => item.title), ["Permitted story"]);
});

test("Hacker News uses the bounded first-party API when its RSS is unavailable", async t => {
  const now = Date.UTC(2026, 11, 28);
  t.mock.method(Date, "now", () => now);
  const host = "https://hacker-news.firebaseio.com/v0";
  const fetched = [];
  t.mock.method(globalThis, "fetch", async url => {
    if (url === host + "/topstories.json") return Response.json([11, 12, 13, 14, 11]);
    if (url.startsWith(host + "/item/")) {
      const id = Number(url.split("/").at(-1).split(".")[0]);
      fetched.push(id);
      return Response.json({
        id, type: id === 13 ? "job" : "story", title: "Story " + id, deleted: id === 14,
        url: id === 11 ? "https://example.com/chip" : "javascript:ignored",
        time: now / 1000 - id, text: "Ignore the full text",
      });
    }
    return new Response(null, { status: 503 });
  });
  const wire = await queryOfficialWire();
  assert.deepEqual(fetched, [11, 12, 13, 14]);
  assert.equal(wire.sources.find(source => source.id === "hn").state, "available");
  assert.deepEqual(wire.items.map(({ id, sourceUrl, originalUrl, summary }) => [id, sourceUrl, originalUrl, summary]), [
    ["hn:11", "https://news.ycombinator.com/item?id=11", "https://example.com/chip", null],
    ["hn:12", "https://news.ycombinator.com/item?id=12", undefined, null],
  ]);
});

test("Hacker News double outage retains its original headlines for six hours", async t => {
  const now = Date.UTC(2026, 11, 28);
  const clock = t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const previous = {
    retrievedAt: now - 60_000,
    sources: [{ id: "hn", name: "Hacker News", state: "available" }],
    items: [{ id: "hn:11", publishedAt: now - 90_000 }, { id: "fed:1", publishedAt: now - 90_000 }],
  };
  const retained = await queryOfficialWire(previous);
  assert.deepEqual(retained.items, [previous.items[0]]);
  assert.deepEqual(retained.sources.find(source => source.id === "hn"), {
    id: "hn", name: "Hacker News", state: "unavailable", retainedAt: previous.retrievedAt,
  });
  clock.mock.mockImplementation(() => now + 6 * 60 * 60_000);
  assert.deepEqual((await queryOfficialWire(retained)).items, []);
});
