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
const daySeconds = 86_400;
const cutoffLogWindow = 48_000;
const cutoffLogWindows = 8;
const swapTopic = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";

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

function blockTag(number) {
  return "0x" + number.toString(16);
}

async function rollingPoolStats(endpoint, head, wethDecimals, tokenDecimals, oracleDecimals, ethUsd, currentPrice) {
  const signal = AbortSignal.timeout(5500);
  const cutoff = hexNumber(head.timestamp) - daySeconds;
  const getBlock = async number => (await rpc(endpoint, [
    rpcRequest("block", "eth_getBlockByNumber", [blockTag(number), false]),
  ], signal)).get("block");
  let newer = { number: hexNumber(head.number), at: hexNumber(head.timestamp) };
  let older = { number: Math.max(0, newer.number - 2_500_000), at: 0 };
  older.at = hexNumber((await getBlock(older.number)).timestamp);
  if (older.at > cutoff) throw new Error("Pool archive does not cover the 24-hour cutoff");
  while (newer.number - older.number > 1) {
    const span = newer.number - older.number;
    const share = (cutoff - older.at) / (newer.at - older.at);
    const estimated = Math.min(span - 1, Math.max(1, Math.round(span * share)));
    const probes = [...new Set([estimated, ...Array.from({ length: 7 }, (_, index) =>
      Math.max(1, Math.floor(span * (index + 1) / 8)))])]
      .sort((a, b) => a - b).map(offset => older.number + offset);
    const blocks = await rpc(endpoint, probes.map(number =>
      rpcRequest("probe-" + number, "eth_getBlockByNumber", [blockTag(number), false])), signal);
    for (const number of probes) {
      const at = hexNumber(blocks.get("probe-" + number)?.timestamp);
      if (at > cutoff) {
        newer = { number, at };
        break;
      }
      older = { number, at };
    }
  }

  const historicalBlock = blockTag(older.number);
  // Resolve the price comparison independently of the larger log query used for volume.
  const volumeLogs = rpc(endpoint, [rpcRequest("swaps", "eth_getLogs", [{
    address: pool, topics: [swapTopic], fromBlock: blockTag(newer.number), toBlock: head.number,
  }])], signal).then(results => results.get("swaps")).catch(() => undefined);
  const results = await rpc(endpoint, [
    rpcRequest("pastSlot", "eth_call", [{ to: pool, data: "0x3850c7bd" }, historicalBlock]),
    rpcRequest("pastOracle", "eth_call", [{ to: ethFeed, data: "0xfeaf968c" }, historicalBlock]),
  ], signal).catch(() => new Map());

  const isPoolSwap = log => !log.removed && log.address?.toLowerCase() === pool.toLowerCase() &&
    log.topics?.[0] === swapTopic && /^0x[\da-f]{320}$/i.test(log.data ?? "");
  let change = null;
  let comparison = "USD estimate from WETH pool";
  try {
    const [sqrtPrice] = words(results.get("pastSlot"), 7);
    const [, answer, , updatedAt] = words(results.get("pastOracle"), 5);
    if (sqrtPrice > 0n && sqrtPrice < 1n << 160n && answer > 0n && answer < 1n << 255n &&
        updatedAt > 0n && Number(updatedAt) <= older.at && older.at - Number(updatedAt) <= ethStaleAfterMs / 1000) {
      const pastTokenPerEth = (Number(sqrtPrice) / 2 ** 96) ** 2 * 10 ** (wethDecimals - tokenDecimals);
      const prior = Number(answer) / 10 ** oracleDecimals / pastTokenPerEth;
      change = (currentPrice / prior - 1) * 100;
      comparison = "Rolling 24 hours · USD estimate";
    }
  } catch {
    // Some providers serve logs but lack historical state.
  }
  if (change === null) {
    // Scan contiguous, bounded windows backward from the cutoff. A failed or
    // truncated window cannot establish which swap was last before the cutoff.
    for (let index = 0, end = older.number; index < cutoffLogWindows && end >= 0; index++) {
      const start = Math.max(0, end - cutoffLogWindow + 1);
      const priorSwaps = await rpc(endpoint, [rpcRequest("priorSwaps", "eth_getLogs", [{
        address: pool, topics: [swapTopic], fromBlock: blockTag(start), toBlock: blockTag(end),
      }])], signal).then(batch => batch.get("priorSwaps")).catch(() => undefined);
      if (!Array.isArray(priorSwaps) || priorSwaps.length >= 10_000 || !priorSwaps.every(isPoolSwap)) break;
      const last = priorSwaps.toSorted((a, b) => hexNumber(b.blockNumber) - hexNumber(a.blockNumber) ||
        hexNumber(b.logIndex) - hexNumber(a.logIndex))[0];
      if (last) {
        const sqrtPrice = BigInt("0x" + last.data.slice(130, 194));
        if (sqrtPrice > 0n && sqrtPrice < 1n << 160n) {
          const prior = (2 ** 96 / Number(sqrtPrice)) ** 2 * 10 ** (tokenDecimals - wethDecimals);
          change = (currentPrice / ethUsd / prior - 1) * 100;
          comparison = "Rolling 24 hours · TENDIES / WETH";
        }
        break;
      }
      end = start - 1;
    }
  }

  let volume24h = null;
  const logs = await volumeLogs;
  if (Array.isArray(logs) && logs.length < 10_000 && logs.every(isPoolSwap)) {
    const volume = logs.reduce((total, log) => {
      const delta = BigInt.asIntN(256, BigInt(log.data.slice(0, 66)));
      return total + (delta < 0n ? -delta : delta);
    }, 0n);
    volume24h = Number(volume) / 10 ** wethDecimals * ethUsd;
  }
  return { volume24h, change, comparison };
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
  const balanceOfPool = "0x70a08231" + pool.slice(2).padStart(64, "0");
  const state = await rpc(endpoint, [
    call("token0", pool, "0x0dfe1681"),
    call("token1", pool, "0xd21220a7"),
    call("slot0", pool, "0x3850c7bd"),
    call("liquidity", pool, "0x1a686502"),
    call("ethDecimals", wrappedEth, "0x313ce567"),
    call("tokenDecimals", tendies.contract, "0x313ce567"),
    call("wethBalance", wrappedEth, balanceOfPool),
    call("tendiesBalance", tendies.contract, balanceOfPool),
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
  const wethDecimals = precision(state.get("ethDecimals"));
  const tokenDecimals = precision(state.get("tokenDecimals"));
  const tokensPerEth = (Number(sqrtPriceX96) / 2 ** 96) ** 2 * 10 ** (wethDecimals - tokenDecimals);
  const [round, answer, , updatedAt] = words(state.get("oracleRound"), 5);
  const oracleObservedAt = Number(updatedAt) * 1000;
  const retrievedAt = Date.now();
  if (round === 0n || answer === 0n || answer >= 1n << 255n ||
      !Number.isSafeInteger(oracleObservedAt) || oracleObservedAt <= 0 || oracleObservedAt > observedAt ||
      !Number.isSafeInteger(observedAt) || observedAt > retrievedAt || observedAt <= 0) {
    throw new Error("The ETH / USD oracle did not return a valid observation at the pool block");
  }
  const oracleDecimals = precision(state.get("oracleDecimals"));
  const ethUsd = Number(answer) / 10 ** oracleDecimals;
  const value = ethUsd / tokensPerEth;
  let poolValue = null;
  const wethBalance = state.get("wethBalance");
  const tendiesBalance = state.get("tendiesBalance");
  if ([wethBalance, tendiesBalance].every(balance => typeof balance === "string" && /^0x[\da-f]{64}$/i.test(balance))) {
    poolValue = Number(BigInt(wethBalance)) / 10 ** wethDecimals * ethUsd +
      Number(BigInt(tendiesBalance)) / 10 ** tokenDecimals * value;
  }
  const alternate = endpoint === rpcUrl ? fallbackRpcUrl : rpcUrl;
  const primary = await rollingPoolStats(endpoint, block, wethDecimals, tokenDecimals, oracleDecimals, ethUsd, value)
    .catch(() => null);
  const backup = primary?.change != null && primary.volume24h != null ? null :
    await rollingPoolStats(alternate, block, wethDecimals, tokenDecimals, oracleDecimals, ethUsd, value).catch(() => null);
  const priceHistory = primary?.change != null ? primary : backup;
  return {
    id: tendies.id, state: "available", source: tendiesPoolSource, sourceUrl, unit: "USD",
    value, change: priceHistory?.change ?? null, changeUnit: "%",
    comparison: priceHistory?.comparison ?? "USD estimate from WETH pool", points: [],
    observation: { source: tendiesPoolSource, observedAt, retrievedAt, freshness: "snapshot",
      isStale: retrievedAt - observedAt > blockStaleAfterMs || retrievedAt - oracleObservedAt > ethStaleAfterMs },
    market: { pool, pair: "TENDIES / WETH", liquidity: poolValue, volume24h: primary?.volume24h ?? backup?.volume24h ?? null },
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

export { pool as tendiesPoolAddress, rpcUrl as tendiesRpcUrl, fallbackRpcUrl as tendiesFallbackRpcUrl };
