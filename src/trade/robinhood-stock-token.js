import { z } from "zod";
import { alphaRpc, blockRequest, parseBlock, quantity, robinhoodChainId } from "../onchain/robinhood-launches.js";
import { stockTokenPair, usdG } from "../market/venue-markets.js";
import { tendiesFallbackRpcUrl } from "../market/tendies.js";
import { PAPER_QUOTE_LIFETIME } from "./paper.js";

// Issuer addresses and Uniswap chain 4663 deployments. All RPC calls are read-only.
const factory = "0x1f7d7550b1b028f7571e69a784071f0205fd2efa";
const quoter = "0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7";
const word = value => (typeof value === "bigint" ? value.toString(16) : value.slice(2)).padStart(64, "0");

export const tradeRequest = z.strictObject({
  direction: z.enum(["buy", "sell"]),
  // Bound public requests to the paper wallet's test size and a fixed route.
  inputUnits: z.string().regex(/^[1-9]\d{0,20}$/, { abort: true }),
}).refine(({ direction, inputUnits }) => {
  const input = BigInt(inputUnits);
  return direction === "buy" ? input >= 1_000_000n && input <= 1_000_000_000n : input <= 100_000_000_000_000_000_000n;
});

export async function loadStockTokenQuote(ticker, args) {
  try {
    return await quoteStockToken(ticker, args);
  } catch (error) {
    const failure = error.cause ?? error;
    if (!["rpc_rate_limited", "rpc_unavailable", "rpc_incomplete", "unavailable_chain_head", "expired_chain_head"].includes(failure.message) &&
        failure.name !== "TimeoutError" && !(failure instanceof TypeError)) throw error;
    // Restart the entire quote to keep all reads pinned to one canonical block.
    return quoteStockToken(ticker, args, requests => alphaRpc(requests, fetch, tendiesFallbackRpcUrl));
  }
}

export async function quoteStockToken(ticker, args, rpc = alphaRpc) {
  const pair = stockTokenPair(ticker);
  if (!pair) throw new Error("invalid_pair");
  const feeTier = BigInt(pair.feePpm);
  const token = pair.address;
  const usdg = usdG.address;
  const { direction, inputUnits } = tradeRequest.parse(args);
  const [chain, head] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest("latest")]);
  const block = parseBlock(head);
  const snapshot = { blockHash: block.hash, requireCanonical: true };
  if (quantity(chain) !== robinhoodChainId || Math.abs(Date.now() - block.at) > 60_000) {
    throw new Error("unavailable_chain_head");
  }
  const call = (to, data) => ({ method: "eth_call", params: [{ to, data }, snapshot] });
  const buy = direction === "buy";

  function quote(input, buying) {
    const [from, to] = buying ? [usdg, token] : [token, usdg];
    return call(quoter, "0xc6a5026a" + [from, to, input, feeTier, 0n].map(word).join(""));
  }

  function decode(result, input, buying) {
    if (typeof result !== "string" || !/^0x[0-9a-f]{256}$/i.test(result)) throw new Error("invalid_quote");
    const output = BigInt("0x" + result.slice(2, 66));
    const gas = BigInt("0x" + result.slice(194, 258));
    if (output === 0n || gas === 0n || gas > 10_000_000n) throw new Error("invalid_quote");
    const [pay, receive] = buying ? [usdG.ticker, ticker] : [ticker, usdG.ticker];
    return {
      input: { asset: pay, units: input.toString() },
      output: { asset: receive, units: output.toString() },
      minimumOutput: { asset: receive, units: (output * 9950n / 10_000n).toString() },
      fee: { asset: pay, units: (input * feeTier / 1_000_000n).toString() },
      networkFee: { asset: "ETH", units: "0" },
      networkEstimate: { asset: "USDG", units: "0" },
      impactBps: null,
      gasUnits: Number(gas),
    };
  }

  const input = BigInt(inputUnits);
  const [pool, tokenDecimals, usdgDecimals, answer] = await rpc([
    call(factory, "0x1698ee82" + [usdg, token, feeTier].map(word).join("")),
    call(token, "0x313ce567"), call(usdg, "0x313ce567"), quote(input, buy),
  ]);
  if (pool?.toLowerCase() !== "0x" + word(pair.pool) || Number(BigInt(tokenDecimals)) !== pair.decimals || Number(BigInt(usdgDecimals)) !== usdG.decimals) {
    throw new Error("unexpected_pool");
  }
  const route = decode(answer, input, buy);
  let exit = null;
  if (buy) {
    try {
      const exitInput = BigInt(route.output.units);
      const [exitQuote] = await rpc([quote(exitInput, false)]);
      exit = decode(exitQuote, exitInput, false);
    } catch (cause) {
      throw new Error("exit_unavailable", { cause });
    }
  }
  const observedAt = Date.now();
  const expiresAt = Math.min(observedAt + PAPER_QUOTE_LIFETIME, block.at + 60_000);
  if (expiresAt <= observedAt) throw new Error("expired_chain_head");
  return {
    ...route, direction, pairId: pair.id, feePpm: pair.feePpm, source: "robinhood_chain", venue: "Uniswap v3",
    block: { number: block.number, hash: block.hash, at: block.at, pool: pair.pool },
    observedAt, expiresAt, exit: exit && { ...exit, observedAt, expiresAt },
    roundTripCost: exit ? { asset: "USDG", units: (input - BigInt(exit.output.units)).toString() } : null,
  };
}
