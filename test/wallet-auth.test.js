import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import bs58 from "bs58";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import worker from "../src/index.js";
import { OnchainTradeIntents } from "../src/trade/onchain-execution.js";
import { ethereumSepoliaId } from "../src/onchain/network-ids.js";
import { WalletAuth, handleWalletAuth, walletTradeAccount } from "../src/trade/wallet-auth.js";
import {
  TRADE_MCP_PATH, WALLET_CHALLENGE_PATH, WALLET_EXCHANGE_PATH, encodeWalletBytes, tradeScopes,
} from "../src/trade/wallet-auth-contract.js";
import { connectWalletMcpTrade, runWalletMcpSwap, walletMcpAuth, walletSwapStatus } from "../src/trade/wallet-mcp-client.js";

const origin = "https://terminal.example.test";
const serverUrl = origin + TRADE_MCP_PATH;

function durableState(database) {
  return { storage: {
    sql: { exec(statement, ...args) {
      const query = database.prepare(statement);
      if (query.columns().length) return { toArray: () => query.all(...args) };
      query.run(...args);
      return { toArray: () => [] };
    } },
    transactionSync(callback) {
      database.exec("BEGIN");
      try {
        const result = callback();
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  } };
}

async function localWalletAuth(t) {
  const directory = await mkdtemp(join(tmpdir(), "terminal-wallet-auth-"));
  const file = join(directory, "auth.sqlite");
  let database;
  let durable;
  function restart() {
    database?.close();
    database = new DatabaseSync(file);
    durable = new WalletAuth(durableState(database));
  }
  restart();
  t.after(async () => {
    database.close();
    await rm(directory, { recursive: true });
  });
  const env = {
    WALLET_AUTH_ORIGIN: origin,
    WALLET_AUTH: { getByName: name => {
      assert.equal(name, origin);
      return { fetch: (input, init) => durable.fetch(new Request(input, init)) };
    } },
  };
  const request = async (input, init) => {
    const req = new Request(input, init);
    if (new URL(req.url).pathname !== TRADE_MCP_PATH) return handleWalletAuth(req, env);
    const account = await walletTradeAccount(req, env);
    if (!account) return new Response(null, { status: 401 });
    return createMcpHandler(() => {
      const server = new McpServer({ name: "wallet-auth-test", version: "1.0.0" });
      server.registerTool("whoami", { description: "Expose verified account to the test only." }, () =>
        ({ content: [{ type: "text", text: account.accountId }], structuredContent: account }));
      return server;
    }, { legacy: "stateless" }).fetch(req);
  };
  function post(path, body, extraHeaders) {
    return request(origin + path, {
      method: "POST", headers: { "Content-Type": "application/json", ...extraHeaders }, body: JSON.stringify(body),
    });
  }
  return { env, request, post, restart, readSessions: () => database.prepare("SELECT * FROM wallet_sessions").all() };
}

function ethereum() {
  const signer = privateKeyToAccount(generatePrivateKey());
  return { chain: "ethereum", address: signer.address, signMessage: message => signer.signMessage({ message }) };
}

function solana() {
  const pair = generateKeyPairSync("ed25519");
  const address = bs58.encode(Buffer.from(pair.publicKey.export({ format: "jwk" }).x, "base64url"));
  return { chain: "solana", address, signMessage: message => sign(null, message, pair.privateKey) };
}

for (const init of [ethereum, solana]) test(`${init.name} wallet signs in and automatically refreshes over MCP`, async t => {
  const harness = await localWalletAuth(t);
  const key = init();
  let signatures = 0;
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const signer = { ...key, signMessage: input => {
    signatures++;
    return key.signMessage(input);
  } };
  const client = await connectWalletMcpTrade({ serverUrl, signer, fetch: harness.request });
  t.after(() => client.close());
  let verified = (await client.callTool({ name: "whoami", arguments: {} })).structuredContent;
  assert.equal(signatures, 1);
  assert.equal(verified.chain, key.chain);
  assert.equal(verified.address, key.chain === "ethereum" ? key.address.toLowerCase() : key.address);
  assert.equal(verified.accountId, verified.network + ":" + verified.address);
  assert.deepEqual(verified.scopes, tradeScopes);
  assert.equal(harness.readSessions().length, 1);
  harness.restart();
  assert.deepEqual((await client.callTool({ name: "whoami", arguments: {} })).structuredContent, verified);
  now = verified.expiresAt;
  verified = (await client.callTool({ name: "whoami", arguments: {} })).structuredContent;
  assert.equal(signatures, 2);
  assert.ok(verified.expiresAt > now);
  assert.equal(harness.readSessions().length, 1);
});

test("challenge exchange is atomic and bearer tokens are restricted to the exact audience", async t => {
  const harness = await localWalletAuth(t);
  const { env, post, restart } = harness;
  const key = ethereum();
  assert.equal((await post(WALLET_CHALLENGE_PATH, { chain: key.chain, address: key.address, scopes: ["trade:send"] })).status, 400);
  assert.equal((await post(WALLET_CHALLENGE_PATH, { chain: key.chain, address: key.address }, { Origin: "https://elsewhere.example" })).status, 403);
  const result = await post(WALLET_CHALLENGE_PATH, { chain: key.chain, address: key.address });
  assert.equal(result.headers.get("Cache-Control"), "no-store");
  const challenge = await result.json();
  assert.equal(challenge.audience, serverUrl);
  assert.ok(challenge.message.includes("Chain ID: 1"));
  restart();

  const foreignSig = await ethereum().signMessage(challenge.message);
  assert.equal((await post(WALLET_EXCHANGE_PATH, { id: challenge.id, signature: foreignSig })).status, 401);
  const altered = await key.signMessage(challenge.message.replaceAll("/mcp/trade", "/mcp/execution"));
  assert.equal((await post(WALLET_EXCHANGE_PATH, { id: challenge.id, signature: altered })).status, 401);
  const signature = await key.signMessage(challenge.message);
  const exchanged = await Promise.all(Array.from({ length: 2 }, () => post(WALLET_EXCHANGE_PATH, { id: challenge.id, signature })));
  assert.deepEqual(exchanged.map(response => response.status).sort(), [200, 401]);
  const { accessToken, account } = await exchanged.find(response => response.ok).json();
  assert.equal(harness.readSessions().length, 1);
  assert.equal(harness.readSessions()[0].audience, serverUrl);
  assert.ok(!JSON.stringify(harness.readSessions()).includes(accessToken));
  const auth = headers => ({ headers: { Authorization: "Bearer " + accessToken, ...headers } });
  const validate = (url, headers) => walletTradeAccount(new Request(url, auth(headers)), env);
  assert.deepEqual(await validate(serverUrl), account);
  assert.equal(await validate(origin + "/mcp/execution"), null);
  assert.equal(await validate("https://other.example.test/mcp/trade"), null);
  assert.equal(await validate(serverUrl + "?audience=other"), null);
  assert.equal(await validate(serverUrl, { Origin: "https://other.example.test" }), null);
});

test("expired and tampered Solana challenges cannot authorize a session", async t => {
  const harness = await localWalletAuth(t);
  const key = solana();
  const input = { chain: key.chain, address: key.address };
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const request = await harness.post(WALLET_CHALLENGE_PATH, input);
  const first = await request.json();
  assert.ok(first.message.includes("Chain ID: solana:mainnet"));
  const proof = message => encodeWalletBytes(key.signMessage(new TextEncoder().encode(message)));
  const tampered = first.message.replace("solana:mainnet", "solana:devnet");
  assert.equal((await harness.post(WALLET_EXCHANGE_PATH, { id: first.id, signature: proof(tampered) })).status, 401);
  now = first.expiresAt;
  assert.equal((await harness.post(WALLET_EXCHANGE_PATH, { id: first.id, signature: proof(first.message) })).status, 401);

  let signatures = 0;
  const provider = walletMcpAuth({ serverUrl, signer: { ...key, signMessage: message => { signatures++; return key.signMessage(message); } },
    fetch: async (input, init) => {
      const response = await harness.request(input, init);
      const challenge = await response.json();
      return Response.json({ ...challenge, message: challenge.message.replace("prepare unsigned swaps", "authorize a transfer") });
    } });
  await assert.rejects(provider.token(), /invalid_wallet_challenge/);
  assert.equal(signatures, 0);
  assert.equal(harness.readSessions().length, 0);
});

test("the agent connector preserves its intent before invoking an external signer and recovers status by transaction ID", async () => {
  const wallet = ethereum();
  const request = { routeId: "ethereum-eth-usdc", amountIn: "1000000000000000", slippageBps: 50 };
  const quote = { ...request, chain: "eip155:1", account: wallet.address.toLowerCase(), minimumOut: "10000", expiresAt: Date.now() + 45_000 };
  const prepared = { ...quote, intentId: "intent:test", simulation: { state: "passed" },
    transaction: { kind: "evm", chainId: 1, from: quote.account, value: "0x" + BigInt(request.amountIn).toString(16) } };
  const txId = "0x" + "1".repeat(64);
  const calls = [];
  let statusAvailable = false;
  const client = { callTool: async ({ name, arguments: input }) => {
    calls.push(name);
    if (name === "quote_swap") return { structuredContent: quote };
    if (name === "prepare_swap") {
      assert.equal(input.minimumOut, quote.minimumOut);
      assert.equal(input.expiresAt, quote.expiresAt);
      return { structuredContent: prepared };
    }
    assert.equal(name, "get_swap_status");
    assert.deepEqual(input, { intentId: prepared.intentId, txId });
    return statusAvailable ? { structuredContent: { state: "confirmed", txId } } : { isError: true };
  } };
  const records = [];
  const result = await runWalletMcpSwap(client, { ...request, wallet, record: value => records.push(value),
    signAndBroadcast: ({ intent }) => {
      assert.deepEqual(intent, prepared);
      assert.deepEqual(records, [{ intentId: prepared.intentId, txId: null }]);
      return txId;
    },
  });
  assert.deepEqual(result, { intentId: prepared.intentId, txId, status: null, error: "status_unavailable" });
  assert.deepEqual(records.at(-1), { intentId: prepared.intentId, txId });
  statusAvailable = true;
  assert.equal((await walletSwapStatus(client, result)).state, "confirmed");
  assert.deepEqual(calls, ["quote_swap", "prepare_swap", "get_swap_status", "get_swap_status"]);
});

test("the Worker trade MCP allows the wallet's route and rejects cross-wallet or cross-chain requests", async t => {
  const { env } = await localWalletAuth(t);
  let rpcRequests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    rpcRequests++;
    return new Response(null, { status: 503 });
  });
  const unauthorized = await worker.fetch(new Request(serverUrl, { method: "POST" }), env);
  assert.equal(unauthorized.status, 401);
  const tools = ["list_trade_routes", "quote_swap", "prepare_swap", "get_swap_status"];
  for (const signer of [{ ...ethereum(), network: ethereumSepoliaId }, ethereum(), solana()]) {
    const isSepolia = signer.network === ethereumSepoliaId;
    const routeId = "sepolia-eth-usdc";
    let signatures = 0;
    let rejectNextToken = false;
    const client = await connectWalletMcpTrade({ serverUrl, signer: { ...signer, signMessage: input => {
      signatures++;
      return signer.signMessage(input);
    } }, fetch: (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname === TRADE_MCP_PATH && rejectNextToken) {
        rejectNextToken = false;
        return new Response(null, { status: 401 });
      }
      return worker.fetch(request, env);
    } });
    t.after(() => client.close());
    assert.equal(signatures, 1);
    rejectNextToken = true;
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), tools);
    assert.equal(signatures, 2);
    const listing = await client.callTool({ name: "list_trade_routes", arguments: {} });
    assert.deepEqual(listing.structuredContent.routes.map(route => route.id), isSepolia ? [routeId] : []);
    const base = { amountIn: "100000000", slippageBps: 50 };
    const beforeQuote = rpcRequests;
    const ownRoute = await client.callTool({ name: "quote_swap", arguments: { ...base, routeId } });
    assert.equal(ownRoute.structuredContent.error.code, isSepolia ? "route_unavailable" : "wallet_mismatch");
    assert.equal(rpcRequests > beforeQuote, isSepolia);
    const beforeDenied = rpcRequests;
    const mismatch = await client.callTool({ name: "quote_swap", arguments: { ...base, routeId, account: ethereum().address } });
    assert.equal(mismatch.isError, true);
    assert.ok(["wallet_mismatch", "invalid_request"].includes(mismatch.structuredContent.error.code));
    for (const blocked of ["ethereum-eth-usdc", "solana-sol-usdc"]) {
      const denied = await client.callTool({ name: "quote_swap", arguments: { ...base, routeId: blocked } });
      assert.equal(denied.isError, true);
      assert.equal(denied.structuredContent.error.code, "trade_route_disabled");
    }
    assert.equal(rpcRequests, beforeDenied);
  }
});

