import assert from "node:assert/strict";
import test from "node:test";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { onchainRoutes, prepareOnchainSwap, quoteOnchainSwap, verifyOnchainSwap } from "../src/trade/onchain-swaps.js";

const at = 1_798_504_480_000;
const word = value => (typeof value === "string" && value.startsWith("0x") ? value.slice(2) : BigInt(value).toString(16)).padStart(64, "0");
const hex = (...values) => "0x" + values.map(word).join("");
const quantity = value => `0x${value.toString(16)}`;
const ethereumRoute = onchainRoutes.find(route => route.chain === "eip155:1");
const sepoliaRoute = onchainRoutes.find(route => route.chain === "eip155:11155111");
const solanaRoute = onchainRoutes.find(route => route.id === "solana-sol-usdc");

const ethereumNetworks = [
  { route: ethereumRoute, chainId: 1, explorer: "https://etherscan.io",
    weth: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", factory: "0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f",
    router: "0x7a250d5630b4cf539739df2c5dacb4c659f2488d" },
  { route: sepoliaRoute, chainId: 11155111, explorer: "https://sepolia.etherscan.io",
    weth: "0xfff9976782d46cc05630d1f6ebab18b2324d6b14", factory: "0xf62c03e08ada871a0beb309762e260a7a6a880e6",
    router: "0xee567fe1712faf6149d80da1e6934e354124cfe3" },
];

