import assert from "node:assert/strict";
import test from "node:test";
import { historyRanges, queryMarketHistory } from "../src/market/history.js";

const now = Date.UTC(2026, 11, 27, 20);
const hour = 3_600_000;
const phaseStart = 5n << 64n;
const latestRound = phaseStart + 120n;

function word(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function quote() {
  return {
    id: "TSLA", state: "available", unit: "USD", source: "Test oracle", value: 393.52,
    observation: { freshness: "delayed", observedAt: now },
    reference: { chainId: 56, contract: "0x" + "a".repeat(40), roundId: String(latestRound) },
    points: [{ at: now, value: 393.52 }],
  };
}

test("historical ranges retrieve only on-chain observations and bound RPC batch size", async t => {
  const batches = [];
  const actual = new Map(quote().points.map(point => [point.at, point.value]));
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const requests = JSON.parse(options.body);
    batches.push(requests);
    return Response.json(requests.map(request => {
      if (request.id === "decimals") return { id: request.id, result: "0x" + word(2) };
      const round = BigInt("0x" + request.params[0].data.slice(10));
      assert.ok(round > phaseStart && round < latestRound);
      const offset = Number(latestRound - round);
      const at = now - (offset * 7 + offset % 3) * hour;
      const cents = 39_352 - offset;
      actual.set(at, cents / 100);
      return { id: request.id, result: "0x" + [round, cents, 0, at / 1000, round].map(word).join("") };
    }).reverse());
  });

  const history = await queryMarketHistory("TSLA", "1M", quote(), now);
  assert.equal(history.state, "available");
  assert.equal(history.kind, "oracle");
  assert.equal(history.unit, "USD");
  assert.equal(history.coverage.requestedFrom, now - historyRanges["1M"]);
  assert.equal(history.coverage.observedTo, now);
  assert.ok(history.points.length > 8);
  assert.ok(history.points.every(({ at, value }, index, points) =>
    at >= history.coverage.requestedFrom && actual.get(at) === value && (!index || at > points[index - 1].at)));
  assert.equal(batches.length, 2);
  assert.ok(batches.every(batch => batch.length <= 20));
});

test("provider loss retains original observations and reports partial coverage", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 503 }));
  const history = await queryMarketHistory("TSLA", "1W", quote(), now);
  assert.equal(history.state, "partial");
  assert.deepEqual(history.points, quote().points);
  assert.equal(history.coverage.observedFrom, now);
});

test("All oracle history includes the first valid round of the active phase and reports the bounded basis", async t => {
  const queried = new Set();
  t.mock.method(globalThis, "fetch", async (_url, options) => Response.json(JSON.parse(options.body).map(request => {
    if (request.id === "decimals") return { id: request.id, result: "0x" + word(2) };
    const round = BigInt(request.id);
    queried.add(round);
    const offset = Number(latestRound - round);
    const at = now - offset * 10 * hour;
    return { id: request.id, result: "0x" + [round, 39000 - offset, 0, at / 1000, round].map(word).join("") };
  })));
  const history = await queryMarketHistory("TSLA", "ALL", quote(), now);
  assert.equal(history.state, "partial");
  assert.equal(history.coverage.requestedFrom, null);
  assert.equal(history.coverage.observedFrom, now - 1190 * hour);
  assert.ok(queried.has(phaseStart + 1n));
  assert.ok(queried.size <= 39);
  assert.ok([...queried].every(round => round > phaseStart && round < latestRound));
});

test("Treasury All reconciles the published archive's two-digit dates with annual releases", async t => {
  const urls = [];
  t.mock.method(globalThis, "fetch", async url => {
    urls.push(String(url));
    const rows = String(url).endsWith("yield-curve-rates-1990-2024.csv") ? "1/2/90,7.94\n12/31/24,4.58" :
      String(url).includes("/2025/") ? "12/31/2025,4.18\n2/31/2025,7.99" : "12/24/2026,4.11";
    return new Response("Date,10 Yr\n" + rows);
  });
  const history = await queryMarketHistory("US10Y", "ALL", undefined, now);
  assert.equal(history.state, "available");
  assert.equal(history.kind, "daily");
  assert.deepEqual(history.points, [
    { at: Date.UTC(1990, 0, 2), value: 7.94 },
    { at: Date.UTC(2024, 11, 31), value: 4.58 },
    { at: Date.UTC(2025, 11, 31), value: 4.18 },
    { at: Date.UTC(2026, 11, 24), value: 4.11 },
  ]);
  assert.equal(urls.length, 3);
});

test("WTI All requests uncropped daily history and preserves observed extrema when sampled", async t => {
  const first = Date.UTC(1986, 0, 2);
  const middle = Array.from({ length: 700 }, (_, index) => {
    const timestamp = Date.UTC(2020, 0, index + 1);
    const value = index === 125 ? -36.98 : index === 126 ? 125.22 : 68;
    return [timestamp, value];
  });
  const last = Date.UTC(2026, 11, 22);
  const observations = new Map([[first, 25.56], ...middle, [last, 85]]);
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.hostname, "fred.stlouisfed.org");
    assert.equal(url.searchParams.has("cosd"), false);
    return new Response("observation_date,DCOILWTICO\n" + [...observations].map(([at, value]) =>
      new Date(at).toISOString().slice(0, 10) + "," + value).join("\n"));
  });
  const history = await queryMarketHistory("WTI", "ALL", undefined, now);
  assert.equal(history.state, "available");
  assert.ok(history.points.length <= 560);
  assert.equal(history.coverage.observedFrom, first);
  assert.equal(history.coverage.observedTo, last);
  assert.ok(history.points.every(({ at, value }) => observations.get(at) === value));
  assert.ok(history.points.some(({ value }) => value === -36.98));
  assert.ok(history.points.some(({ value }) => value === 125.22));
});

test("published daily observations keep original timestamps and preserve missing dates", async () => {
  const daily = {
    id: "US10Y", state: "available", source: "U.S. Treasury",
    observation: { freshness: "daily" },
    points: [
      { at: now - 8 * 24 * hour, value: 4.1 },
      { at: now - 6 * 24 * hour, value: 4.09 },
      { at: now - 3 * 24 * hour, value: 4.12 },
    ],
  };
  const history = await queryMarketHistory("US10Y", "1W", daily, now);
  assert.equal(history.kind, "daily");
  assert.equal(history.unit, "%");
  assert.equal(history.state, "available");
  assert.deepEqual(history.points, daily.points.slice(1));
  assert.equal(history.coverage.observedTo, now - 3 * 24 * hour);
  const latestSession = await queryMarketHistory("US10Y", "1D", daily, now);
  const latest = daily.points.at(-1);
  assert.equal(latestSession.state, "available");
  assert.deepEqual(latestSession.points, [latest]);
  assert.equal(latestSession.coverage.requestedFrom, latest.at);
  assert.equal(latestSession.coverage.requestedTo, latest.at + 24 * hour - 1);
});

test("unsupported instruments and inherited object keys cannot load arbitrary sources", async () => {
  assert.equal((await queryMarketHistory("untracked", "1D", quote(), now)).state, "unavailable");
  await assert.rejects(queryMarketHistory("TSLA", "__proto__", quote(), now), /Unsupported history range/);
});
