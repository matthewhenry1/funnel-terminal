import assert from "node:assert/strict";
import test from "node:test";
import { cryptoIds, cryptoSource, queryCryptoQuotes } from "../src/market/crypto.js";

const phaseStart = 1n << 64n;
const nowSeconds = Math.floor(Date.now() / 1000);

function word(value) {
  return BigInt.asUintN(256, BigInt(value)).toString(16).padStart(64, "0");
}

function round(id, number, answer, observedAt) {
  return { id, jsonrpc: "2.0",
    result: "0x" + [number, answer, observedAt, observedAt, number].map(word).join("") };
}

test("normalizes Chainlink reference quotes and preserves partial availability", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://rpc.hyperliquid.xyz/evm");
    const requests = JSON.parse(options.body);
    calls.push(requests);
    if (calls.length === 1) {
      assert.deepEqual(requests.map(request => request.id), cryptoIds.flatMap(id => [id, id + ":decimals"]));
      // JSON-RPC responses need not arrive in the same order as requests.
      return Response.json([
        ...cryptoIds.map(id => ({ id: id + ":decimals", result: "0x" + word(id === "HYPE" ? 18 : 8) })),
        round("HYPE", phaseStart + 1n, 70000000000000000000n, nowSeconds - 90_000),
        round("SOL", phaseStart + 20n, -1n, nowSeconds - 90),
        { id: "ETH", jsonrpc: "2.0", error: { code: -32000, message: "feed unavailable" } },
        round("BTC", phaseStart + 20n, 5010000000000n, nowSeconds - 90),
      ]);
    }
    return Response.json([
      round("BTC:3", phaseStart + 17n, 4930000000000n, nowSeconds - 1_200),
      round("BTC:1", phaseStart + 19n, 5000000000000n, nowSeconds - 600),
      // A round with an unexpected ID must not enter the history.
      round("BTC:2", phaseStart + 8n, 2500000000000n, nowSeconds - 900),
    ]);
  });

  const [btc, eth, sol, hype] = await queryCryptoQuotes();
  assert.deepEqual(calls[1].map(request => request.id), ["BTC:1", "BTC:2", "BTC:3"]);
  assert.equal(btc.source, cryptoSource);
  assert.equal(btc.unit, "USD");
  assert.equal(btc.value, 50100);
  assert.equal(btc.comparison, "Previous oracle update");
  assert.ok(Math.abs(btc.change - 0.2) < 1e-10);
  assert.equal(btc.observation.observedAt, (nowSeconds - 90) * 1000);
  assert.ok(btc.observation.retrievedAt >= btc.observation.observedAt);
  assert.equal(btc.observation.isStale, false);
  assert.deepEqual(btc.points.map(point => point.value), [49300, 50000, 50100]);
  assert.equal(eth.state, "unavailable");
  assert.equal(sol.state, "unavailable");
  assert.equal(hype.value, 70);
  assert.equal(hype.observation.isStale, true);
  assert.equal(hype.change, null);
});

test("still returns latest observations when the optional historical batch fails", async t => {
  let requestCount = 0;
  t.mock.method(globalThis, "fetch", async (_, options) => {
    requestCount++;
    const requests = JSON.parse(options.body);
    if (requestCount === 2) return new Response(null, { status: 429 });
    return Response.json(requests.map(({ id }) => id.endsWith(":decimals")
      ? { id, result: "0x" + word(8) } : round(id, phaseStart + 5n, 100000000n, nowSeconds)));
  });

  const quotes = await queryCryptoQuotes();
  assert.equal(requestCount, 2);
  assert.ok(quotes.every(quote => quote.state === "available" && quote.change === null && quote.points.length === 1));
});
