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
