import { tendies } from "./instruments.js";

const rpcUrl = "https://rpc.mainnet.chain.robinhood.com";
const fallbackRpcUrl = "https://robinhood.rpc.pinax.network";
const chainId = 4663;
const pool = "0x237609918F330ADD285b8bC5f8f2922283D1C4C5";
const wrappedEth = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
// ETH / USD reference feed published on Robinhood Chain with a 24-hour heartbeat.
const ethFeed = "0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9";
const sourceUrl = "https://docs.robinhood.com/chain/connecting/";
const ethStaleAfterMs = (86_400 + 600) * 1000;
const blockStaleAfterMs = 5 * 60 * 1000;

export const tendiesPoolSource = "Uniswap v3 · Robinhood Chain";

function rpcRequest(id, method, params = []) {
  return { jsonrpc: "2.0", id, method, params };
}

async function rpc(endpoint, requests, signal) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requests),
    signal,
  });
  if (!response.ok) throw new Error("Robinhood Chain RPC HTTP " + response.status);
  const results = await response.json();
  if (!Array.isArray(results)) throw new Error("Invalid Robinhood Chain RPC batch result");
  return new Map(results.map(item => [item.id, item.result]));
}

function hexNumber(value) {
  if (typeof value !== "string" || !/^0x[\da-f]+$/i.test(value)) throw new Error("Missing Robinhood Chain block field");
  const number = Number(BigInt(value));
  if (!Number.isSafeInteger(number)) throw new Error("Invalid Robinhood Chain block field");
  return number;
}

function words(result, count) {
  if (typeof result !== "string" || result.length !== 2 + count * 64 || !/^0x[\da-f]+$/i.test(result)) {
    throw new Error("Invalid Robinhood Chain contract response");
  }
  return result.slice(2).match(/.{64}/g).map(word => BigInt("0x" + word));
}

function precision(result) {
  const [decimals] = words(result, 1);
  if (decimals > 36n) throw new Error("Unexpected Robinhood Chain contract precision");
  return Number(decimals);
}

async function queryPoolAt(endpoint) {
  const signal = AbortSignal.timeout(2500);
  const head = await rpc(endpoint, [
    rpcRequest("chain", "eth_chainId"),
    rpcRequest("block", "eth_getBlockByNumber", ["latest", false]),
  ], signal);
  if (hexNumber(head.get("chain")) !== chainId) throw new Error("Unexpected Robinhood Chain ID");
  const block = head.get("block");
  const blockNumber = hexNumber(block?.number);
  const observedAt = hexNumber(block?.timestamp) * 1000;
  const call = (id, to, data) => rpcRequest(id, "eth_call", [{ to, data }, block.number]);
  const state = await rpc(endpoint, [
    call("token0", pool, "0x0dfe1681"),
    call("token1", pool, "0xd21220a7"),
    call("slot0", pool, "0x3850c7bd"),
    call("liquidity", pool, "0x1a686502"),
    call("ethDecimals", wrappedEth, "0x313ce567"),
    call("tokenDecimals", tendies.contract, "0x313ce567"),
    call("oracleDecimals", ethFeed, "0x313ce567"),
    call("oracleRound", ethFeed, "0xfeaf968c"),
  ], signal);

  const [token0] = words(state.get("token0"), 1);
  const [token1] = words(state.get("token1"), 1);
  if (token0 !== BigInt(wrappedEth) || token1 !== BigInt(tendies.contract)) {
    throw new Error("The pool tokens do not match WETH / TENDIES");
  }
  const [sqrtPriceX96] = words(state.get("slot0"), 7);
  const [liquidity] = words(state.get("liquidity"), 1);
  if (sqrtPriceX96 === 0n || sqrtPriceX96 >= 1n << 160n || liquidity === 0n || liquidity >= 1n << 128n) {
    throw new Error("The WETH / TENDIES pool has no usable active liquidity");
  }

  // slot0 encodes sqrt(raw token1 / raw token0) scaled by 2^96.
  // After decimal adjustment, invert TENDIES per WETH to obtain WETH per TENDIES.
  const tokensPerEth = (Number(sqrtPriceX96) / 2 ** 96) ** 2 *
    10 ** (precision(state.get("ethDecimals")) - precision(state.get("tokenDecimals")));
  const [round, answer, , updatedAt] = words(state.get("oracleRound"), 5);
  const oracleObservedAt = Number(updatedAt) * 1000;
  const retrievedAt = Date.now();
  if (round === 0n || answer === 0n || answer >= 1n << 255n ||
      !Number.isSafeInteger(oracleObservedAt) || oracleObservedAt <= 0 || oracleObservedAt > observedAt ||
      !Number.isSafeInteger(observedAt) || observedAt > retrievedAt || observedAt <= 0) {
    throw new Error("The ETH / USD oracle did not return a valid observation at the pool block");
  }
  const ethUsd = Number(answer) / 10 ** precision(state.get("oracleDecimals"));
  const value = ethUsd / tokensPerEth;
  return {
    id: tendies.id, state: "available", source: tendiesPoolSource, sourceUrl, unit: "USD",
    value, change: null, changeUnit: "%", comparison: "USD estimate from WETH pool", points: [],
    observation: { source: tendiesPoolSource, observedAt, retrievedAt, freshness: "snapshot",
      isStale: retrievedAt - observedAt > blockStaleAfterMs || retrievedAt - oracleObservedAt > ethStaleAfterMs },
    market: { pool, pair: "TENDIES / WETH", liquidity: null, volume24h: null },
    reference: { chainId, blockNumber, usdConversion: { source: "Chainlink · Robinhood Chain",
      contract: ethFeed, roundId: String(round), observedAt: oracleObservedAt, value: ethUsd } },
  };
}

export async function queryTendiesPool() {
  try {
    return await queryPoolAt(rpcUrl);
  } catch (primaryError) {
    return queryPoolAt(fallbackRpcUrl).catch(() => { throw primaryError; });
  }
}

export { pool as tendiesPoolAddress, rpcUrl as tendiesRpcUrl };
