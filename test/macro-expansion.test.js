import assert from "node:assert/strict";
import { test } from "node:test";
import { treasuryQuotes } from "../src/market/treasury.js";
import { oilQuotes } from "../src/market/macro.js";
import { parseFedCalendar, parseFedMeetings, parseReleaseCalendar } from "../src/market/macro-releases.js";
import { parseBlsFacts, queryPublisherFacts, reconcileEconomicFacts } from "../src/market/macro-facts.js";
import { createQueries } from "../src/mcp/queries.js";
import { overview as overviewSchema } from "../src/mcp/contracts.js";

test("one Treasury fetch supplies the tenors and date-matched spreads", async t => {
  const now = Date.UTC(2026, 11, 27);
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response([
    "Date,3 Mo,2 Yr,3 Yr,5 Yr,10 Yr,30 Yr",
    "12/24/2026,4.46,,4.85,4.86,5.04,5.43",
    "12/23/2026,4.46,4.86,4.86,4.87,5.03,5.42",
    "12/22/2026,4.46,4.88,4.88,4.89,5.04,5.43",
    "12/28/2026,4.46,4.83,4.89,4.89,5.11,5.47",
  ].join("\n")));
  const quotes = await treasuryQuotes(now);
  assert.equal(fetch.mock.callCount(), 1);
  const get = id => quotes.find(item => item.id === id);
  assert.equal(get("US5Y").change, -1);
  assert.equal(get("US10Y2Y").value, 17);
  assert.equal(get("US10Y").unit, "%");
  assert.equal(get("US10Y2Y").unit, "bp");
  assert.equal(get("US10Y2Y").observation.observedAt, Date.UTC(2026, 11, 23));
  assert.equal(get("US10Y3M").value, 58);
  assert.equal(get("US10Y3M").change, 1);
});

test("Brent rejects WTI data and can use only its matching mirror", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async url => {
    if (url instanceof URL) {
      assert.equal(url.searchParams.get("id"), "DCOILBRENTEU");
      return new Response("observation_date,DCOILWTICO\n2026-12-22,86.64");
    }
    assert.match(url, /\/brent-daily\.csv$/);
    return new Response("Date,Price\n2026-12-22,93.05");
  });
  const [result] = await oilQuotes(["BRENT"]);
  assert.equal(result.value, 93.05);
  assert.match(result.source, /DataHub$/);
  assert.equal(fetch.mock.callCount(), 2);
});

test("calendar handles DST, unfolded BEA names, cancellations and tentative Fed dates", () => {
  const events = parseReleaseCalendar([
    "BEGIN:VCALENDAR", "BEGIN:VEVENT", "SUMMARY:Employment Situation, December 2026",
    "DTSTART;TZID=America/New_York:20270108T083000", "END:VEVENT", "BEGIN:VEVENT",
    "SUMMARY:Consumer Price Index, June 2027", "DTSTART;TZID=US-Eastern:20270714T083000",
    "END:VEVENT", "BEGIN:VEVENT", "SUMMARY:Consumer Price Index", "DTSTART:20270715T123000Z",
    "STATUS:CANCELLED", "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n"), "bls");
  assert.deepEqual(events.map(event => event.scheduledAt), [Date.UTC(2027, 0, 8, 13, 30), Date.UTC(2027, 6, 14, 12, 30)]);
  const [gdp] = parseReleaseCalendar("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:GDP (Advance Esti\r\n mate)\\, 4th Quarter and Year 2026\r\nDTSTART:20270128T133000Z\r\nEND:VEVENT\r\nEND:VCALENDAR", "bea");
  assert.equal(gdp.referencePeriod, "4th Quarter and Year 2026");
  assert.equal(gdp.kind, "gdp");
  const [meeting] = parseFedMeetings('2027 FOMC Meetings</a><div class="fomc-meeting__month example"><strong>January</strong></div><div class="fomc-meeting__date example">26-27</div>');
  assert.deepEqual([meeting.date, meeting.scheduledAt, meeting.tentative], ["2027-01-27", null, true]);
  const [minutes] = parseFedCalendar({ events: [{ type: "FOMC", title: "FOMC Minutes", month: "2026-12", days: "30", time: "2:00 p.m." }] });
  assert.equal(minutes.scheduledAt, Date.UTC(2026, 11, 30, 19));
});

test("jobs use adjacent months and same-period revisions survive repeated collection", () => {
  const now = Date.UTC(2026, 11, 27);
  const row = (period, value) => ({ year: "2026", period, value: String(value), footnotes: [] });
  const payload = value => ({ status: "REQUEST_SUCCEEDED", Results: { series: [{
    seriesID: "CES0000000001", data: [row("M11", value), row("M10", 150000), row("M08", 149000)],
  }] } });
  const before = parseBlsFacts(payload(150010), now);
  const after = parseBlsFacts(payload(149994), now + 1);
  assert.deepEqual(before.map(item => item.value), [10]);
  const revised = reconcileEconomicFacts(before, after, now + 1);
  assert.equal(revised[0].value, -6);
  assert.deepEqual(revised[0].revision, { previous: 10, observedAt: now + 1 });
  assert.deepEqual(reconcileEconomicFacts(revised, after, now + 2), revised);
});

test("MCP overview includes the allowed daily macro quotes and shared release contract", async t => {
  const now = Date.UTC(2026, 11, 27);
  t.mock.method(globalThis, "fetch", async () => new Response("Date,2 Yr,10 Yr\n12/24/2026,4.85,5.04"));
  const quotes = await treasuryQuotes(now);
  const releases = { state: "available", retrievedAt: now, sources: [], upcoming: [], facts: [] };
  const wire = { source: "Official", state: "available", sources: [], items: [] };
  const query = createQueries({ marketData: async () => ({ simulated: false, quotes, wire, releases }) });
  const data = overviewSchema.parse(await query.overview({ trackedIds: [] }));
  assert.equal(data.quotes.find(item => item.id === "US10Y2Y").value, 19);
  assert.deepEqual(data.releases, releases);
});

test("publisher fallback keeps CPI's monthly basis and extracts the published policy range", async t => {
  const now = Date.UTC(2026, 11, 27);
  const at = Date.UTC(2026, 11, 10);
  const wire = { items: [
    { id: "bls:cpi_12102026", title: "CPI for all items decreases 0.1% in November; gasoline falls",
      sourceUrl: "https://www.bls.gov/news.release/archives/cpi_12102026.htm", source: "BLS", publishedAt: at },
    { id: "fed:monetary20261209a", title: "Federal Reserve issues FOMC statement",
      sourceUrl: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm", source: "Federal Reserve", publishedAt: at - 86_400_000 },
    { id: "bea:personal-income-and-outlays-november-2026", title: "Personal Income and Outlays, November 2026",
      sourceUrl: "https://www.bea.gov/news/2026/personal-income-and-outlays-november-2026", source: "BEA", publishedAt: at },
  ] };
  t.mock.method(globalThis, "fetch", async url => new Response(url.includes("federalreserve")
    ? "<p>The Committee decided to raise the target range for the federal funds rate by 1/4 percentage point to 4 to 4-1/4 percent.</p>"
    : "<p>From the preceding month, the PCE price index increased 0.1 percent. Excluding food and energy, the PCE price index increased 0.2 percent.</p>"));
  const facts = await queryPublisherFacts(wire, now, []);
  assert.deepEqual(facts.map(({ id, value, upper }) => [id, value, upper]),
    [["cpi-mom", -0.1, undefined], ["pce", 0.2, undefined], ["fed-target", 4, 4.25]]);
  assert.equal(facts[0].publishedAt, at);
});
