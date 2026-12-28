import { tendiesPoolAddress, tendiesPoolSource, tendiesRpcUrl } from "./tendies.js";
import { tendiesHistoryBaseline } from "./tendies-history-baseline.js";

const swapTopic = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
const sampleCount = 20;
const logWindow = 48_000;
const probeBlockTimeMs = 75;
const maxHeadLag = 5 * 60_000;
const batchSize = 10;
const endpoints = ["https://robinhood.rpc.pinax.network", "https://robinhood.api.pocket.network", tendiesRpcUrl];
const sourceUrl = "https://robinhoodchain.blockscout.com/address/" + tendiesPoolAddress;
// Creation time reported by the existing DEX Screener pair feed. It limits the scan only;
// displayed prices and times still require a matching swap log and canonical block.
const poolCreatedAt = 1781825528000;

function quantity(value) {
  if (typeof value !== "string" || !/^0x[\da-f]{1,13}$/i.test(value)) return NaN;
  return Number.parseInt(value, 16);
}

function hex(value) {
  return "0x" + value.toString(16);
}

function blockRequest(number) {
  return { method: "eth_getBlockByNumber", params: [number, false] };
}

async function rpc(endpoint, requests, signal) {
  const responses = [];
  for (let offset = 0; offset < requests.length; offset += batchSize) {
    const batch = requests.slice(offset, offset + batchSize)
      .map((request, index) => ({ jsonrpc: "2.0", id: offset + index, ...request }));
    const pending = fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
      signal,
    }).then(async response => {
      if (!response.ok) return [];
      const values = await response.json();
      return Array.isArray(values) ? values : [];
    }).catch(() => []);
    responses.push(pending);
  }
  const rows = (await Promise.all(responses)).flat();
  const results = new Map(rows.map(row => [row?.id, row?.result]));
  return requests.map((_, id) => results.get(id));
}

function blockPoint(block) {
  const number = quantity(block?.number);
  const at = quantity(block?.timestamp) * 1000;
  if (!Number.isSafeInteger(number) || !Number.isSafeInteger(at) || at <= 0 ||
      !/^0x[\da-f]{64}$/i.test(block?.hash ?? "")) return null;
  return { number, at, hash: block.hash.toLowerCase() };
}

function latestSwap(logs, fromBlock, toBlock) {
  if (!Array.isArray(logs)) return null;
  let latest = null;
  for (const log of logs) {
    if (log?.removed || log?.address?.toLowerCase() !== tendiesPoolAddress.toLowerCase() ||
        log.topics?.[0] !== swapTopic || !/^0x[\da-f]{320}$/i.test(log.data ?? "") ||
        !/^0x[\da-f]{64}$/i.test(log.blockHash ?? "")) continue;
    const block = quantity(log.blockNumber);
    const index = quantity(log.logIndex);
    if (!Number.isInteger(block) || !Number.isInteger(index) || block < fromBlock || block > toBlock) continue;
    if (latest && (block < latest.block || (block === latest.block && index <= latest.index))) continue;
    const sqrtPrice = BigInt("0x" + log.data.slice(130, 194));
    if (sqrtPrice === 0n || sqrtPrice >= 1n << 160n) continue;
    // This verified pool has 18-decimal WETH as token0 and 18-decimal TENDIES as token1.
    // The swap records the post-swap square root of token1/token0 in Q64.96.
    const value = (2 ** 96 / Number(sqrtPrice)) ** 2;
    latest = { block, index, value, hash: log.blockHash.toLowerCase() };
  }
  return latest;
}

function candidateWindows(anchors, requestedFrom, requestedTo) {
  const start = Math.max(requestedFrom, anchors[0].at);
  const end = Math.min(requestedTo, anchors.at(-1).at);
  if (end <= start) return [];

  const windows = new Map();
  for (let index = 0; index < sampleCount; index++) {
    const target = start + (end - start) * (index + 1) / sampleCount;
    const next = anchors.findIndex(point => point.at >= target);
    if (next < 1) continue;
    const older = anchors[next - 1];
    const newer = anchors[next];
    const share = (target - older.at) / (newer.at - older.at);
    const to = Math.floor(older.number + (newer.number - older.number) * share);
    windows.set(to, { from: Math.max(0, to - logWindow + 1), to });
  }
  return [...windows.values()];
}

