import { alphaRpc, blockRequest, blockTag, parseBlock, quantity } from "../onchain/robinhood-launches.js";
import { ethereumMainnetId } from "../onchain/network-ids.js";
import { parseAmount, swapTerms } from "./onchain-values.js";

const router = "0x7a250d5630b4cf539739df2c5dacb4c659f2488d";
const factory = "0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f";
const weth = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
const usdc = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const pair = "0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc";
const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const evmAddress = /^0x[0-9a-f]{40}$/i;
const transactionHash = /^0x[0-9a-f]{64}$/i;
const hexWord = /^0x[0-9a-f]{64}$/i;
const explorer = "https://etherscan.io";
const defaultRpc = requests => alphaRpc(requests, fetch, "https://eth.api.pocket.network");

export const ethereumSwapRoute = Object.freeze({ id: "ethereum-eth-usdc", chain: ethereumMainnetId, venue: "Uniswap v2", pool: pair,
  input: Object.freeze({ symbol: "ETH", decimals: 18, address: null }),
  output: Object.freeze({ symbol: "USDC", decimals: 6, address: usdc }), maxAmountIn: "1000000000000000000" });

const word = value => (typeof value === "bigint" ? value.toString(16) : value.slice(2)).padStart(64, "0");
const eq = (value, expected) => typeof value === "string" && value.toLowerCase() === expected.toLowerCase();

function ethereumAccount(account) {
  if (typeof account !== "string" || !evmAddress.test(account) || BigInt(account) === 0n) throw new Error("invalid_wallet_account");
  return account.toLowerCase();
}

function amountsOut(value, input) {
  if (typeof value !== "string" || !/^0x[0-9a-f]{256}$/i.test(value)) throw new Error("invalid_quote");
  const [offset, length, paid, received] = value.slice(2).match(/.{64}/g).map(part => BigInt("0x" + part));
  if (offset !== 32n || length !== 2n || paid !== input || received <= 0n) throw new Error("invalid_quote");
  return received;
}

function ethereumTransaction(account, amount, minimum, expiresAt) {
  return { kind: "evm", chainId: 1, from: account, to: router, value: blockTag(amount),
    data: "0x7ff36ab5" + [minimum, 128n, account, BigInt(expiresAt / 1000), 2n, weth, usdc].map(word).join("") };
}

export async function loadEthereumSwap(args, prepare, { evmRpc = defaultRpc, now = Date.now } = {}) {
  const account = args.account == null && !prepare ? null : ethereumAccount(args.account);
  const amount = parseAmount(args.amountIn, BigInt(ethereumSwapRoute.maxAmountIn));
  const [chainId, currentBlock] = await evmRpc([{ method: "eth_chainId", params: [] }, blockRequest("latest")]);
  const anchor = parseBlock(currentBlock);
  if (quantity(chainId) !== 1 || Math.abs(now() - anchor.at) > 60_000) throw new Error("unavailable_chain_head");
  const state = { blockHash: anchor.hash, requireCanonical: true };
  const call = (to, data) => ({ method: "eth_call", params: [{ to, data }, state] });
  const [deployedFactory, deployedWeth, deployedPair, token0, token1, decimals, result] = await evmRpc([
    call(router, "0xc45a0155"), call(router, "0xad5c4648"), call(factory, "0xe6a43905" + word(weth) + word(usdc)),
    call(pair, "0x0dfe1681"), call(pair, "0xd21220a7"), call(usdc, "0x313ce567"),
    call(router, "0xd06ca61f" + [amount, 64n, 2n, weth, usdc].map(word).join("")),
  ]);
  if (!eq(deployedFactory, "0x" + word(factory)) || !eq(deployedWeth, "0x" + word(weth)) || !eq(deployedPair, "0x" + word(pair)) ||
      !eq(token0, "0x" + word(usdc)) || !eq(token1, "0x" + word(weth)) || !eq(decimals, "0x" + word(6n))) throw new Error("unverified_market_pool");
  const expected = amountsOut(result, amount);
  const terms = swapTerms(ethereumSwapRoute, { ...args, account }, expected, anchor.at, now());
  const quote = { ...terms, quoteSource: { provider: "Ethereum RPC", kind: "block", position: anchor.number,
    hash: anchor.hash, at: anchor.at, sourceUrl: `${explorer}/block/${anchor.number}` } };
  if (!prepare) return quote;
  const transaction = ethereumTransaction(account, amount, BigInt(quote.minimumOut), quote.expiresAt);
  const { from, to, data, value } = transaction;
  const [simulated] = await evmRpc([{ method: "eth_call", params: [{ from, to, data, value }, state], allowFailure: true }]);
  if (simulated === null) throw new Error("swap_simulation_failed");
  if (amountsOut(simulated, amount) < BigInt(terms.minimumOut)) throw new Error("swap_simulation_failed");
  const at = now();
  if (at >= terms.expiresAt) throw new Error("quote_expired");
  return { ...quote, transaction, simulation: { state: "passed", at, anchor: anchor.number } };
}

