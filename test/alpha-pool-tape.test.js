import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import bs58 from "bs58";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker from "../src/index.js";
import { advanceEvmPoolTape, advanceSolanaPoolTape, emptyPoolTape } from "../src/onchain/alpha-pool-tape.js";
import { decodePumpSwapTrades } from "../src/onchain/curated-solana-market.js";
import { curatedMarkets } from "../src/onchain/curated-markets.js";
import { solanaMainnetGenesis } from "../src/onchain/network-ids.js";
import { decodePoolSwap, scanPoolActivity } from "../src/onchain/robinhood-activity.js";
import { blockTag } from "../src/onchain/robinhood-launches.js";

const epoch = Date.UTC(2026, 11, 28, 18, 0, 0);
const hash = number => "0x" + number.toString(16).padStart(64, "0");
const pepe = curatedMarkets.find(entry => entry.id === "pepe-ethereum");
const neet = curatedMarkets.find(entry => entry.id === "neet-solana");

test("the finalized EVM tape checkpoints only the verified prefix and invalidates a replaced checkpoint", async t => {
  t.mock.method(Date, "now", () => epoch);
  const decimal = { base: 18, quote: 18 };
  const windows = [];
  let reorg = false;
  const block = number => ({
    number: blockTag(number), timestamp: blockTag(epoch / 1000 - (135 - number)),
    hash: hash(reorg && number === 135 ? 200 : number), parentHash: hash(number - 1),
  });
  const validSwap = number => ({
    removed: false, address: pepe.pool, logIndex: "0x0", blockNumber: blockTag(number),
    blockHash: hash(number), transactionHash: hash(number + 10_000),
    topics: ["0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822"],
    data: "0x" + [10n ** 18n, 0n, 0n, 10n ** 16n].map(x => x.toString(16).padStart(64, "0")).join(""),
  });
  const rpc = async calls => calls.map(({ method, params }) => {
    if (method === "eth_chainId") return "0x1";
    if (method === "eth_getBlockByNumber") return block(params[0] === "finalized" ? 135 : Number(params[0]));
    assert.equal(method, "eth_getLogs");
    const [{ fromBlock, toBlock }] = params;
    const low = Number(fromBlock);
    const high = Number(toBlock);
    windows.push([low, high]);
    if (high - low >= 20) return Array(64).fill({});
    return [validSwap(high), validSwap(high)];
  });
  const initial = { cursor: { number: 100, hash: hash(100) }, fromAt: epoch - 86_000 };
  const partial = await advanceEvmPoolTape(pepe, initial, decimal, rpc);
  assert.equal(partial.state, "catching_up");
  assert.equal(partial.throughPosition, 118);
  assert.equal(partial.swaps.length, 1);
  const caughtUp = await advanceEvmPoolTape(pepe, JSON.parse(JSON.stringify(partial)), decimal, rpc);
  assert.equal(caughtUp.state, "observed");
  assert.equal(caughtUp.throughPosition, 135);
  assert.equal(caughtUp.swaps.length, 1);
  assert.deepEqual(windows, [[101, 135], [101, 118], [119, 135]]);
  reorg = true;
  assert.deepEqual(await advanceEvmPoolTape(pepe, caughtUp, decimal, rpc), { reset: true });
});

test("finalized PumpSwap receipts recover truncated runtime logs from corroborated swap CPI events", () => {
  const event = Buffer.alloc(152);
  Buffer.from("67f4521f2cf57777", "hex").copy(event);
  Buffer.from(bs58.decode(neet.pool)).copy(event, 120);
  event.writeBigUInt64LE(23_451_136_302n, 16);
  event.writeBigUInt64LE(12_000_000_000n, 64);
  const witness = { slot: 1024, blockTime: epoch / 1000, signature: bs58.encode(Buffer.alloc(64, 3)) };
  const swap = { programId: neet.program, stackHeight: 2, data: bs58.encode(Buffer.from("c2ab1c46684d5b2f", "hex")),
    accounts: [neet.pool] };
  const emitted = { programId: neet.program, stackHeight: 3, accounts: [neet.token],
    data: bs58.encode(Buffer.concat([Buffer.from("e445a52e51cb9a1d", "hex"), event])) };
  const truncated = { slot: witness.slot, blockTime: witness.blockTime, transaction: { signatures: [witness.signature],
    message: { instructions: [{ programId: neet.token }] } },
    meta: { err: null, logMessages: ["Log truncated"], innerInstructions: [{ index: 0, instructions: [swap, emitted] }] } };
  const complete = { ...truncated, meta: { ...truncated.meta,
    logMessages: [`Program ${neet.program} invoke [1]`, "Program data: " + event.toString("base64"),
      `Program ${neet.program} success`],
  } };
  const recovered = decodePumpSwapTrades(truncated, witness, neet, 6, true);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].baseRaw, "23451136302");
  assert.equal(recovered[0].quoteRaw, "12000000000");
  assert.deepEqual(recovered, decodePumpSwapTrades(complete, witness, neet, 6, true));
  assert.deepEqual(recovered, decodePumpSwapTrades({ ...truncated, meta: { ...truncated.meta, logMessages: null } }, witness, neet, 6, true));

  // Routed swaps include the pool in remaining accounts, with one event per executed leg.
  const routed = structuredClone(truncated);
  routed.transaction.message.instructions = [{ programId: neet.program, accounts: [neet.token, neet.pool],
    data: bs58.encode(Buffer.from("2b644913e9f66f94", "hex")) }];
  const otherPoolEvent = Buffer.from(event);
  Buffer.from(bs58.decode(neet.token)).copy(otherPoolEvent, 120);
  routed.meta.innerInstructions[0].instructions = [{ ...emitted, stackHeight: 2,
    data: bs58.encode(Buffer.concat([Buffer.from("e445a52e51cb9a1d", "hex"), otherPoolEvent])) },
  { ...emitted, stackHeight: 2 }];
  assert.deepEqual(recovered, decodePumpSwapTrades(routed, witness, neet, 6, true));

  const withoutMatchingEvent = structuredClone(truncated);
  withoutMatchingEvent.meta.innerInstructions[0].instructions = [swap];
  assert.throws(() => decodePumpSwapTrades(withoutMatchingEvent, witness, neet, 6, true), /tape_receipt_logs_unavailable/);
});

