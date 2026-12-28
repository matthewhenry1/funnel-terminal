import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOfficialWire, pollWirePublisher, queryOfficialWire, scheduledPublishers, storedWire } from "../src/market/wire.js";
import { MarketCollector } from "../src/events/market-collector.js";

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

test("Wire polling honors validators, backoff, corrections, and retained item provenance", async t => {
  const start = Date.UTC(2026, 11, 23, 22);
  const fed = scheduledPublishers.find(source => source.id === "fed");
  const url = fed.feeds[0];
  const published = "Thu, 10 Dec 2026 19:00:00 GMT";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const n = ++calls;
    if (n > 1) assert.equal(options.headers["If-None-Match"], '"v1"');
    if (n === 2) return new Response(null, { status: 304 });
    if (n === 3) return new Response(null, { status: 429, headers: { "Retry-After": "600" } });
    return new Response(rss(release(latest, n === 1 ? "First headline" : "Corrected headline", published)),
      { headers: { ETag: '"v1"' } });
  });
  const first = await pollWirePublisher(fed, {}, start);
  assert.equal(first[url].items[0].retrievedAt, start);
  assert.equal(await pollWirePublisher(fed, first, start + 60_000), first);
  const validated = await pollWirePublisher(fed, first, start + 300_000);
  assert.deepEqual(validated[url].items, first[url].items);
  const limited = await pollWirePublisher(fed, validated, start + 600_000);
  const retained = storedWire({ fed: limited }, start + 600_000);
  assert.equal(retained.state, "partial");
  assert.equal(retained.sources.find(source => source.id === "fed").retainedAt, start + 300_000);
  assert.equal(await pollWirePublisher(fed, limited, start + 900_000), limited);
  const corrected = await pollWirePublisher(fed, limited, start + 1_200_000);
  assert.equal(corrected[url].items[0].title, "Corrected headline");
  assert.equal(corrected[url].items[0].id, first[url].items[0].id);
  assert.equal(corrected[url].items[0].publishedAt, first[url].items[0].publishedAt);
  assert.equal(corrected[url].items[0].retrievedAt, start);
});

test("cold and expired Wire readers never poll publishers, and concurrent collectors coalesce", async t => {
  const kv = new Map();
  const object = new MarketCollector({ storage: {
    async get(key) { return Array.isArray(key) ? new Map(key.map(k => [k, kv.get(k)])) : kv.get(key); },
    async put(key, value) { kv.set(key, value); },
  } });
  const now = Date.UTC(2026, 11, 23, 22);
  const clock = t.mock.method(Date, "now", () => now);
  let received = 0;
  t.mock.method(globalThis, "fetch", async url => {
    if (url === "https://www.federalreserve.gov/feeds/press_monetary.xml") {
      received++;
      return new Response(rss(release(latest, "FOMC decision", "Thu, 10 Dec 2026 19:00:00 GMT")));
    }
    return new Response(null, { status: 503 });
  });
  const read = path => object.fetch(new Request("https://market-collector/" + path));
  const cold = await Promise.all(Array.from({ length: 20 }, () => read("wire")));
  assert.equal(received, 0);
  assert.equal((await cold[0].json()).state, "unavailable");
  assert.equal((await read("market")).status, 503);
  await Promise.all([read("wire?collect=1"), read("wire?collect=1")]);
  assert.equal(received, 1);
  clock.mock.mockImplementation(() => now + 360_000);
  const snapshots = await Promise.all(Array.from({ length: 20 }, async () => (await read("wire")).json()));
  assert.equal(received, 1);
  assert.ok(snapshots.every(snapshot => snapshot.items[0]?.title === "FOMC decision"));
});

test("official adapters reconcile reopenings, date-only releases and Eurostat product links", async t => {
  const now = Date.UTC(2026, 11, 28, 3);
  const provider = id => scheduledPublishers.find(source => source.id === id);
  t.mock.method(globalThis, "fetch", async url => {
    if (url.includes("/securities/auctioned?") && url.includes("type=Note")) return Response.json([{
      cusip: "91282CRX1", securityTerm: "9-Year 11-Month", originalSecurityTerm: "10-Year",
      announcementDate: "2026-12-03T00:00:00", competitiveAuctionCloseDate: "2026-12-08T00:00:00",
      highYield: "4.977", tips: "No", floatingRate: "No",
    }]);
    if (url.includes("/securities/")) return Response.json([]);
    if (url.startsWith("https://ec.europa.eu/")) return new Response('<feed><entry><title>Annual inflation down to 3.7%</title>' +
      '<published>2026-12-17T10:00:00Z</published><link rel="alternate" href="https://ec.europa.eu/eurostat/product?code=2-17122026-ap"/>' +
      '</entry></feed>');
    return Response.json({ results: [{ title: "Export controls for the Entity List", type: "Rule",
      document_number: "2026-26073", html_url: "https://www.federalregister.gov/documents/2026/12/22/2026-26073/example",
      publication_date: "2026-12-22", effective_on: "2027-01-21" }] });
  });
  const states = Object.fromEntries(await Promise.all(["treasury", "eurostat", "register"].map(async id =>
    [id, await pollWirePublisher(provider(id), {}, now)])));
  const { items } = storedWire(states, now);
  const auction = items.find(item => item.id.startsWith("treasury:result:"));
  assert.equal(auction.publishedAt, null);
  assert.equal(auction.publishedOn, "2026-12-08");
  assert.deepEqual(auction.instruments, ["US10Y"]);
  assert.match(auction.title, /10-year Treasury auction clears at 4.977%/);
  assert.equal(items.find(item => item.id.startsWith("eurostat:")).sourceUrl,
    "https://ec.europa.eu/eurostat/product?code=2-17122026-ap");
  assert.equal(items.find(item => item.id.startsWith("register:")).effectiveOn, "2027-01-21");
});

test("regional publisher accepts verified original reporting and excludes outside authors", async t => {
  const publisher = scheduledPublishers.find(source => source.id === "rfe");
  const root = publisher.origin;
  const link = id => root + "/a/article/" + id + ".html";
  t.mock.method(globalThis, "fetch", async url => {
    if (publisher.feeds.includes(url)) return new Response(rss(["10", "11", "12"].map(id =>
      `<item><title>Headline ${id}</title><link>${link(id)}</link><guid>${link(id)}</guid>
       <pubDate>Sun, 27 Dec 2026 20:00:00 GMT</pubDate></item>`).join("")));
    if (url === link("10")) return new Response(null, { status: 301, headers: { Location: "/a/updated/10.html" } });
    if (url === link("12")) return new Response(null, { status: 301, headers: { Location: "https://example.com/a/article/12.html" } });
    assert.ok(url.startsWith(root + "/a/"));
    const original = url === root + "/a/updated/10.html";
    return new Response('<script type="application/ld+json">' + JSON.stringify({ url, author: {
      url: root + "/author/example/abc", name: original ? "RFE/RL's Balkan Service" : "Reuters",
    } }) + "</script>");
  });
  const now = Date.UTC(2026, 11, 28, 3);
  const result = await pollWirePublisher(publisher, {}, now);
  const { items } = storedWire({ rfe: result }, now);
  assert.deepEqual(items.map(item => item.id), ["rfe:10"]);
  assert.equal(items[0].author, "RFE/RL's Balkan Service");
  assert.equal(items[0].summary, null);
});
