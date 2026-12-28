import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { AlphaCollector } from "../src/events/alpha-collector.js";
import worker from "../src/index.js";
import { blockTag, decodeLaunch, ponsV3 } from "../src/onchain/robinhood-launches.js";

const fixtures = JSON.parse(readFileSync(new URL("./fixtures/robinhood-receipts.json", import.meta.url)));
const { log, at, receiptLogs } = fixtures.v3;
const launchBlock = Number(log.blockNumber);

function durableState(sqlite) {
  return { storage: {
    sql: { exec(statement, ...bindings) {
      const query = sqlite.prepare(statement);
      if (query.columns().length) return { toArray: () => query.all(...bindings) };
      query.run(...bindings);
      return { toArray: () => [] };
    } },
    transactionSync(run) {
      sqlite.exec("BEGIN");
      try {
        const result = run();
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } };
}

test("current and legacy launch receipts retain identities and only map a verified same-transaction pool", () => {
  const direct = decodeLaunch(log, { number: launchBlock, hash: log.blockHash, at }, receiptLogs);
  assert.equal(direct.id, "4663:0x33e2cc4a7db130b1c3e40c242a774d21e69cfd2f");
  assert.equal(direct.pool.id, "0x35c56d4e158b43404963ca557bc923c59630d184bece0fa1847c8a532afe93ec");
  assert.equal(direct.quoteAddress, "0x" + "0".repeat(40));
  assert.equal(decodeLaunch(log, { number: launchBlock, hash: log.blockHash, at }).pool, null);
  assert.equal(decodeLaunch({ ...log, address: "0x" + "a".repeat(40) },
    { number: launchBlock, hash: log.blockHash, at }, receiptLogs), null);
  const v2 = fixtures.v2;
  const legacy = decodeLaunch(v2.log, { number: Number(v2.log.blockNumber), hash: v2.log.blockHash, at: v2.at }, v2.receiptLogs);
  assert.equal(legacy.protocol, "pons-v2");
  assert.ok(legacy.curve);
  assert.equal(legacy.pool, null);
  const swap = fixtures.tendies;
  assert.equal(decodeLaunch(swap.log, { number: Number(swap.log.blockNumber), hash: swap.log.blockHash, at: swap.at }), null);
});

test("Alpha serves retained launches and replay through HTTP and MCP across duplicate logs, restart and reorg", async t => {
  const launchBlock = Number(fixtures.v3.log.blockNumber) + 1;
  const log = { ...fixtures.v3.log, blockNumber: blockTag(launchBlock) };
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = durableState(db);
  let collector = new AlphaCollector(state);
  const env = { ALPHA_COLLECTOR: { getByName: () => ({
    fetch: (input, options) => collector.fetch(new Request(input, options)),
  }) } };
  let now = at + 5000;
  let tip = launchBlock - 1;
  let wrongChain = false;
  let reorganized = false;
  let insufficientResponse = false;
  let upstream = 0;
  const normalHash = n => "0x" + n.toString(16).padStart(64, "0");
  const hash = n => n === launchBlock ? (!reorganized ? log.blockHash : normalHash(n * 2)) : normalHash(n);
  const block = n => ({ number: blockTag(n), timestamp: blockTag(at / 1000 + Math.sign(n - launchBlock)),
    hash: hash(n), parentHash: hash(n - 1) });
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    upstream++;
    const batch = JSON.parse(options.body);
    return Response.json(batch.map(({ id, method, params }) => {
      let result;
      if (method === "eth_chainId") result = wrongChain ? "0x1" : "0x1237";
      if (method === "eth_getBlockByNumber") result = block(params[0] === "finalized" ? tip : Number(params[0]));
      if (method === "eth_getLogs") {
        assert.equal(params[0].address, ponsV3.emitter);
        if (insufficientResponse) return { id, error: { code: -32000 } };
        result = !reorganized && Number(params[0].fromBlock) <= launchBlock && Number(params[0].toBlock) >= launchBlock ? [log, log] : [];
      }
      if (method === "eth_getTransactionReceipt") result = {
        status: "0x1", blockHash: log.blockHash, transactionHash: log.transactionHash, logs: [...receiptLogs, log],
      };
      return { id, result };
    }));
  });
  const endpoint = "https://terminal.example";
  const api = async (path, query = "") => (await worker.fetch(new Request(endpoint + "/api/alpha/" + path + query), env)).json();
  assert.equal((await api("launches")).reason, "pending_collection");
  assert.equal(upstream, 0);
  await collector.collect();
  assert.equal((await api("launches")).coverage.throughBlock, tip);

  now += 60_000;
  tip++;
  wrongChain = true;
  await collector.collect();
  assert.equal((await api("launches")).coverage.throughBlock, tip - 1);
  assert.equal((await api("launches")).reason, "wrong_chain");
  now += 60_000;
  wrongChain = false;
  insufficientResponse = true;
  await collector.collect();
  assert.equal((await api("launches")).coverage.throughBlock, tip - 1);
  now += 60_000;
  insufficientResponse = false;
  await Promise.all([collector.collect(), collector.collect()]);
  const list = await api("launches");
  assert.equal(list.launches.length, 1);
  assert.equal(list.launches[0].launchedAt, at);
  assert.equal(list.launches[0].receivedAt, now);
  assert.equal(list.revision, 1);
  assert.equal((await api("launches", "?since=" + (at + 1))).launches.length, 0);
  assert.equal((await api("launches", "?page=bad")).reason, "invalid_cursor");

  const client = new Client({ name: "alpha-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint + "/mcp"), {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
  }));
  t.after(() => client.close());
  const beforeReads = upstream;
  collector = new AlphaCollector(state);
  const catalog = await client.callTool({ name: "get_token_launches" });
  assert.equal(catalog.isError, undefined, JSON.stringify(catalog.content));
  assert.deepEqual(catalog.structuredContent, list);
  const first = (await client.callTool({ name: "get_alpha_events", arguments: { after: 0 } })).structuredContent;
  assert.deepEqual(first, await api("events", "?after=0"));
  assert.equal(first.events[0].kind, "token.launched");
  assert.equal(upstream, beforeReads);

  reorganized = true;
  now += 60_000;
  await collector.collect();
  assert.deepEqual((await api("launches")).launches, []);
  const changes = await api("events", "?after=" + first.nextCursor);
  assert.equal(changes.events[0].kind, "signal.corrected");
  assert.equal(changes.events[0].evidence.originalCursor, first.nextCursor);
  assert.equal((await api("events", "?after=" + changes.nextCursor)).events.length, 0);
});