test("Solana seeks the prior finalized signature before advancing and resumes failed receipt reads without dropping trades", async t => {
  t.mock.method(Date, "now", () => epoch);
  const event = Buffer.alloc(152);
  Buffer.from([103, 244, 82, 31, 44, 245, 119, 119]).copy(event);
  Buffer.from(bs58.decode(neet.pool)).copy(event, 120);
  event.writeBigUInt64LE(2_000_000n, 16);
  event.writeBigUInt64LE(50_000_000n, 64);
  const logMessages = [`Program ${neet.program} invoke [1]`, "Program data: " + event.toString("base64"), `Program ${neet.program} success`];
  const signatures = Array.from({ length: 1038 }, (_, index) => {
    const bytes = Buffer.alloc(64, 0xff);
    bytes.writeUInt32LE(index, 32);
    return { signature: bs58.encode(bytes), slot: 2400 - index, blockTime: epoch / 1000 - index, confirmationStatus: "finalized",
      err: index >= 37 && index < 1037 ? "BlockhashNotFound" : null };
  });
  // Two swaps share a slot across the boundary of the first receipt batch.
  signatures[28].slot = signatures[29].slot;
  signatures[28].blockTime = signatures[29].blockTime;
  let receipts = 0;
  let missing = false;
  let unavailableCursor = false;
  const rpc = async (method, params) => {
    if (method === "getGenesisHash") return solanaMainnetGenesis;
    if (method === "getSlot") return 2400;
    if (method === "getBlockTime") return epoch / 1000;
    if (method === "getSignaturesForAddress") {
      assert.equal(params[0], neet.pool);
      assert.equal(params[1].commitment, "finalized");
      const start = params[1].before ? signatures.findIndex(entry => entry.signature === params[1].before) + 1 : 0;
      return signatures.slice(start, unavailableCursor ? Math.min(start + params[1].limit, 1037) : start + params[1].limit);
    }
    assert.equal(method, "getTransaction");
    assert.equal(params[1].commitment, "finalized");
    receipts++;
    if (missing) return null;
    const witness = signatures.find(entry => entry.signature === params[0]);
    return { ...witness, transaction: { signatures: [witness.signature] }, meta: { err: null, logMessages } };
  };
  const initial = { cursor: { signature: signatures.at(-1).signature, slot: 1363 },
    throughPosition: 1363, throughAt: epoch - 1_037_000, fromAt: epoch - 1_200_000 };
  const decimal = { base: 6, quote: 9 };
  const seek = await advanceSolanaPoolTape(neet, initial, decimal, rpc);
  assert.equal(seek.reason, "seeking_cursor");
  assert.deepEqual(seek.cursor, initial.cursor);
  assert.equal(receipts, 0);
  missing = true;
  await assert.rejects(advanceSolanaPoolTape(neet, seek, decimal, rpc), /tape_receipt_unavailable/);
  assert.deepEqual(seek.cursor, initial.cursor);
  missing = false;
  let retained = await advanceSolanaPoolTape(neet, JSON.parse(JSON.stringify(seek)), decimal, rpc);
  const swaps = [...retained.swaps];
  assert.equal(retained.cursor.slot, signatures[29].slot);
  assert.equal(retained.throughPosition, signatures[30].slot);
  while (retained.state !== "observed") {
    retained = await advanceSolanaPoolTape(neet, retained, decimal, rpc);
    swaps.push(...retained.swaps);
  }
  assert.equal(retained.throughPosition, 2400);
  assert.equal(swaps.length, 37);
  assert.deepEqual(swaps.map(row => row.transaction), signatures.slice(0, 37).map(row => row.signature).reverse());
  unavailableCursor = true;
  await assert.rejects(advanceSolanaPoolTape(neet, seek, decimal, rpc), /tape_cursor_missing/);
});

