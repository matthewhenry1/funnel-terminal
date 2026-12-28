import { z } from "zod";
import { alphaRpc, blockRequest, parseBlock, quantity, robinhoodChainId } from "../onchain/robinhood-launches.js";
import { ANT_PAIR, PAPER_QUOTE_LIFETIME } from "./paper.js";

// Issuer addresses and Uniswap chain 4663 deployments. All RPC calls are read-only.
const ant = "0xbbb6c29bcc3a1028a2b54310df73f4f7a3bcb373";
const usdg = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const factory = "0x1f7d7550b1b028f7571e69a784071f0205fd2efa";
const quoter = "0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7";
export const antPool = "0x75ae79fd767a7cc410ab4eed13f8d3498e878d6a";
const feeTier = 500n;
const word = value => (typeof value === "bigint" ? value.toString(16) : value.slice(2)).padStart(64, "0");

export const tradeRequest = z.strictObject({
  direction: z.enum(["buy", "sell"]),
  // Bound public requests to the paper wallet's test size and a fixed route.
  inputUnits: z.string().regex(/^[1-9]\d{0,20}$/, { abort: true }),
}).refine(({ direction, inputUnits }) => {
  const input = BigInt(inputUnits);
  return direction === "buy" ? input >= 1_000_000n && input <= 1_000_000_000n : input <= 100_000_000_000_000_000_000n;
});

export async function quoteRobinhoodAnt(args, rpc = alphaRpc) {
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
    const [from, to] = buying ? [usdg, ant] : [ant, usdg];
    return call(quoter, "0xc6a5026a" + [from, to, input, feeTier, 0n].map(word).join(""));
  }

  function decode(result, input, buying) {
    if (typeof result !== "string" || !/^0x[0-9a-f]{256}$/i.test(result)) throw new Error("invalid_quote");
    const output = BigInt("0x" + result.slice(2, 66));
    const gas = BigInt("0x" + result.slice(194, 258));
    if (output === 0n || gas === 0n || gas > 10_000_000n) throw new Error("invalid_quote");
    const [pay, receive] = buying ? ["USDG", "ANT"] : ["ANT", "USDG"];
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
  const [pool, antDecimals, usdgDecimals, answer] = await rpc([
    call(factory, "0x1698ee82" + [usdg, ant, feeTier].map(word).join("")),
    call(ant, "0x313ce567"), call(usdg, "0x313ce567"), quote(input, buy),
  ]);
  if (pool?.toLowerCase() !== "0x" + word(antPool) || BigInt(antDecimals) !== 18n || BigInt(usdgDecimals) !== 6n) {
    throw new Error("unexpected_pool");
  }
  const route = decode(answer, input, buy);
  let exit = null;
  if (buy) {
    try {
      const exitInput = BigInt(route.output.units);
      const [exitQuote] = await rpc([quote(exitInput, false)]);
      exit = decode(exitQuote, exitInput, false);
    } catch {
      throw new Error("exit_unavailable");
    }
  }
  const observedAt = Date.now();
  const expiresAt = Math.min(observedAt + PAPER_QUOTE_LIFETIME, block.at + 60_000);
  if (expiresAt <= observedAt) throw new Error("expired_chain_head");
  return {
    ...route, direction, pairId: ANT_PAIR.id, source: "robinhood_chain", venue: "Uniswap v3",
    block: { number: block.number, hash: block.hash, at: block.at, pool: antPool },
    observedAt, expiresAt, exit: exit && { ...exit, observedAt, expiresAt },
    roundTripCost: exit ? { asset: "USDG", units: (input - BigInt(exit.output.units)).toString() } : null,
  };
}
