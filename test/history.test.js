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
  const empty = await queryMarketHistory("US10Y", "1D", daily, now);
  assert.equal(empty.state, "unavailable");
  assert.deepEqual(empty.points, []);
});

test("unsupported instruments and inherited object keys cannot load arbitrary sources", async () => {
  assert.equal((await queryMarketHistory("untracked", "1D", quote(), now)).state, "unavailable");
  await assert.rejects(queryMarketHistory("TSLA", "__proto__", quote(), now), /Unsupported history range/);
});
