import { decodeErrorResult, decodeEventLog, decodeFunctionResult, encodeFunctionData, parseAbi, zeroAddress } from "viem";
import { alphaRpc, blockRequest, parseBlock, robinhoodChainId } from "./robinhood-launches.js";

// https://developers.uniswap.org/docs/protocols/v4/deployments#robinhood-chain-4663
export const ponsQuoter = "0x8dc178efb8111bb0973dd9d722ebeff267c98f94";
const poolManager = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
const initializeAbi = parseAbi([
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)",
]);
const quoteAbi = parseAbi([
  "function quoteExactInputSingle(((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,bool zeroForOne,uint128 exactAmount,bytes hookData) params) returns (uint256 amountOut,uint256 gasEstimate)",
  "error UnexpectedRevertBytes(bytes revertData)",
  "error NotEnoughLiquidity(bytes32 poolId)",
]);
const functionName = "quoteExactInputSingle";

export function ponsNativePoolKey(launch, logs) {
  if (!launch || launch.quoteAddress !== zeroAddress || launch.pool?.manager !== poolManager) return null;
  const log = Array.isArray(logs) && logs.find(log => log.address?.toLowerCase() === poolManager && log.topics?.[1] === launch.pool.id);
  if (!log || log.removed || log.blockHash !== launch.blockHash || log.transactionHash !== launch.transaction) return null;
  try {
    const { args: key } = decodeEventLog({ abi: initializeAbi, topics: log.topics, data: log.data });
    if (key.currency0 !== zeroAddress || key.currency1.toLowerCase() !== launch.contract ||
        key.hooks.toLowerCase() !== launch.pool.hook) return null;
    const { currency0, currency1, fee, tickSpacing, hooks } = key;
    return { currency0, currency1, fee, tickSpacing, hooks };
  } catch {
    return null;
  }
}

export const paperQuoteHorizons = [0, 5, 15, 60, 360, 1440];
export const paperQuoteDelayMs = 60_000;
export const paperQuoteGraceMs = 100_000;
export const paperQuoteInputWei = "10000000000000000";

function isPoolLiquidityRevert(data, poolId) {
  if (typeof data !== "string") return false;
  try {
    const outer = decodeErrorResult({ abi: quoteAbi, data });
    const error = outer.errorName === "UnexpectedRevertBytes"
      ? decodeErrorResult({ abi: quoteAbi, data: outer.args[0] }) : outer;
    return error.errorName === "NotEnoughLiquidity" && error.args[0].toLowerCase() === poolId;
  } catch {
    return false;
  }
}

export async function observePonsPaperQuote(poolKey, zeroForOne, amount, dueAt,
  { poolId, rpc = alphaRpc, source = "Robinhood Chain RPC", now = Date.now }) {
  const [chain, latest] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest("latest")]);
  if (Number(chain) !== robinhoodChainId) throw new Error("invalid_quote_chain");
  const block = parseBlock(latest);
  if (block.at < dueAt) return null;
  if (block.at >= dueAt + paperQuoteGraceMs) return { state: "missed", reason: "capture_window_elapsed" };
  const observed = { source, block: block.number, blockHash: block.hash, blockAt: block.at, receivedAt: now(),
    sourceUrl: "https://robinhoodchain.blockscout.com/block/" + block.number };
  const quote = await readPonsPoolQuote(poolKey, poolId, zeroForOne, amount, block.hash, rpc);
  if (!quote.amountOut) {
    return { state: "unavailable", ...quote, ...observed,
      ...(quote.reason === "insufficient_pool_liquidity" ? { finality: "provisional" } : {}) };
  }
  if (!zeroForOne) return { state: "provisional", ...quote, ...observed };
  const reverse = await readPonsPoolQuote(poolKey, poolId, false, quote.amountOut, block.hash, rpc);
  if (reverse.amountOut) return { state: "provisional", ...quote, ...observed, reverseQuote: reverse };
  return { state: "unavailable", ...quote, ...observed, finality: "provisional",
    reason: reverse.reason === "insufficient_pool_liquidity" ? "entry_exit_insufficient_liquidity" : "entry_exit_quote_unavailable" };
}

export async function readPonsPoolQuote(poolKey, poolId, zeroForOne, amount, blockHash, rpc) {
  const data = encodeFunctionData({ abi: quoteAbi, functionName, args: [{
    poolKey, zeroForOne, exactAmount: BigInt(amount), hookData: "0x",
  }] });
  const [result] = await rpc([{
    method: "eth_call", params: [{ to: ponsQuoter, data }, { blockHash, requireCanonical: true }], returnRevert: true,
  }]);
  if (isPoolLiquidityRevert(result?.revertData, poolId)) return { reason: "insufficient_pool_liquidity" };
  if (typeof result !== "string" || result === "0x") return { reason: "quote_unavailable" };
  const [amountOut, gasUnits] = decodeFunctionResult({ abi: quoteAbi, functionName, data: result });
  return amountOut > 0n ? { amountOut: amountOut.toString(), gasUnits: gasUnits.toString() } : { reason: "zero_quote" };
}

export async function confirmPonsPaperQuote(quote, finalized, rpc = alphaRpc) {
  if (quote.block > finalized.number) return quote;
  const [raw] = await rpc([blockRequest(quote.block)]);
  const block = parseBlock(raw);
  if (block.hash === quote.blockHash) {
    return quote.finality ? { ...quote, finality: "finalized" } : { ...quote, state: "finalized" };
  }
  const { finality, ...observation } = quote;
  return { ...observation, state: "orphaned", reason: "block_reorganized" };
}

export function paperExitResults(outcome) {
  if (!outcome) return [];
  const [entry, ...exits] = outcome.observations;
  return exits.map(exit => {
    const result = status => ({ minutes: exit.minutes, status, profitable: null, returnPercent: null });
    if (outcome.correctedAt !== null) return result("corrected");
    if (entry.state === "orphaned" || exit.state === "orphaned") return result("orphaned");
    if (entry.state === "pending") return result("pending");
    if (entry.state === "provisional") return result("provisional");
    if (entry.state !== "finalized" || entry.amountOut == null) return result("entry_missing");
    if (exit.finality === "provisional") return result("provisional");
    if (exit.reason === "insufficient_pool_liquidity") return result("illiquid");
    if (exit.state !== "finalized") return result(exit.state);
    if (exit.amountOut == null) return result("unavailable");
    const input = BigInt(outcome.inWei);
    const amount = BigInt(exit.amountOut);
    return { minutes: exit.minutes, status: "quoted", profitable: amount > input,
      returnPercent: Number(amount - input) / Number(input) * 100 };
  });
}
