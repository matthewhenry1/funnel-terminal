import assert from "node:assert/strict";
import test from "node:test";
import { queryMarketHistory } from "../src/market/history.js";
import { tendiesPoolAddress } from "../src/market/tendies.js";
import { tendiesHistoryBaseline } from "../src/market/tendies-history-baseline.js";

const now = Date.UTC(2026, 11, 27, 20);
const head = 100_000_000;
const swapTopic = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
const word = value => BigInt(value).toString(16).padStart(64, "0");
const hex = value => "0x" + value.toString(16);
const hash = block => "0x" + word(block);

function stubRpc(t, options = {}) {
  const verified = new Map();
  const requests = [];
  const endpoints = [];
  t.mock.method(globalThis, "fetch", async (endpoint, init) => {
    endpoints.push(endpoint);
    if (options.failFirst && endpoint === endpoints[0]) return new Response(null, { status: 403 });
    const batch = JSON.parse(init.body);
    assert.ok(batch.length <= 10);
    return Response.json(batch.map(request => {
      const { id, method, params } = request;
      requests.push(request);
      if (method === "eth_chainId") return { id, result: options.chainId ?? "0x1237" };
      if (method === "eth_getBlockByNumber") {
        const block = params[0] === "latest" ? head : Number(params[0]);
        const timestamp = Math.floor(((options.now ?? now) - (head - block) * 100) / 1000);
        verified.set(block, timestamp * 1000);
        return { id, result: { number: hex(block), hash: hash(block), timestamp: hex(timestamp) } };
      }
      assert.equal(method, "eth_getLogs");
      const [filter] = params;
      const from = Number(filter.fromBlock);
      const to = Number(filter.toBlock);
      assert.ok(to - from + 1 <= 48_000);
      assert.equal(filter.address, tendiesPoolAddress);
      assert.deepEqual(filter.topics, [swapTopic]);
      if (options.missingBatch && id < 10) return { id, error: { message: "rate limited" } };

      const block = to - 15;
      const log = {
        address: tendiesPoolAddress.toLowerCase(), topics: [swapTopic], blockNumber: hex(block),
        blockHash: options.badHash ? hash(block + 1) : hash(block), logIndex: "0x2", removed: false,
        blockTimestamp: "0x0", data: "0x" + [0, 0, 1n << 97n, 0, 0].map(word).join(""),
      };
      return { id, result: [
        log,
        { ...log, logIndex: "0x1", data: "0x" + [0, 0, 1n << 96n, 0, 0].map(word).join("") },
        { ...log, address: "0x" + "b".repeat(40), logIndex: "0x3" },
      ] };
    }).reverse());
  });
  return { verified, requests, endpoints };
}

test("Tendies uses bounded swap queries and verified block timestamps, expressed in WETH", async t => {
  const { verified, requests } = stubRpc(t);
  const result = await queryMarketHistory("TENDIES", "1W", null, now);
  assert.equal(result.kind, "swap");
  assert.equal(result.unit, "WETH");
  assert.equal(result.state, "available");
  assert.equal(result.points.length, 20);
  assert.ok(result.points.every(point => point.value === .25 && [...verified.values()].includes(point.at)));
  assert.equal(result.coverage.observedFrom, result.points[0].at);
  assert.equal(result.coverage.observedTo, result.points[19].at);
  assert.equal(requests.filter(({ method }) => method === "eth_getLogs").length, 20);
});

test("failed Tendies swap windows preserve the verified subset as partial", async t => {
  stubRpc(t, { missingBatch: true });
  const result = await queryMarketHistory("TENDIES", "1M", null, now);
  assert.equal(result.state, "partial");
  assert.equal(result.points.length, 10);
});

test("Tendies drops unverified swaps when the block hash disagrees", async t => {
  const afterBaseline = now + 2 * 86_400_000;
  const { requests } = stubRpc(t, { badHash: true, now: afterBaseline });
  const result = await queryMarketHistory("TENDIES", "1D", null, afterBaseline);
  assert.ok(requests.some(({ method }) => method === "eth_getLogs"));
  assert.equal(result.state, "unavailable");
  assert.deepEqual(result.points, []);
});

test("outages use the verified retained Tendies history within the requested range", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 403 }));
  const retainedAt = tendiesHistoryBaseline.observedAt;
  const day = await queryMarketHistory("TENDIES", "1D", null, retainedAt);
  const all = await queryMarketHistory("TENDIES", "ALL", null, retainedAt);
  assert.equal(day.state, "partial");
  assert.equal(day.retainedAt, retainedAt);
  assert.deepEqual(day.points, tendiesHistoryBaseline.points.filter(point => point.at >= day.coverage.requestedFrom));
  assert.equal(all.state, "partial");
  assert.equal(all.coverage.requestedFrom, null);
  assert.deepEqual(all.points, tendiesHistoryBaseline.points);
});

test("Tendies All samples the pool's wider onchain window and reports limited coverage", async t => {
  const { requests } = stubRpc(t);
  const result = await queryMarketHistory("TENDIES", "ALL", null, now);
  assert.equal(result.state, "partial");
  assert.equal(result.coverage.requestedFrom, null);
  assert.equal(result.coverage.samplingFrom, Date.UTC(2026, 5, 18, 23, 32, 8));
  assert.ok(result.coverage.observedFrom < now - 30 * 86_400_000);
  assert.ok(result.points.every(({ value }) => value === .25));
  assert.ok(requests.filter(({ method }) => method === "eth_getLogs").length <= 3 * 20);
});

test("Tendies switches public RPC providers when the first cannot serve the chain", async t => {
  const { endpoints } = stubRpc(t, { failFirst: true });
  const result = await queryMarketHistory("TENDIES", "1W", null, now);
  assert.equal(result.state, "available");
  assert.equal(result.points.length, 20);
  assert.equal(new Set(endpoints).size, 2);
});
