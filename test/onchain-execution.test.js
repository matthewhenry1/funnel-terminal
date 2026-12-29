import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../src/index.js";
import { ethereumSepoliaChainId, ethereumSepoliaId } from "../src/onchain/network-ids.js";
import { OnchainTradeIntents } from "../src/trade/onchain-execution.js";

const hex = value => BigInt(value).toString(16).padStart(64, "0");
const word = value => "0x" + hex(value);
const quantity = value => "0x" + value.toString(16);
const wallet = "0x" + "ab".repeat(20);
const router = "0xee567fe1712faf6149d80da1e6934e354124cfe3";
const factory = "0xf62c03e08ada871a0beb309762e260a7a6a880e6";
const weth = "0xfff9976782d46cc05630d1f6ebab18b2324d6b14";
const usdc = "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238";
const pool = "0x72e46e15ef83c896de44b1874b4af7ddab5b4f74";
const outputAmount = 14_000_000n;
const inputAmount = 10_000_000_000_000_000n;
const callResult = "0x" + [32n, 2n, inputAmount, outputAmount].map(hex).join("");
const makeBlock = (number, at) => ({ number: quantity(number), timestamp: quantity(at), hash: word(number), parentHash: word(number - 1) });

test("public prepare keeps one unsigned intent through retry and restart, then records independently verified settlement", async t => {
  const now = 1_798_500_000_000;
  t.mock.method(Date, "now", () => now);
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = { storage: { sql: { exec(statement, ...args) {
    const query = db.prepare(statement);
    if (query.columns().length) return { toArray: () => query.all(...args) };
    query.run(...args);
    return { toArray: () => [] };
  } } } };
  let intents = new OnchainTradeIntents(state, {});
  const env = { ONCHAIN_TRADE: { getByName(name) {
    assert.equal(name, `${ethereumSepoliaId}:${wallet}`);
    return { fetch: (url, args) => intents.fetch(new Request(url, args)) };
  } } };

  let simulations = 0;
  let receiptReads = 0;
  let mined;
  const blockNumber = 26_700_000;
  const confirmedBlock = makeBlock(blockNumber + 1, now / 1000 + 1);
  const txId = word(80);
  t.mock.method(globalThis, "fetch", async (endpoint, options) => {
    assert.equal(endpoint, "https://ethereum-sepolia-rpc.publicnode.com");
    return Response.json(JSON.parse(options.body).map(({ id, method, params }) => {
      if (method === "eth_chainId") return { id, result: quantity(ethereumSepoliaChainId) };
      if (method === "eth_getBlockByNumber") {
        return { id, result: params[0] === "latest" ? makeBlock(blockNumber, now / 1000) : confirmedBlock };
      }
      if (method === "eth_getTransactionByHash") return { id, result: mined?.transaction ?? null };
      if (method === "eth_getTransactionReceipt") {
        receiptReads++;
        return { id, result: mined?.receipt ?? null };
      }
      assert.equal(method, "eth_call");
      const [transaction, anchor] = params;
      assert.deepEqual(anchor, { blockHash: word(blockNumber), requireCanonical: true });
      if (transaction.from) {
        simulations++;
        assert.equal(transaction.from, wallet);
        assert.equal(transaction.to, router);
        assert.equal(transaction.value, quantity(inputAmount));
        return { id, result: callResult };
      }
      const result = {
        "0xc45a0155": word(factory), "0xad5c4648": word(weth), "0x0dfe1681": word(usdc),
        "0xd21220a7": word(weth), "0x313ce567": word(6), "0xe6a43905": word(pool), "0xd06ca61f": callResult,
      }[transaction.data.slice(0, 10)];
      assert(result);
      return { id, result };
    }));
  });
  const call = async (operation, args) => {
    const res = await worker.fetch(new Request("https://terminal.example/api/trade/onchain", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operation, args }),
    }), env);
    return { status: res.status, payload: await res.json() };
  };
  const request = { routeId: "sepolia-eth-usdc", amountIn: inputAmount.toString(), account: wallet, slippageBps: 50 };
  const quote = await call("quote_swap", request);
  assert.equal(quote.status, 200);
  const prepare = { ...request, minimumOut: quote.payload.minimumOut, expiresAt: quote.payload.expiresAt };
  const [prepared, retry] = await Promise.all([call("prepare_swap", prepare), call("prepare_swap", prepare)]);
  assert.equal(prepared.status, 200);
  assert.equal(prepared.payload.simulation.state, "passed");
  assert.deepEqual(prepared, retry);
  intents = new OnchainTradeIntents(state, {});
  assert.deepEqual(await call("prepare_swap", prepare), prepared);
  assert.equal(simulations, 1);

  const { intentId, transaction } = prepared.payload;
  const poll = { intentId, txId };
  assert.equal((await call("get_swap_status", poll)).payload.state, "pending");
  const evidence = { from: wallet, to: router, blockHash: confirmedBlock.hash, blockNumber: confirmedBlock.number };
  mined = { transaction: { ...evidence, hash: txId, input: transaction.data, value: transaction.value, chainId: quantity(ethereumSepoliaChainId) },
    receipt: { ...evidence, transactionHash: txId, status: "0x1", logs: [{
      address: usdc, transactionHash: txId, blockHash: confirmedBlock.hash, removed: false,
      topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", word(pool), word(wallet)], data: word(outputAmount),
    }] } };
  const confirmed = await call("get_swap_status", poll);
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.payload.state, "confirmed");
  assert.equal(confirmed.payload.amountOut, outputAmount.toString());
  intents = new OnchainTradeIntents(state, {});
  assert.deepEqual(await call("get_swap_status", poll), confirmed);
  assert.equal((await call("get_swap_status", { ...poll, txId: word(81) })).status, 409);
  assert.equal(receiptReads, 2);
});