for (const { route, chainId, explorer, weth, factory, router } of ethereumNetworks) test(
  `${route.id} prepares an exact native swap and verifies only the finalized canonical wallet receipt and USDC transfer`, async () => {
  const { id: routeId, pool } = route;
  const account = "0x" + "1".repeat(40);
  const amount = 1_000_000_000_000_000n;
  const received = 80_000_000n;
  const usdc = route.output.address;
  const position = 26_700_000;
  const chainBlock = n => ({ number: quantity(n), hash: hex(n), parentHash: hex(n - 1), timestamp: quantity(at / 1000 + n - position) });
  const txId = hex(55);
  let finalized = position;
  let txn, receipt;
  let simulate = true;
  let reportedChain = chainId;
  const evmRpc = async requests => requests.map(req => {
    const units = req.params;
    if (req.method === "eth_chainId") return quantity(reportedChain);
    if (req.method === "eth_getBlockByNumber") return chainBlock(units[0] === "latest" ? position : units[0] === "finalized" ? finalized : Number(units[0]));
    if (req.method === "eth_getTransactionByHash") return txn;
    if (req.method === "eth_getTransactionReceipt") return receipt;
    assert.equal(req.method, "eth_call");
    assert.deepEqual(units[1], { blockHash: chainBlock(position).hash, requireCanonical: true });
    const call = units[0];
    const selector = call.data.slice(0, 10);
    switch (selector) {
      case "0xc45a0155": return hex(factory);
      case "0xad5c4648": return hex(weth);
      case "0xe6a43905": return hex(pool);
      case "0x0dfe1681": return hex(usdc);
      case "0xd21220a7": return hex(weth);
      case "0x313ce567": return hex(6);
      case "0xd06ca61f": return hex(32, 2, amount, received);
      case "0x7ff36ab5":
        assert.equal(call.from, account);
        assert.equal(call.to, router);
        assert.equal(call.value, quantity(amount));
        assert.equal(call.data, "0x7ff36ab5" + [79_000_000n, 128, account, (at + 20_000) / 1000, 2, weth, usdc].map(word).join(""));
        return simulate ? hex(32, 2, amount, received) : null;
      default: throw new Error("unexpected call " + selector);
    }
  });
  const options = { evmRpc, now: () => at + 1000 };
  const args = { routeId, amountIn: amount.toString(), slippageBps: 50 };
  const quote = await quoteOnchainSwap(args, options);
  assert.equal(quote.account, null);
  assert.equal(quote.chain, route.chain);
  assert.equal(quote.quoteSource.sourceUrl, `${explorer}/block/${position}`);
  assert.equal(quote.minimumOut, "79600000");
  assert.equal(quote.expiresAt, at + 60_000);
  await assert.rejects(prepareOnchainSwap({ ...args, account, minimumOut: "80000001" }, options), /minimum_out_unavailable/);
  await assert.rejects(prepareOnchainSwap({ ...args, account, expiresAt: at }, options), /quote_expired/);
  const request = { ...args, account, minimumOut: "79000000", expiresAt: at + 20_000 };
  simulate = false;
  await assert.rejects(prepareOnchainSwap(request, options), /swap_simulation_failed/);
  simulate = true;
  const prepared = await prepareOnchainSwap(request, options);
  assert.equal(prepared.minimumOut, request.minimumOut);
  assert.equal(prepared.expiresAt, request.expiresAt);
  assert.equal(prepared.recipient, account);
  assert.equal(prepared.transaction.chainId, chainId);
  assert.equal(prepared.simulation.state, "passed");

  const block = chainBlock(position + 1);
  txn = { hash: txId, from: account, to: router, blockNumber: block.number, blockHash: block.hash,
    chainId: quantity(chainId), value: quantity(amount), input: prepared.transaction.data };
  const log = { address: usdc, transactionHash: txId, blockHash: block.hash, removed: false,
    topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", hex(pool), hex(account)], data: hex(received) };
  receipt = { transactionHash: txId, from: account, to: router, blockNumber: block.number, blockHash: block.hash, status: "0x1", logs: [log] };
  assert.equal((await verifyOnchainSwap(prepared, txId, options)).reason, "awaiting_finality");
  finalized = position + 1;
  const verified = await verifyOnchainSwap(prepared, txId, options);
  assert.equal(verified.amountOut, received.toString());
  assert.equal(verified.sourceUrl, `${explorer}/tx/${txId}`);
  const otherChain = chainId === 1 ? 11155111 : 1;
  txn.chainId = quantity(otherChain);
  assert.equal((await verifyOnchainSwap(prepared, txId, options)).state, "mismatch");
  txn.chainId = quantity(chainId);
  reportedChain = otherChain;
  await assert.rejects(quoteOnchainSwap(args, options), /unavailable_chain_head/);
  await assert.rejects(verifyOnchainSwap(prepared, txId, options), /unavailable_chain_head/);
  reportedChain = chainId;
  txn.input = "0x";
  assert.equal((await verifyOnchainSwap(prepared, txId, options)).state, "mismatch");
  txn.input = prepared.transaction.data;
  receipt.logs[0].topics[2] = hex(99);
  assert.equal((await verifyOnchainSwap(prepared, txId, options)).reason, "recipient_output_unverified");
});

test("Solana simulates the exact Raydium message and verifies only its finalized recipient ATA delta", async () => {
  const signer = Keypair.fromSeed(Uint8Array.from({ length: 32 }, (_, i) => i));
  const account = signer.publicKey.toBase58();
  const amountIn = "10000000";
  const slot = 480_000_000;
  const blockhash = new PublicKey(Uint8Array.from({ length: 32 }, (_, i) => i + 8)).toBase58();
  const lastValidBlockHeight = 455_000_000;
  const usdc = solanaRoute.output.address;
  const wsol = "So11111111111111111111111111111111111111112";
  const raydium = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
  const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const authority = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";
  const keys = ["DQyrAcCrDXQ7NeoqGgDCZwBvWDcYmFCjSb9JtteuvPpz", "HLmqeL62xR1QoZ1HKKbXRrdN1p3phKpxRMb2VVopvBBz", wsol, usdc];
  const genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
  const info = (owner, bytes) => ({ owner, executable: false, data: [bytes.toString("base64"), "base64"] });
  const pool = Buffer.alloc(752);
  for (const [offset, value] of [[0, 6], [8, 254], [32, 9], [40, 6], [176, 25], [184, 10000], [192, 1], [200, 1]]) pool.writeBigUInt64LE(BigInt(value), offset);
  keys.forEach((key, index) => new PublicKey(key).toBuffer().copy(pool, 336 + index * 32));
  function vault(mint, amount) {
    const buffer = Buffer.alloc(165);
    new PublicKey(mint).toBuffer().copy(buffer, 0);
    new PublicKey(authority).toBuffer().copy(buffer, 32);
    buffer.writeBigUInt64LE(amount, 64);
    buffer[108] = 1;
    return info(token, buffer);
  }
  function mint(decimals) {
    const buffer = Buffer.alloc(82);
    buffer[44] = decimals;
    buffer[45] = 1;
    return info(token, buffer);
  }
  let simulations = 0;
  let receipt = null;
  let cluster = genesis;
  const solanaRpc = async (method, params) => {
    switch (method) {
      case "getGenesisHash": return cluster;
      case "getMultipleAccounts":
        assert.deepEqual(params[0], [solanaRoute.pool, ...keys]);
        return { context: { slot }, value: [info(raydium, pool), vault(wsol, 1_000_000_000_001n), vault(usdc, 61_000_000_001n), mint(9), mint(6)] };
      case "getBlockTime": return at / 1000;
      case "getLatestBlockhash": return { context: { slot: slot + 1 }, value: { blockhash, lastValidBlockHeight } };
      case "simulateTransaction": {
        simulations++;
        const [wire, simulation] = params;
        const txn = Transaction.from(Buffer.from(wire, "base64"));
        assert.equal(txn.feePayer.toBase58(), account);
        assert.equal(txn.recentBlockhash, blockhash);
        assert.equal(txn.signature, null);
        assert.deepEqual(simulation, { commitment: "confirmed", encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, minContextSlot: slot + 1 });
        return { context: { slot: slot + 2 }, value: { err: null } };
      }
      case "getSlot": return slot + 4;
      case "getTransaction":
        assert.deepEqual(params[1], { commitment: "finalized", encoding: "base64", maxSupportedTransactionVersion: 0 });
        return receipt;
      default: throw new Error("unexpected call " + method);
    }
  };
  const options = { solanaRpc, now: () => at + 1000 };
  const args = { routeId: solanaRoute.id, amountIn, slippageBps: 50 };
  const quote = await quoteOnchainSwap(args, options);
  assert.equal(simulations, 0);
  assert.equal(quote.expectedOut, "608468");
  assert.equal(quote.minimumOut, "605425");
  const prepared = await prepareOnchainSwap({ ...args, account, minimumOut: quote.minimumOut, expiresAt: quote.expiresAt }, options);
  assert.equal(simulations, 1);
  assert.equal(prepared.recipient, account);
  assert.equal(prepared.transaction.lastValidBlockHeight, lastValidBlockHeight);
  const txn = Transaction.from(Buffer.from(prepared.transaction.serializedTransaction, "base64"));
  const instruction = txn.instructions.at(-1);
  assert.equal(instruction.programId.toBase58(), raydium);
  assert.equal(instruction.data[0], 16);
  assert.equal(instruction.data.readBigUInt64LE(1).toString(), amountIn);
  assert.equal(instruction.data.readBigUInt64LE(9).toString(), prepared.minimumOut);
  const output = instruction.keys[6].pubkey;
  const outputIndex = txn.compileMessage().accountKeys.findIndex(key => key.equals(output));
  txn.sign(signer);
  const txId = bs58.encode(txn.signature);
  assert.equal((await verifyOnchainSwap(prepared, txId, options)).state, "pending");
  const finalBalance = { accountIndex: outputIndex, mint: usdc, owner: account, uiTokenAmount: { amount: prepared.expectedOut, decimals: 6 } };
  receipt = { slot: slot + 3, blockTime: at / 1000 + 1, transaction: [txn.serialize().toString("base64"), "base64"],
    meta: { err: null, preTokenBalances: [], postTokenBalances: [finalBalance] } };
  assert.equal((await verifyOnchainSwap(prepared, txId, options)).amountOut, prepared.expectedOut);
  finalBalance.owner = signer.publicKey.toBase58().slice(1);
  await assert.rejects(verifyOnchainSwap(prepared, txId, options), /invalid_chain_receipt/);
  finalBalance.owner = account;
  const changed = Transaction.from(txn.serialize());
  changed.instructions.at(-1).data.writeBigUInt64LE(1n, 9);
  receipt.transaction[0] = changed.serialize({ requireAllSignatures: true, verifySignatures: false }).toString("base64");
  assert.equal((await verifyOnchainSwap(prepared, txId, options)).reason, "transaction_intent_mismatch");
  cluster = "another_genesis";
  await assert.rejects(prepareOnchainSwap({ ...args, account }, options), /unavailable_chain_head/);
});