export async function verifyEthereumSwap(prepared, txId, { evmRpc = defaultRpc } = {}) {
  if (typeof txId !== "string" || !transactionHash.test(txId)) throw new Error("invalid_transaction_id");
  const id = txId.toLowerCase();
  const sourceUrl = `${explorer}/tx/${id}`;
  const outcome = (state, reason, observedAt = null, amountOut = null) => ({ state, txId: id, amountOut, observedAt, sourceUrl, reason });
  const account = ethereumAccount(prepared.account);
  if (!Number.isSafeInteger(prepared.expiresAt) || prepared.expiresAt <= 0 || prepared.expiresAt % 1000 !== 0) throw new Error("invalid_prepared_swap");
  const expected = ethereumTransaction(account, BigInt(prepared.amountIn), BigInt(prepared.minimumOut), prepared.expiresAt);
  const [chainId, rawFinalized, txn, receipt] = await evmRpc([
    { method: "eth_chainId", params: [] }, blockRequest("finalized"),
    { method: "eth_getTransactionByHash", params: [id] }, { method: "eth_getTransactionReceipt", params: [id] },
  ]);
  if (quantity(chainId) !== 1) throw new Error("unavailable_chain_head");
  if (!txn || !receipt) return outcome("pending", "receipt_unavailable");
  const finalized = parseBlock(rawFinalized);
  const position = quantity(receipt.blockNumber);
  if (!Number.isSafeInteger(position)) throw new Error("invalid_chain_receipt");
  if (position > finalized.number) return outcome("pending", "awaiting_finality");
  const [rawBlock] = await evmRpc([blockRequest(position)]);
  const block = parseBlock(rawBlock);
  if (block.number !== position || !eq(receipt.blockHash, block.hash) || !eq(txn.blockHash, block.hash)) return outcome("pending", "receipt_not_canonical");
  if (!eq(txn.hash, id) || !eq(receipt.transactionHash, id) || !eq(txn.from, expected.from) || !eq(receipt.from, expected.from) ||
      !eq(txn.to, expected.to) || !eq(receipt.to, expected.to) || !eq(txn.input, expected.data) || !eq(txn.value, expected.value) ||
      quantity(txn.blockNumber) !== position || block.at > prepared.expiresAt || block.at < prepared.observedAt ||
      (txn.chainId != null && quantity(txn.chainId) !== 1)) return outcome("mismatch", "transaction_intent_mismatch", block.at);
  if (receipt.status === "0x0") return outcome("failed", "swap_reverted", block.at);
  if (receipt.status !== "0x1" || !Array.isArray(receipt.logs)) throw new Error("invalid_chain_receipt");
  const matches = receipt.logs.filter(log => log.removed === false && eq(log.address, usdc) && eq(log.transactionHash, id) &&
    eq(log.blockHash, block.hash) && log.topics?.length === 3 && eq(log.topics[0], transferTopic) &&
    eq(log.topics[1], "0x" + word(pair)) && eq(log.topics[2], "0x" + word(account)) && hexWord.test(log.data ?? ""));
  if (matches.length !== 1 || BigInt(matches[0].data) < BigInt(prepared.minimumOut)) return outcome("mismatch", "recipient_output_unverified", block.at);
  return outcome("confirmed", null, block.at, BigInt(matches[0].data).toString());
}
