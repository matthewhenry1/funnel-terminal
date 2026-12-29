import { decodeEventLog, decodeFunctionResult, encodeFunctionData, parseAbi, zeroAddress } from "viem";
import { alphaRpc, blockRequest, parseBlock, robinhoodChainId } from "./robinhood-launches.js";

// https://developers.uniswap.org/docs/protocols/v4/deployments#robinhood-chain-4663
export const ponsQuoter = "0x8dc178efb8111bb0973dd9d722ebeff267c98f94";
const poolManager = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
const initializeAbi = parseAbi([
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)",
]);
const quoteAbi = parseAbi([
  "function quoteExactInputSingle(((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,bool zeroForOne,uint128 exactAmount,bytes hookData) params) returns (uint256 amountOut,uint256 gasEstimate)",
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

export async function observePonsPaperQuote(poolKey, zeroForOne, amount, dueAt,
  { rpc = alphaRpc, source = "Robinhood Chain RPC", now = Date.now } = {}) {
  const [chain, latest] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest("latest")]);
  if (Number(chain) !== robinhoodChainId) throw new Error("invalid_quote_chain");
  const block = parseBlock(latest);
  if (block.at < dueAt) return null;
  if (block.at >= dueAt + paperQuoteGraceMs) return { state: "missed", reason: "capture_window_elapsed" };
  const data = encodeFunctionData({ abi: quoteAbi, functionName, args: [{
    poolKey, zeroForOne, exactAmount: BigInt(amount), hookData: "0x",
  }] });
  const [result] = await rpc([{
    method: "eth_call", params: [{ to: ponsQuoter, data }, { blockHash: block.hash, requireCanonical: true }], allowFailure: true,
  }]);
  const observed = { source, block: block.number, blockHash: block.hash, blockAt: block.at, receivedAt: now(),
    sourceUrl: "https://robinhoodchain.blockscout.com/block/" + block.number };
  if (!result || result === "0x") return { state: "unavailable", reason: "quote_unavailable", ...observed };
  const [amountOut, gasUnits] = decodeFunctionResult({ abi: quoteAbi, functionName, data: result });
  return amountOut > 0n ? { state: "provisional", amountOut: amountOut.toString(), gasUnits: gasUnits.toString(), ...observed }
    : { state: "unavailable", reason: "zero_quote", ...observed };
}

export async function confirmPonsPaperQuote(quote, finalized, rpc = alphaRpc) {
  if (quote.block > finalized.number) return quote;
  const [raw] = await rpc([blockRequest(quote.block)]);
  const block = parseBlock(raw);
  return block.hash === quote.blockHash ? { ...quote, state: "finalized" }
    : { ...quote, state: "orphaned", reason: "block_reorganized" };
}
