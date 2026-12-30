import assert from "node:assert/strict";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker from "../src/index.js";
import { classify } from "../scripts/equity-profile-classifier.mjs";
import { annualFinancials, filingPassages } from "../scripts/equity-profile-sec.mjs";
import { createProfileQueries } from "../src/research/profiles.js";
import { publishedProfiles } from "../src/research/profile-contract.js";
import records from "../src/research/published-profiles.json" with { type: "json" };

test("filing classifier omits hidden XBRL and rejects unsupported evidence", async () => {
  const html = '<section><div>Item 1. Business</div><ix:hidden>Hidden machine-only value</ix:hidden>' +
    '<p>Acme buys finished magnets from its supplier for use in manufacturing.</p></section>';
  const { passages } = filingPassages(html, { form: "10-K" });
  assert.equal(passages.length, 1);
  assert.match(passages[0].text, /buys finished magnets/);
  assert.doesNotMatch(passages[0].text, /Hidden/);
  const good = { category: "material", subject: "Magnets", statement: "Acme buys magnets.", status: "reported",
    terms: ["magnets"], passageId: passages[0].id, quote: "Acme buys finished magnets from its supplier" };
  const result = await classify({
    issuer: { instrumentId: "ACME", name: "Acme" }, document: { accession: "0000000001-26-000001" }, passages,
    model: "test-model", apiKey: "test-key", fetcher: async (url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(body.text.format.strict, true);
      assert.equal(body.store, false);
      assert.equal(body.max_output_tokens, 6000);
      return Response.json({ status: "completed", usage: { input_tokens: 120, output_tokens: 40 },
        output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
          claims: [good, { ...good, quote: "Acme has a fixed-price supply agreement" }, good],
        }) }] }] });
    },
  });
  assert.equal(result.claims.length, 1);
  assert.equal(result.claims[0].quote, good.quote);
  assert.equal(result.rejected, 1);
});

test("annual financial observations retain filing provenance and comparable periods", () => {
  const annual = { start: "2024-01-01", end: "2024-12-31", form: "10-K", accn: "0000000001-25-000001",
    filed: "2025-02-01", val: 125 };
  const filings = [annual, { ...annual, form: "10-K/A", filed: "2025-03-01", accn: "0000000001-25-000002", val: 135 },
    { ...annual, form: "10-Q", start: "2024-10-01", val: 400 },
    { ...annual, filed: "2026-01-01", val: 500 }];
  const facts = { cik: 1, facts: { "us-gaap": { Revenues: { units: { USD: filings, EUR: filings } } } } };
  const result = annualFinancials("0000000001", facts, Date.parse("2025-04-01"));
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].value, 135);
  assert.equal(result.observations[0].accession, "0000000001-25-000002");
  assert.equal(result.observations[0].unit, "USD");
});

test("profile history respects accepted revisions and keeps missing coverage explicit", () => {
  const published = publishedProfiles.parse(records);
  const original = { ...published.AAPL[0], sealedAt: 1000 };
  const revision = { ...original, sealedAt: 2000, claims: [] };
  const query = createProfileQueries({ AAPL: [original, revision] }, () => 3000);
  assert.equal(query.get({ instrumentId: "AAPL", asOf: 999 }).reason, "no_revision_at_as_of");
  assert.deepEqual(query.get({ instrumentId: "AAPL", asOf: 1000 }).profile, original);
  assert.deepEqual(query.get({ instrumentId: "AAPL" }).profile, revision);
  assert.equal(query.get({ instrumentId: "TSLA" }).reason, "no_published_profile");
  const latest = query.history({ instrumentId: "AAPL", limit: 1 });
  assert.equal(latest.nextBefore, 2000);
  assert.equal(query.history({ instrumentId: "AAPL", before: latest.nextBefore }).revisions[0].sealedAt, 1000);
  const exposures = query.search({ query: "rare earth", instrumentId: "AAPL", asOf: 1500 });
  assert.ok(exposures.matches.some(item => item.source.role === "counterparty" && item.claim.category === "supplier"));
  assert.equal(query.search({ query: "rare earth", asOf: 2000 }).matches.length, 0);
});

test("browser, MCP tools and resource expose identical retained company research", async t => {
  const origin = "https://terminal.example";
  const fetcher = (url, init) => worker.fetch(new Request(url, init), {}, { waitUntil() {} });
  const client = new Client({ name: "equity-profile-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { fetch: fetcher }));
  t.after(() => client.close());
  const browser = path => fetcher(origin + path);
  for (const [name, args, path] of [
    ["list_company_profiles", {}, "/api/company-profiles"],
    ["get_company_profile", { instrumentId: "aapl" }, "/api/company-profile?instrumentId=aapl"],
    ["list_company_profile_revisions", { instrumentId: "AAPL", limit: 1 }, "/api/company-profile-history?instrumentId=AAPL&limit=1"],
    ["search_company_exposures", { query: "rare earth" }, "/api/company-exposures?query=rare+earth"],
  ]) {
    const response = await browser(path);
    assert.equal(response.status, 200);
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined);
    assert.deepEqual(result.structuredContent, await response.json());
  }
  const uri = "market://companies/AAPL/profile";
  const resources = await client.listResources();
  assert.ok(resources.resources.some(resource => resource.uri === uri));
  const read = await client.readResource({ uri });
  assert.equal(JSON.parse(read.contents[0].text).issuer.cik, "0000320193");
  assert.equal((await browser("/api/company-profile?instrumentId=AAPL&instrumentId=MSFT")).status, 400);
  assert.equal((await fetcher(origin + "/api/company-profiles", { method: "POST" })).status, 405);
});
