import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";
import { createPublicClient, createWalletClient, decodeFunctionData, http, parseAbi, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import worker from "../src/index.js";
import { ethereumSepoliaId } from "../src/onchain/network-ids.js";
import { OnchainTradeIntents } from "../src/trade/onchain-execution.js";
import { sepoliaSwapRoute } from "../src/trade/onchain-ethereum.js";
import { WalletAuth } from "../src/trade/wallet-auth.js";
import { connectWalletMcpTrade, runWalletMcpSwap, walletSwapStatus } from "../src/trade/wallet-mcp-client.js";

const upstream = "https://ethereum-sepolia-rpc.publicnode.com";
const router = "0xee567fe1712faf6149d80da1e6934e354124cfe3";
const weth = "0xfff9976782d46cc05630d1f6ebab18b2324d6b14";
const routerAbi = parseAbi(["function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[])"]);
const erc20Abi = parseAbi(["function balanceOf(address owner) view returns (uint256)"]);
const nativeFetch = globalThis.fetch;
const forkBlockInput = process.argv[2];
if (forkBlockInput && !/^[1-9]\d*$/.test(forkBlockInput)) throw new Error("Pass a Sepolia block number as the first argument.");
const upstreamRead = createPublicClient({ chain: sepolia, transport: http(upstream, { retryCount: 0, timeout: 12_000 }) });
const forkBlock = forkBlockInput ? BigInt(forkBlockInput) : await upstreamRead.getBlockNumber();

const portFinder = createServer();
portFinder.listen(0, "127.0.0.1");
await once(portFinder, "listening");
const { port } = portFinder.address();
await new Promise((resolve, reject) => portFinder.close(error => error ? reject(error) : resolve()));
const localRpc = "http://127.0.0.1:" + port;

const anvil = spawn(process.env.ANVIL_BIN || "anvil", [
  "--host", "127.0.0.1", "--port", String(port), "--accounts", "0", "--silent",
  "--chain-id", String(sepolia.id), "--fork-url", upstream, "--fork-block-number", String(forkBlock),
  "--retries", "1", "--no-storage-caching",
], { stdio: ["ignore", "ignore", "inherit"] });
const childClosed = new Promise(resolve => anvil.once("close", resolve));
let startupError;
anvil.on("error", error => { startupError = error; });

const forkClient = createPublicClient({ chain: sepolia, transport: http(localRpc, { retryCount: 0, timeout: 9_000 }) });
const rpc = (method, params = []) => forkClient.request({ method, params });
const databases = [];
let client;

function localBinding(ObjectType) {
  const objects = new Map();
  return {
    getByName(name) {
      if (!objects.has(name)) {
        const db = new DatabaseSync(":memory:");
        databases.push(db);
        objects.set(name, new ObjectType({ storage: {
          sql: { exec(statement, ...args) {
            const query = db.prepare(statement);
            if (query.columns().length) return { toArray: () => query.all(...args) };
            query.run(...args);
            return { toArray: () => [] };
          } },
          transactionSync(run) {
            db.exec("BEGIN");
            try {
              const result = run();
              db.exec("COMMIT");
              return result;
            } catch (error) {
              db.exec("ROLLBACK");
              throw error;
            }
          },
        } }, {}));
      }
      return { fetch: (input, init) => objects.get(name).fetch(new Request(input, init)) };
    },
  };
}

try {
  const deadline = Date.now() + 25_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (startupError) throw startupError;
    if (anvil.exitCode !== null) throw new Error("Anvil exited while opening the Sepolia fork.");
    ready = await forkClient.getChainId().then(id => id === sepolia.id).catch(() => false);
    if (ready) break;
    await setTimeout(250);
  }
  assert.ok(ready, "Anvil must serve the expected Sepolia chain on loopback.");
  assert.equal(await forkClient.getBlockNumber(), forkBlock);
  assert.deepEqual(await rpc("eth_accounts"), [], "The node must have no unlocked accounts.");

  const account = privateKeyToAccount(generatePrivateKey());
  await rpc("anvil_setBalance", [account.address, toHex(10n ** 18n)]);
  const nowSeconds = BigInt(Math.floor(Date.now() / 1000));
  const forkTime = (await forkClient.getBlock()).timestamp;
  await rpc("evm_setNextBlockTimestamp", [toHex(nowSeconds > forkTime ? nowSeconds : forkTime + 1n)]);
  await rpc("evm_mine");
  const stateBefore = await forkClient.readContract({
    address: sepoliaSwapRoute.output.address, abi: erc20Abi, functionName: "balanceOf", args: [account.address],
  });
  const walletClient = createWalletClient({ account, chain: sepolia, transport: http(localRpc, { retryCount: 0, timeout: 9_000 }) });

  // Redirect the app's exact Sepolia adapter to the fork. Deny any other network call from the app or signer.
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.href.replace(/\/$/, "") === upstream) return nativeFetch(localRpc, init);
    if (url.origin === localRpc) return nativeFetch(input, init);
    throw new Error("Unexpected network request from the isolated trade harness.");
  };

  const workerOrigin = "http://127.0.0.1:7331";
  const env = { WALLET_AUTH: localBinding(WalletAuth), ONCHAIN_TRADE: localBinding(OnchainTradeIntents) };
  const workerFetch = (input, init) => {
    const request = new Request(input, init);
    assert.equal(new URL(request.url).origin, workerOrigin);
    return worker.fetch(request, env);
  };
  client = await connectWalletMcpTrade({ serverUrl: workerOrigin + "/mcp/trade", fetch: workerFetch, signer: {
    chain: "ethereum", network: ethereumSepoliaId, address: account.address,
    signMessage: message => account.signMessage({ message }),
  } });
  const catalog = await client.callTool({ name: "list_trade_routes", arguments: {} });
  assert.deepEqual(catalog.structuredContent?.routes.map(route => route.id), [sepoliaSwapRoute.id]);

  const input = "1000000000000000";
  const records = [];
  let quote;
  const result = await runWalletMcpSwap(client, { routeId: sepoliaSwapRoute.id, amountIn: input, slippageBps: 50,
    wallet: { chain: "ethereum", network: ethereumSepoliaId, address: account.address },
    record: record => records.push(record),
    signAndBroadcast: async ({ intent, quote: quoted }) => {
      const { chainId, to, value, data } = intent.transaction;
      const decoded = decodeFunctionData({ abi: routerAbi, data });
      const [minOut, path, recipient, expiresAt] = decoded.args;
      assert.equal(decoded.functionName, "swapExactETHForTokens");
      assert.equal(chainId, sepolia.id);
      assert.equal(to.toLowerCase(), router);
      assert.equal(BigInt(value).toString(), input);
      assert.equal(minOut.toString(), intent.minimumOut);
      assert.deepEqual(path.map(address => address.toLowerCase()), [weth, sepoliaSwapRoute.output.address]);
      assert.equal(recipient.toLowerCase(), account.address.toLowerCase());
      assert.equal(expiresAt * 1000n, BigInt(intent.expiresAt));
      quote = quoted;
      return walletClient.sendTransaction({ to, value: BigInt(value), data });
    },
  });
  assert.equal(result.error, null, result.error ?? undefined);
  assert.ok(result.txId);
  assert.deepEqual(records, [{ intentId: result.intentId, txId: null }, { intentId: result.intentId, txId: result.txId }]);
  await rpc("anvil_mine", ["0x42"]);
  const [verified, receipt, stateAfter] = await Promise.all([
    walletSwapStatus(client, result),
    forkClient.getTransactionReceipt({ hash: result.txId }),
    forkClient.readContract({ address: sepoliaSwapRoute.output.address, abi: erc20Abi, functionName: "balanceOf", args: [account.address] }),
  ]);
  assert.equal(verified.state, "confirmed", verified.reason ?? undefined);
  assert.equal(receipt.status, "success");
  assert.equal(stateAfter - stateBefore, BigInt(verified.amountOut));
  assert.ok(stateAfter - stateBefore >= BigInt(quote.minimumOut));
  console.log(JSON.stringify({
    mode: "isolated-sepolia-fork", forkBlock: String(forkBlock), route: sepoliaSwapRoute.id, chainId: sepolia.id,
    wallet: account.address, inputWei: input, expectedUsdcUnits: quote.expectedOut, minimumUsdcUnits: quote.minimumOut,
    receivedUsdcUnits: verified.amountOut, gasWei: String(receipt.gasUsed * receipt.effectiveGasPrice),
    localTransaction: result.txId, verified: verified.state,
  }, null, 2));
} finally {
  globalThis.fetch = nativeFetch;
  await client?.close();
  for (const db of databases) db.close();
  anvil.kill();
  await childClosed;
}
