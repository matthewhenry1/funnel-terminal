import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";
import { queryHoldings, queryPortfolio } from "../src/onchain/portfolio.js";
import { solanaMainnetGenesis } from "../src/onchain/network-ids.js";
import { ethereumSwapRoute } from "../src/trade/onchain-ethereum.js";
import { solanaSwapRoute } from "../src/trade/onchain-solana.js";

const evmAccount = "0x" + "ab".repeat(20);
const solanaAccount = "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9NmNhvrZU5";
const now = () => 1_800_000_000_000;

test("Portfolio reads exact Ethereum units from one canonical finalized block", async () => {
  const hash = "0x" + "aa".repeat(32);
  const anchor = { number: "0x1a", hash, parentHash: "0x" + "ab".repeat(32), timestamp: "0x" + (now() / 1000 - 600).toString(16) };
  const pinnedState = { blockHash: hash, requireCanonical: true };
  const evmRpc = async ([method, blockRequest]) => {
    if (method.method === "eth_chainId") {
      assert.deepEqual(blockRequest, { method: "eth_getBlockByNumber", params: ["finalized", false] });
      return ["0x1", anchor];
    }
    if (method.method === "eth_getBalance") {
      assert.deepEqual(method.params, [evmAccount, pinnedState]);
      return ["0xde0b6b3a7640001"];
    }
    assert.deepEqual(method, { method: "eth_call", params: [{ to: ethereumSwapRoute.output.address,
      data: "0x70a08231" + evmAccount.slice(2).padStart(64, "0") }, pinnedState] });
    return ["0x" + (4_500_001n).toString(16).padStart(64, "0")];
  };
  const snapshot = await queryPortfolio("ethereum", "0x" + evmAccount.slice(2).toUpperCase(), { evmRpc, now });
  assert.equal(snapshot.status, "observed");
  assert.equal(snapshot.account, evmAccount);
  assert.equal(snapshot.retrievedAt, now());
  assert.deepEqual(snapshot.balances.map(row => [row.symbol, row.amountRaw, row.observation.position, row.observation.observedAt]),
    [["ETH", "1000000000000000001", 26, now() - 600_000], ["USDC", "4500001", 26, now() - 600_000]]);
  assert.equal(snapshot.balances[0].observation.isStale, false);
});

test("Portfolio sums canonical Solana USDC across token accounts and keeps each slot's provenance", async () => {
  const mint = solanaSwapRoute.output.address;
  const tokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const asset = (pubkey, amount) => ({ pubkey, account: { owner: tokenProgram, data: { parsed: { type: "account",
    info: { mint, owner: solanaAccount, tokenAmount: { amount, decimals: 6 } } } } } });
  const assets = [asset(mint, "9007199254740993"), asset("So11111111111111111111111111111111111111112", "9")];
  const solanaRpc = async (method, params) => {
    if (method === "getGenesisHash") return solanaMainnetGenesis;
    if (method === "getBalance") {
      assert.deepEqual(params, [solanaAccount, { commitment: "finalized" }]);
      return { context: { slot: 25 }, value: 1_500_000_008 };
    }
    if (method === "getTokenAccountsByOwner") {
      assert.deepEqual(params, [solanaAccount, { mint }, { commitment: "finalized", encoding: "jsonParsed" }]);
      return { context: { slot: 26 }, value: assets };
    }
    assert.equal(method, "getBlockTime");
    return params[0] === 25 ? now() / 1000 - 155 : null;
  };
  const snapshot = await queryPortfolio("solana", solanaAccount, { solanaRpc, now });
  assert.equal(snapshot.status, "observed");
  assert.deepEqual(snapshot.balances.map(row => [row.symbol, row.amountRaw, row.observation.position, row.observation.isStale]),
    [["SOL", "1500000008", 25, true], ["USDC", "9007199254741002", 26, null]]);
  assets[1].account.data.parsed.info.owner = mint;
  const partial = await queryPortfolio("solana", solanaAccount, { solanaRpc, now });
  assert.equal(partial.status, "partial");
  assert.equal(partial.balances[1].amountRaw, null);
  assert.equal(partial.balances[1].observation, null);
  assets.splice(0);
  const empty = await queryPortfolio("solana", solanaAccount, { solanaRpc, now });
  assert.equal(empty.balances[1].amountRaw, "0");
  assert.equal(empty.balances[1].observation.position, 26);
});

test("Portfolio routes the app shell and rejects invalid reads without contacting the chain", async () => {
  const base = "https://terminal.example";
  const app = { ASSETS: { fetch: async request => new Response(new URL(request.url).pathname) } };
  const read = (path, init) => worker.fetch(new Request(base + path, init), app);
  assert.equal(await (await read("/portfolio")).text(), "/");
  assert.equal(await (await read("/portfolio/")).text(), "/");
  assert.equal((await read("/portfolio/extra")).status, 404);
  const wrongNetwork = await read(`/api/portfolio?network=solana&account=${evmAccount}`);
  assert.equal(wrongNetwork.status, 400);
  assert.equal(wrongNetwork.headers.get("cache-control"), "private, no-store");
  assert.equal((await read(`/api/portfolio?network=ethereum&account=${evmAccount}&account=${evmAccount}`)).status, 400);
  assert.equal((await read(`/api/portfolio?network=ethereum&account=${evmAccount}`, { headers: { Origin: "https://other.example" } })).status, 403);
  assert.equal((await read(`/api/portfolio?network=ethereum&account=${evmAccount}`, { method: "POST" })).status, 405);
});

test("Holdings preserve per-chain assets and show unavailable finality without losing other rows", async () => {
  const ids = new Map([["eip155:1", "0x1"], ["eip155:10", "0xa"], ["eip155:8453", "0x2105"]]);
  const hash = "0x" + "11".repeat(32);
  const anchor = { hash, parentHash: "0x" + "22".repeat(32), number: "0x11", timestamp: "0x" + (now() / 1000 - 60).toString(16) };
  function rpcForChain(chain) {
    return async ([request]) => {
      if (request.method === "eth_chainId") return [ids.get(chain), anchor];
      assert.deepEqual(request.params[1], { blockHash: hash, requireCanonical: true });
      return [request.method === "eth_getBalance" ? "0x1" : "0x" + "0".repeat(64)];
    };
  }
  const positions = await queryHoldings("ethereum", evmAccount, { now, evmRpc: rpcForChain("eip155:1"), rpcForChain });
  assert.equal(positions.status, "partial");
  const usdc = positions.balances.filter(row => row.symbol === "USDC");
  assert.deepEqual(usdc.map(row => row.chain), ["eip155:1", "eip155:10", "eip155:8453"]);
  assert.equal(new Set(usdc.map(row => row.address)).size, 3);
  assert.ok(usdc.every(row => row.amountRaw === "0" && row.observation.position === 17));
  assert.equal(positions.balances.find(row => row.chain === "eip155:4663").amountRaw, null);
});
