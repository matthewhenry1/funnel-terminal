import assert from "node:assert/strict";
import test from "node:test";
import { queryTendiesPool, tendiesPoolSource } from "../src/market/tendies.js";

const wrappedEth = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const contract = "0x45242320DBB855EeA8Fd36804C6487E10E97FCF9";

function hex(...values) {
  return "0x" + values.map(value => BigInt(value).toString(16).padStart(64, "0")).join("");
}

function mockPool(t, { token1 = contract, oracleAgeSeconds = 60, useFallback = false, archive = false, rejectVolume = false } = {}) {
  const blockSeconds = Math.floor(Date.now() / 1000) - 5;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (useFallback && url === "https://rpc.mainnet.chain.robinhood.com") return new Response(null, { status: 503 });
    assert.equal(url, useFallback ? "https://robinhood.rpc.pinax.network" : "https://rpc.mainnet.chain.robinhood.com");
    const requests = JSON.parse(options.body);
    calls.push(requests);
    if (rejectVolume && requests.some(request => request.id === "swaps")) return new Response(null, { status: 429 });
    if (calls.length > 2 && !archive) return new Response(null, { status: 503 });
    const values = calls.length === 1 ? {
      chain: "0x1237",
      block: { number: "0x12345", timestamp: "0x" + blockSeconds.toString(16) },
    } : {
      token0: hex(wrappedEth), token1: hex(token1), slot0: hex(2n ** 97n, 0, 0, 0, 0, 0, 1),
      liquidity: hex(100), ethDecimals: hex(18), tokenDecimals: hex(16), oracleDecimals: hex(8),
      wethBalance: hex(2n * 10n ** 18n), tendiesBalance: hex(300n * 10n ** 16n),
      oracleRound: hex(12, 200_000_000_000, 0, blockSeconds - oracleAgeSeconds, 12),
    };
    if (calls.length > 2) {
      const past = requests.filter(request => request.method === "eth_getBlockByNumber");
      if (past.length) {
        for (const request of past) {
          const at = blockSeconds - 0x12345 + Number(BigInt(request.params[0])) - 20000;
          values[request.id] = { timestamp: "0x" + at.toString(16) };
        }
      } else {
        values.pastSlot = hex(2n ** 96n, 0, 0, 0, 0, 0, 0);
        values.pastOracle = hex(11, 200_000_000_000, 0, blockSeconds - 86_460, 11);
        values.swaps = [{
          address: "0x237609918F330ADD285b8bC5f8f2922283D1C4C5",
          topics: ["0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67"],
          data: hex((1n << 256n) - 10n ** 18n, 0, 0, 0, 0),
        }];
        if (archive === "logs") {
          delete values.pastSlot;
          delete values.pastOracle;
          values.priorSwaps = [{
            ...values.swaps[0], blockNumber: "0x1", logIndex: "0x1",
            data: hex(0, 0, 2n ** 96n, 0, 0),
          }];
        }
      }
    }
    return Response.json(requests.toReversed().map(({ id }) => ({ id, result: values[id] })));
  });
  return { calls, blockSeconds };
}

test("direct Tendies quote converts pool units with same-block ETH/USD and retains provenance", async t => {
  const { calls, blockSeconds } = mockPool(t);
  const quote = await queryTendiesPool();
  assert.equal(calls.length, 3);
  assert.ok(calls[1].every(({ method, params }) => method === "eth_call" && params[1] === "0x12345"));
  assert.equal(quote.value, 5);
  assert.equal(quote.source, tendiesPoolSource);
  assert.equal(quote.observation.observedAt, blockSeconds * 1000);
  assert.equal(quote.reference.usdConversion.observedAt, (blockSeconds - 60) * 1000);
  assert.equal(quote.reference.usdConversion.value, 2000);
  assert.equal(quote.observation.isStale, false);
  assert.equal(quote.change, null);
  assert.equal(quote.market.liquidity, 5500);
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
  assert.equal(calls.length, 3);
});

test("pool rolling metrics use the cutoff state and count one side of each swap", async t => {
  mockPool(t, { archive: true });
  const quote = await queryTendiesPool();
  assert.equal(quote.market.volume24h, 2000);
  assert.equal(quote.change, -75);
});

test("historical swap logs supply a WETH-based return when archive contract reads are unavailable", async t => {
  mockPool(t, { archive: "logs" });
  const quote = await queryTendiesPool();
  assert.equal(quote.market.volume24h, 2000);
  assert.equal(quote.change, -75);
  assert.equal(quote.comparison, "Rolling 24 hours · TENDIES / WETH");
});


test("a rejected volume scan does not remove the 24-hour comparison from bounded swap history", async t => {
  const { calls } = mockPool(t, { archive: "logs", rejectVolume: true });
  const quote = await queryTendiesPool();
  assert.equal(quote.change, -75);
  assert.equal(quote.comparison, "Rolling 24 hours · TENDIES / WETH");
  assert.equal(quote.market.volume24h, null);
  const [cutoff] = calls.flat().filter(request => request.id === "priorSwaps");
  assert.ok(BigInt(cutoff.params[0].toBlock) - BigInt(cutoff.params[0].fromBlock) < 48_000n);
});
