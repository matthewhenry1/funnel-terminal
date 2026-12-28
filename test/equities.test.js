import assert from "node:assert/strict";
import { test } from "node:test";
import { equityReferenceIds, equityReferenceSource, goldReferenceSource, queryEquityReferences } from "../src/market/equities.js";

const now = 1_800_000_000_000;
const scale = 100_000_000n;
const phase = 4n << 64n;
const word = value => BigInt(value).toString(16).padStart(64, "0");
const sample = (round, price, secondsOld) => {
  const at = BigInt(now / 1000 - secondsOld);
  return "0x" + [round, BigInt(price) * scale, at, at, round].map(word).join("");
};

test("BNB references cover all exact stocks and gold, preserving actual rounds and units", async t => {
  assert.deepEqual(equityReferenceIds, ["SPY", "QQQ", "AAPL", "AMZN", "GOOGL", "META", "MSFT", "NVDA", "TSLA", "XAU"]);
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const requests = JSON.parse(options.body);
    if (requests.length > 18 && requests.some(request => /:\d+$/.test(request.id))) {
      return new Response(null, { status: 413 });
    }
    return Response.json(requests.map(({ id }) => {
      if (id === "MSFT") return { id, error: { message: "unavailable" } };
      if (id === "AAPL:1" && url.includes("publicnode")) return { id, error: { message: "rate limited" } };
      let result = id.endsWith(":decimals") ? "0x" + word(8) : sample(phase + 5n, 200, id === "XAU" ? 1500 : 1);
      if (id.endsWith(":1")) result = sample(phase + 4n, 160, 2000);
      if (id.endsWith(":2")) result = sample(phase + 3n, 152, 2050);
      if (id.endsWith(":3")) result = sample(phase + 2n, 150, 4000);
      return { id, result };
    }).reverse());
  });
  const quotes = await queryEquityReferences();
  const byId = Object.fromEntries(quotes.map(quote => [quote.id, quote]));
  assert.equal(byId.AAPL.source, equityReferenceSource);
  assert.equal(byId.AAPL.change, 25);
  assert.equal(byId.AAPL.comparison, "Last oracle price move");
  assert.equal(byId.AAPL.observation.observedAt, now - 1000);
  assert.equal(byId.AAPL.reference.chainId, 56);
  assert.deepEqual(byId.AAPL.points.map(point => point.value), [150, 152, 160, 200]);
  for (const id of ["SPY", "QQQ"]) {
    assert.equal(byId[id].unit, "USD");
    assert.equal(byId[id].change, 25);
    assert.equal(byId[id].comparison, "Last oracle price move");
  }
  assert.equal(byId.XAU.source, goldReferenceSource);
  assert.equal(byId.XAU.unit, "USD/oz");
  assert.equal(byId.XAU.observation.isStale, true);
  assert.equal(byId.MSFT.state, "unavailable");
});

test("reference source falls back for an unavailable RPC and keeps latest when history fails", async t => {
  t.mock.method(Date, "now", () => now);
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.includes("publicnode")) return new Response(null, { status: 503 });
    const requests = JSON.parse(options.body);
    if (requests.some(request => request.id.endsWith(":1"))) return new Response(null, { status: 429 });
    return Response.json(requests.map(({ id }) => ({
      id, result: id.endsWith(":decimals") ? "0x" + word(8) : sample(phase + 5n, 200, 2),
    })));
  });
  const [quote] = await queryEquityReferences(["SPY"]);
  assert.equal(fetch.mock.callCount(), 4);
  assert.equal(quote.state, "available");
  assert.equal(quote.change, null);
  assert.deepEqual(quote.points, [{ at: now - 2000, value: 200 }]);
});

test("listed equity compares the last verified move through holiday heartbeat updates", async t => {
  t.mock.method(Date, "now", () => now);
  const round = phase + 50n;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const requests = JSON.parse(options.body);
    return Response.json(requests.map(({ id }) => {
      if (id.endsWith(":decimals")) return { id, result: "0x" + word(8) };
      const offset = Number(id.split(":")[1] ?? 0);
      // Data has three repeat rounds after the value change. The prior price is
      // in a deeper round and must still be adjacent to the move itself.
      const result = sample(round - BigInt(offset), offset >= 4 ? 200 : 205, 600 + offset * 86_400);
      return { id, result };
    }));
  });
  const [quote] = await queryEquityReferences(["TSLA"]);
  assert.equal(quote.observation.observedAt, now - 600_000);
  assert.equal(quote.value, 205);
  assert.ok(Math.abs(quote.change - 2.5) < 1e-10);
  assert.deepEqual(quote.comparisonWindow, {
    from: now - (600 + 4 * 86_400) * 1000,
    to: now - (600 + 3 * 86_400) * 1000,
  });
});