async function loadEndpoint(endpoint, requestedFrom, requestedTo, signal) {
  const [chain, latestBlock] = await rpc(endpoint,
    [{ method: "eth_chainId", params: [] }, blockRequest("latest")], signal);
  const latest = blockPoint(latestBlock);
  if (quantity(chain) !== 4663 || !latest || latest.at > requestedTo + 30_000) {
    return { points: [], complete: false, failure: "chain head" };
  }
  // Coarse block estimates select candidate windows only. Each returned observation uses
  // its swap block's verified timestamp. No assumed block interval is shown to the user.
  const lookback = Math.ceil((latest.at - requestedFrom) / probeBlockTimeMs);
  const probes = [1, .75, .5, .25].map(fraction =>
    blockRequest(hex(Math.max(0, latest.number - Math.floor(lookback * fraction)))));
  const anchors = (await rpc(endpoint, probes, signal)).map(blockPoint).filter(point =>
    point && point.at < latest.at && point.number < latest.number);
  anchors.push(latest);
  anchors.sort((a, b) => a.at - b.at);

  const windows = candidateWindows(anchors, requestedFrom, requestedTo);
  if (!windows.length) return { points: [], complete: false, failure: "sample windows" };
  const batches = windows.map(({ from, to }) => ({
    method: "eth_getLogs",
    params: [{ address: tendiesPoolAddress, topics: [swapTopic], fromBlock: hex(from), toBlock: hex(to) }],
  }));
  const logs = await rpc(endpoint, batches, signal);
  const swaps = logs.map((rows, index) => latestSwap(rows, windows[index].from, windows[index].to)).filter(Boolean);
  if (!swaps.length) return { points: [], complete: false, failure: "swap logs" };
  const numbers = [...new Set(swaps.map(swap => swap.block))];
  const blocks = await rpc(endpoint, numbers.map(block => blockRequest(hex(block))), signal);
  const byBlock = new Map(blocks.map(blockPoint).filter(Boolean).map(point => [point.number, point]));

  const points = new Map();
  for (const swap of swaps) {
    const block = byBlock.get(swap.block);
    if (block?.hash === swap.hash && block.at >= requestedFrom && block.at <= requestedTo) {
      points.set(block.at, { at: block.at, value: swap.value });
    }
  }
  const complete = anchors[0].at <= requestedFrom && windows.length === sampleCount && latest.at >= requestedTo - maxHeadLag &&
    logs.every(Array.isArray) && blocks.every(blockPoint);
  return { points: [...points.values()], complete, failure: points.size ? null : "swap blocks" };
}

export async function queryTendiesHistory(requestedFrom, requestedTo) {
  const samplingFrom = requestedFrom ?? poolCreatedAt;
  const inRange = point => point.at >= samplingFrom && point.at <= requestedTo;
  const budget = AbortSignal.timeout(6500);
  let best = { points: [], complete: false };
  const failures = [];
  for (const endpoint of endpoints) {
    if (budget.aborted) break;
    const signal = AbortSignal.any([budget, AbortSignal.timeout(2500)]);
    const result = await loadEndpoint(endpoint, samplingFrom, requestedTo, signal);
    if (result.failure) failures.push(new URL(endpoint).hostname + ": " + result.failure);
    if (result.complete && result.points.length >= 2) {
      best = result;
      break;
    }
    if (result.points.length > best.points.length) {
      best = { points: result.points, complete: false };
    }
  }
  if (!best.points.length) console.warn("Tendies history unavailable", failures.join(", "));
  const points = new Map(best.points.map(point => [point.at, point]));
  let retainedAt;
  if (points.size < 2 && tendiesHistoryBaseline.pool.toLowerCase() === tendiesPoolAddress.toLowerCase()) {
    for (const point of tendiesHistoryBaseline.points) {
      if (!inRange(point) || points.has(point.at)) continue;
      points.set(point.at, point);
      retainedAt = tendiesHistoryBaseline.observedAt;
    }
  }
  return { source: tendiesPoolSource, sourceUrl, unit: "WETH", points: [...points.values()], retainedAt,
    samplingFrom, complete: best.complete && requestedFrom !== null && retainedAt === undefined };
}

