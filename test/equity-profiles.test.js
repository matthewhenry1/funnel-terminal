import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker from "../src/index.js";
import { classify } from "../src/research/classifier.js";
import { ProfileGeneration } from "../src/events/profile-generation.js";
import { annualFinancials, filingPassages, selectFilings } from "../src/research/sec.js";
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

test("a recent S-1 can seed a profile before the first annual report", () => {
  const recent = {
    form: ["10-Q", "S-1/A", "S-1"], accessionNumber: ["0000000001-26-000003", "0000000001-26-000002", "0000000001-26-000001"],
    acceptanceDateTime: ["2026-10-01T00:00:00Z", "2026-09-01T00:00:00Z", "2026-08-01T00:00:00Z"],
    primaryDocument: ["q.htm", "amendment.htm", "registration.htm"], reportDate: ["2026-09-01", "", ""],
  };
  const selected = selectFilings({ instrumentId: "ACME", cik: "0000000001" },
    { cik: 1, tickers: ["ACME"], name: "Acme", filings: { recent } });
  assert.deepEqual(selected.map(filing => filing.form), ["S-1", "S-1/A", "10-Q"]);
});

test("browser and MCP share one durable generation and preserve reviewed research", async t => {
  const database = new DatabaseSync(":memory:");
  t.after(() => database.close());
  let calls = 0;
  let setAlarmCount = 0;
  let writing;
  const gate = new Promise(resolve => { writing = resolve; });
  const { claims, financials, documents, extraction, cik, gaps } = records.AAPL[0];
  const fixture = { claims, financials, documents, extraction, cik, gaps };
  const storage = {
    sql: { exec(statement, ...args) {
      const prepared = database.prepare(statement);
      if (!prepared.columns().length) {
        prepared.run(...args);
        return { toArray: () => [] };
      }
      return { toArray: () => prepared.all(...args) };
    } },
    async setAlarm() { setAlarmCount++; },
    async deleteAlarm() {},
  };
  const collect = async (issuer, { onModelRequest }) => {
    calls++;
    await onModelRequest();
    if (issuer.instrumentId === "ANT") await gate;
    return structuredClone({ ...fixture, cik: issuer.cik });
  };
  const env = { OPENAI_API_KEY: "fixture", SEC_USER_AGENT: "Test research test@example.test",
    PROFILE_GENERATION: { idFromName: name => name, get: () => ({
      fetch: (url, init) => actor.fetch(new Request(url, init)),
    }) } };
  let actor = new ProfileGeneration({ storage }, env, collect);
  const base = "http://localhost:8932";
  const fetcher = (url, init) => worker.fetch(new Request(url, init), env, { waitUntil() {} });
  const browser = (id, method = "GET") => fetcher(base + "/api/company-profile-generation?instrumentId=" + id, { method });
  const client = new Client({ name: "profile-generation-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp/research", base), { fetch: fetcher }));
  t.after(() => client.close());
  assert.deepEqual((await client.listTools()).tools.map(tool => [tool.name, tool.annotations.readOnlyHint]), [
    ["generate_company_profile", false], ["get_company_profile_generation", true],
  ]);
  assert.equal((await (await browser("ANT")).json()).status, "eligible");
  assert.equal((await (await browser("AAPL", "POST")).json()).status, "published");
  assert.equal(calls, 0);
  assert.equal(setAlarmCount, 0);
  const generate = instrumentId => client.callTool({ name: "generate_company_profile", arguments: { instrumentId } });
  await Promise.all([browser("ANT", "POST"), generate("ANT")]);
  // A distinct issue may be queued by MCP before the browser ever opens it.
  assert.equal((await generate("TSLA")).structuredContent.status, "queued");
  assert.equal((await (await browser("TSLA")).json()).status, "queued");
  const running = actor.alarm();
  assert.equal((await generate("ANT")).structuredContent.status, "running");
  writing();
  await running;
  assert.equal(calls, 1);
  actor = new ProfileGeneration({ storage }, env, collect);
  const status = await client.callTool({ name: "get_company_profile_generation", arguments: { instrumentId: "ANT" } });
  const result = await (await browser("ANT")).json();
  assert.deepEqual(status.structuredContent, result);
  assert.equal(result.status, "draft_ready");
  assert.match(result.draft.gaps.at(-1), /await review/);
  assert.equal((await generate("ANT")).structuredContent.draft.revision, result.draft.revision);
  assert.equal(calls, 1);
  await actor.alarm();
  assert.equal(calls, 2);
  assert.equal((await (await fetcher(base + "/api/company-profile?instrumentId=ANT")).json()).profile, null);

  const hostile = await fetcher(base + "/api/company-profile-generation?instrumentId=AMZN",
    { method: "POST", headers: { Origin: "http://localhost:8000" } });
  assert.equal(hostile.status, 403);
  const token = "temporary-research-test-token-123456789";
  env.EQUITY_PROFILE_GENERATION_TOKEN = token;
  const hosted = "https://terminal.example/api/company-profile-generation?instrumentId=AMZN";
  assert.equal((await fetcher(hosted, { method: "POST" })).status, 401);
  assert.equal((await (await fetcher(hosted, { method: "POST", headers: { Authorization: "Bearer " + token } })).json()).status, "queued");
  database.prepare("UPDATE profile_jobs SET status = 'running', model_started = 1 WHERE instrument_id = 'AMZN'").run();
  await actor.alarm();
  const interrupted = await (await browser("AMZN", "POST")).json();
  assert.equal(interrupted.reason, "interrupted");
  assert.equal(interrupted.canStart, false);
  assert.equal(calls, 2);
});
