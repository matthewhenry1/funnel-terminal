import assert from "node:assert/strict";
import test from "node:test";
import { queryTendiesPool, tendiesPoolSource } from "../src/market/tendies.js";

const wrappedEth = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const contract = "0x45242320DBB855EeA8Fd36804C6487E10E97FCF9";

function hex(...values) {
  return "0x" + values.map(value => BigInt(value).toString(16).padStart(64, "0")).join("");
}

function mockPool(t, { token1 = contract, oracleAgeSeconds = 60, useFallback = false } = {}) {
  const blockSeconds = Math.floor(Date.now() / 1000) - 5;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (useFallback && url === "https://rpc.mainnet.chain.robinhood.com") return new Response(null, { status: 503 });
    assert.equal(url, useFallback ? "https://robinhood.rpc.pinax.network" : "https://rpc.mainnet.chain.robinhood.com");
    const requests = JSON.parse(options.body);
    calls.push(requests);
    const values = calls.length === 1 ? {
      chain: "0x1237",
      block: { number: "0x12345", timestamp: "0x" + blockSeconds.toString(16) },
    } : {
      token0: hex(wrappedEth), token1: hex(token1), slot0: hex(2n ** 97n, 0, 0, 0, 0, 0, 1),
      liquidity: hex(100), ethDecimals: hex(18), tokenDecimals: hex(16), oracleDecimals: hex(8),
      oracleRound: hex(12, 200_000_000_000, 0, blockSeconds - oracleAgeSeconds, 12),
    };
    return Response.json(requests.toReversed().map(({ id }) => ({ id, result: values[id] })));
  });
  return { calls, blockSeconds };
}

test("direct Tendies quote converts pool units with same-block ETH/USD and retains provenance", async t => {
  const { calls, blockSeconds } = mockPool(t);
  const quote = await queryTendiesPool();
  assert.equal(calls.length, 2);
  assert.ok(calls[1].every(({ method, params }) => method === "eth_call" && params[1] === "0x12345"));
  assert.equal(quote.value, 5);
  assert.equal(quote.source, tendiesPoolSource);
  assert.equal(quote.observation.observedAt, blockSeconds * 1000);
  assert.equal(quote.reference.usdConversion.observedAt, (blockSeconds - 60) * 1000);
  assert.equal(quote.reference.usdConversion.value, 2000);
  assert.equal(quote.observation.isStale, false);
  assert.equal(quote.change, null);
  assert.equal(quote.market.volume24h, null);
});

test("does not price a different token at the Tendies pool address", async t => {
  mockPool(t, { token1: wrappedEth });
  await assert.rejects(queryTendiesPool(), /pool tokens do not match/);
});

test("marks the USD estimate stale when the ETH oracle exceeds its heartbeat", async t => {
  mockPool(t, { oracleAgeSeconds: 90_000 });
  assert.equal((await queryTendiesPool()).observation.isStale, true);
});

test("direct pool quote retries a provider outage with the verified alternate", async t => {
  const { calls } = mockPool(t, { useFallback: true });
  assert.equal((await queryTendiesPool()).value, 5);
  assert.equal(calls.length, 2);
});