export const tendiesTradeRetention = 35 * 86_400_000;
const tradeBlockWindow = 400_000;

function decodeTrade(log, blocks) {
  if (log?.removed || log?.address?.toLowerCase() !== tendiesPoolAddress.toLowerCase() ||
      log.topics?.[0] !== swapTopic || !/^0x[\da-f]{320}$/i.test(log.data ?? "")) return null;
  const block = blocks.get(quantity(log.blockNumber));
  const index = quantity(log.logIndex);
  if (!block || block.hash !== log.blockHash?.toLowerCase() || !Number.isSafeInteger(index)) return null;
  const amount = word => Math.abs(Number(BigInt.asIntN(256, BigInt("0x" + log.data.slice(2 + word * 64, 66 + word * 64)))));
  const weth = amount(0);
  const token = amount(1);
  if (weth <= 0 || token <= 0) return null;
  return { block: block.number, index, at: block.at, price: weth / token, volume: token / 1e18 };
}

async function readTradeWindow(endpoint, from, to, signal) {
  const [start, end, logs] = await rpc(endpoint, [
    blockRequest(hex(from)),
    blockRequest(hex(to)),
    { method: "eth_getLogs", params: [{ address: tendiesPoolAddress, topics: [swapTopic],
      fromBlock: hex(from), toBlock: hex(to) }] },
  ], signal);
  const first = blockPoint(start);
  const last = blockPoint(end);
  if (!first || !last || !Array.isArray(logs)) return null;
  const numbers = [...new Set(logs.map(log => quantity(log?.blockNumber)))];
  if (numbers.some(number => !Number.isSafeInteger(number) || number < from || number > to)) return null;
  const blocks = (await rpc(endpoint, numbers.map(number => blockRequest(hex(number))), signal)).map(blockPoint);
  if (blocks.some((block, index) => block?.number !== numbers[index])) return null;
  const byNumber = new Map(blocks.map(block => [block.number, block]));
  const trades = logs.map(log => decodeTrade(log, byNumber));
  if (trades.some(trade => !trade)) return null;
  return { first, last, trades };
}

export async function collectTendiesTrades(scan, now = Date.now()) {
  for (const endpoint of [endpoints[0], tendiesRpcUrl]) {
    const signal = AbortSignal.timeout(10_000);
    const [chain, head] = await rpc(endpoint, [
      { method: "eth_chainId", params: [] }, blockRequest("finalized"),
    ], signal);
    const finalized = blockPoint(head);
    if (quantity(chain) !== 4663 || !finalized || finalized.at > now + 30_000) continue;
    const windows = [];
    if (!scan) {
      windows.push([Math.max(0, finalized.number - tradeBlockWindow + 1), finalized.number]);
    } else {
      if (scan.lastBlock < finalized.number) {
        windows.push([scan.lastBlock + 1, Math.min(scan.lastBlock + tradeBlockWindow, finalized.number)]);
      }
      if (scan.firstAt > Math.max(poolCreatedAt, now - tendiesTradeRetention) && scan.firstBlock > 0) {
        windows.push([Math.max(0, scan.firstBlock - tradeBlockWindow), scan.firstBlock - 1]);
      }
    }
    if (!windows.length) return [];
    const result = (await Promise.all(windows.map(([from, to]) => readTradeWindow(endpoint, from, to, signal)))).filter(Boolean);
    if (result.length) return result;
  }
  return [];
}