test("the retained pool tape is exposed identically in the browser and MCP without a collection request", async t => {
  const id = neet.id;
  const calls = [];
  const clock = { ALPHA_COLLECTOR: { getByName: () => ({ fetch: (url, init) => {
    calls.push(new URL(url).pathname);
    assert.deepEqual(JSON.parse(init.body), { id });
    return Response.json(emptyPoolTape(id));
  } }) } };
  const base = "http://terminal.example";
  const handle = (url, init) => worker.fetch(new Request(new URL(url, base), init), clock);
  const retained = await (await handle("/api/alpha/pool-tape?id=" + id)).json();
  const client = new Client({ name: "pool-tape-parity", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), { fetch: handle }));
  t.after(() => client.close());
  const response = await client.callTool({ name: "get_alpha_pool_tape", arguments: { id } });
  assert.deepEqual(response.structuredContent, retained);
  assert.deepEqual(calls, ["/pool-tape", "/pool-tape"]);
  await handle("/api/alpha/pool-tape-live?id=" + id);
  assert.equal(calls.at(-1), "/pool-tape-live");
  assert.equal((await handle("/api/alpha/pool-tape?id=unknown")).status, 400);
});


test("the Robinhood signal collector fetches only newly finalized blocks when its last complete window overlaps", async () => {
  const { launch, data } = JSON.parse(readFileSync(new URL("./fixtures/robinhood-alpha-swaps.json", import.meta.url)));
  const head = data.at(-1).block;
  const previous = data.at(-2).block;
  const windows = [];
  const rpc = async calls => calls.map(({ method, params }) => {
    if (method === "eth_getBlockByNumber") {
      const wanted = Number(params[0]);
      const entry = data.find(item => item.block.number === wanted);
      assert.ok(entry);
      return { ...entry.block, number: blockTag(wanted), timestamp: blockTag(entry.block.at / 1000) };
    }
    if (method === "eth_getLogs") {
      const [{ fromBlock, toBlock }] = params;
      windows.push([Number(fromBlock), Number(toBlock)]);
      assert.equal(Number(fromBlock), previous.number + 1);
      assert.equal(Number(toBlock), head.number);
      return [data.at(-1).log];
    }
    assert.equal(method, "eth_getTransactionReceipt");
    assert.equal(params[0], data.at(-1).log.transactionHash);
    return data.at(-1).receipt;
  });
  const replay = { fromBlock: launch.block, head: previous, poolIds: new Set([launch.pool.id]),
    logs: data.slice(0, -1).map(({ log, receipt, block }) => decodePoolSwap(log, receipt, block, launch)) };
  const result = await scanPoolActivity(head, [launch], head.at + 1000, rpc, undefined, replay);
  assert.deepEqual(windows, [[previous.number + 1, head.number]]);
  assert.equal(result.complete, true);
  assert.deepEqual(result.logs.map(event => event.raw.log.transactionHash), data.map(event => event.log.transactionHash));

  const quietOverlap = await scanPoolActivity(head, [launch], head.at + 1000, rpc, undefined, {
    ...replay, logs: [], source: "Pinax Robinhood Chain RPC",
  });
  assert.equal(quietOverlap.complete, true);
  assert.equal(quietOverlap.logs.length, 1);
  assert.equal(quietOverlap.retainedSource, "Pinax Robinhood Chain RPC");
});

test("a Solana backlog beyond the per-batch storage budget still advances without skipping a signature", async t => {
  t.mock.method(Date, "now", () => epoch);
  const entries = Array.from({ length: 301 }, (_, index) => {
    const bytes = Buffer.alloc(64, 0xff);
    bytes.writeUInt32LE(index, 32);
    return { signature: bs58.encode(bytes), slot: 400 - index, blockTime: epoch / 1000 - index,
      confirmationStatus: "finalized", err: null };
  });
  const rpc = async (method, params) => {
    if (method === "getGenesisHash") return solanaMainnetGenesis;
    if (method === "getSlot") return 400;
    if (method === "getBlockTime") return epoch / 1000;
    if (method === "getTransaction") {
      const witness = entries.find(entry => entry.signature === params[0]);
      return { ...witness, transaction: { signatures: [witness.signature] }, meta: { err: null, logMessages: [] } };
    }
    assert.equal(method, "getSignaturesForAddress");
    const start = params[1].before ? entries.findIndex(entry => entry.signature === params[1].before) + 1 : 0;
    return entries.slice(start, start + params[1].limit);
  };
  let retained = { cursor: { signature: entries.at(-1).signature, slot: 100 },
    throughPosition: 100, throughAt: epoch - 300_000, fromAt: epoch - 600_000 };
  let drained = false;
  for (let attempt = 0; attempt < 60 && retained.state !== "observed"; attempt++) {
    retained = await advanceSolanaPoolTape(neet, retained, { base: 6, quote: 9 }, rpc);
    assert.ok((retained.pending?.entries.length ?? 0) <= 256);
    if (retained.reason === "draining_backlog") {
      drained = true;
      assert.equal(retained.cursor.slot, 356);
      assert.equal(retained.throughPosition, 356);
    }
  }
  assert.ok(drained);
  assert.equal(retained.state, "observed");
  assert.equal(retained.cursor.signature, entries[0].signature);
});