test("browser and durable intent boundaries reject real-funds quotes and preparation before RPC", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const target = new OnchainTradeIntents(durableState(db), {});
  const fetcher = t.mock.method(globalThis, "fetch", () => assert.fail("Disabled trade routes never reach an RPC"));
  const env = { ONCHAIN_TRADE: { getByName: () => assert.fail("Disabled routes never reach the intent object") } };
  const url = origin + "/api/trade/onchain";
  const listing = await worker.fetch(new Request(url), env).then(response => response.json());
  assert.deepEqual(listing.routes.map(route => [route.id, route.chain, route.testnet]), [
    ["sepolia-eth-usdc", ethereumSepoliaId, true],
  ]);
  for (const [routeId, account] of [["ethereum-eth-usdc", ethereum().address], ["solana-sol-usdc", solana().address],
    ["solana-neet-sol", solana().address]]) {
    const args = { routeId, account, amountIn: "100000000", slippageBps: 50 };
    for (const operation of ["quote_swap", "prepare_swap"]) {
      const requestArgs = operation === "prepare_swap" ? { ...args, minimumOut: "1", expiresAt: Date.now() + 10000 } : args;
      const response = await worker.fetch(new Request(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operation, args: requestArgs }),
      }), env);
      assert.equal(response.status, 403, routeId);
      assert.equal((await response.json()).error.code, "trade_route_disabled");
    }
    assert.equal((await target.prepare({ ...args, expiresAt: Date.now() + 10000 })).body.error.code, "trade_route_disabled");
  }
  assert.equal(fetcher.mock.callCount(), 0);
});
