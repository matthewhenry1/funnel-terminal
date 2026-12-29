import { setTimeout as delay } from "node:timers/promises";
import { decodeEventLog, decodeFunctionResult, encodeFunctionData, formatEther, parseAbi, parseEther, zeroAddress } from "viem";
import { alphaRpc, blockRequest, blockTag, parseBlock, robinhoodChainId } from "../src/onchain/robinhood-launches.js";

const origin = new URL(process.argv[2] ?? "https://terminal.matthewhenry.dev");
const decisionDelayMs = 60_000;
const horizonsMinutes = [0, 5, 15, 60, 360, 1440];
const lots = ["0.01", "0.05"].map(amount => parseEther(amount));
const poolManager = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
const quoter = "0x8dc178efb8111bb0973dd9d722ebeff267c98f94";
const initializeAbi = parseAbi([
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)",
]);
const quoteAbi = parseAbi([
  "function quoteExactInputSingle(((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,bool zeroForOne,uint128 exactAmount,bytes hookData) params) returns (uint256 amountOut,uint256 gasEstimate)",
]);
const functionName = "quoteExactInputSingle";
let nextRequestAt = 0;
let rateLimited = false;
async function rpc(requests) {
  if (rateLimited) throw new Error("rpc_rate_limited");
  await delay(Math.max(0, nextRequestAt - Date.now()));
  nextRequestAt = Date.now() + 800;
  try {
    return await alphaRpc(requests);
  } catch (error) {
    rateLimited = error.message === "rpc_rate_limited";
    throw error;
  }
}
const blocks = new Map();

async function read(path) {
  const response = await fetch(new URL("/api/alpha/" + path, origin), { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error("HTTP " + response.status + " for " + path);
  return response.json();
}

async function block(number, verify = false) {
  if (!verify && blocks.has(number)) return blocks.get(number);
  const [raw] = await rpc([blockRequest(number)]);
  const parsed = parseBlock(raw);
  if (parsed.number !== number) throw new Error("unexpected_block_number");
  blocks.set(number, parsed);
  return parsed;
}

async function firstBlock(target, low, high) {
  if (high.at < target || low.at >= target) return null;
  for (let step = 0; high.number - low.number > 1 && step < 28; step++) {
    const span = high.number - low.number;
    const estimate = Math.floor(span * (target - low.at) / (high.at - low.at));
    const offset = step < 3 ? Math.max(1, Math.min(span - 1, estimate)) : Math.floor(span / 2);
    const middle = await block(low.number + offset);
    if (middle.at >= target) high = middle;
    else low = middle;
  }
  return high.number - low.number === 1 ? high : null;
}

async function exactPool(candidate) {
  const { launch } = await read("token?id=" + encodeURIComponent(candidate.id));
  if (launch?.pool?.id !== candidate.poolId || launch.pool.manager !== poolManager ||
      launch.quoteAddress !== zeroAddress) return null;
  const [receipt] = await rpc([{ method: "eth_getTransactionReceipt", params: [launch.transaction] }]);
  if (receipt?.status !== "0x1" || receipt.blockHash !== launch.blockHash) return null;
  const initialize = receipt.logs.find(log => log.address?.toLowerCase() === poolManager && log.topics[1] === launch.pool.id);
  if (!initialize) return null;
  const { args: key } = decodeEventLog({ abi: initializeAbi, topics: initialize.topics, data: initialize.data });
  return key.currency0 === zeroAddress && key.currency1.toLowerCase() === launch.contract &&
    key.hooks.toLowerCase() === launch.pool.hook ? key : null;
}

async function quotes(poolKey, anchor, zeroForOne, inputs) {
  const results = await rpc(inputs.map(exactAmount => ({
    method: "eth_call", allowFailure: true, params: [{ to: quoter, data: encodeFunctionData({
      abi: quoteAbi, functionName, args: [{ poolKey, zeroForOne, exactAmount, hookData: "0x" }],
    }) }, blockTag(anchor.number)],
  })));
  if ((await block(anchor.number, true)).hash !== anchor.hash) throw new Error("quote_anchor_changed");
  return results.map(result => {
    if (!result || result === "0x") return null;
    const [out, quoterGas] = decodeFunctionResult({ abi: quoteAbi, functionName, data: result });
    return out > 0n ? { out, quoterGas } : null;
  });
}

async function inspectSignal(event, latest, finalized) {
  const { candidate } = event.evidence;
  const startAt = event.receivedAt + decisionDelayMs;
  const evidence = { cursor: event.cursor, publishedAt: event.receivedAt, startAt, token: candidate.id,
    symbol: candidate.identity?.symbol ?? null, pool: candidate.poolId, scanLagMs: event.receivedAt - candidate.window.throughAt };
  const key = await exactPool(candidate);
  if (!key) return { ...evidence, state: "unverified_pool", outcomes: [] };
  const lower = await block(candidate.window.throughBlock);
  const anchors = new Map();
  for (const minutes of horizonsMinutes) {
    anchors.set(minutes, await firstBlock(startAt + minutes * 60_000, lower, latest));
  }
  const entry = anchors.get(0);
  if (!entry) return { ...evidence, state: "entry_block_unavailable", outcomes: [] };
  const buys = await quotes(key, entry, true, lots);
  const outcomes = [];
  for (const [minutes, anchor] of anchors) {
    if (!anchor) {
      outcomes.push({ minutes, state: startAt + minutes * 60_000 > latest.at ? "pending" : "exit_block_unavailable" });
      continue;
    }
    const inputs = buys.flatMap(buy => buy ? [buy.out] : []);
    const sells = inputs.length ? await quotes(key, anchor, false, inputs) : [];
    let exitIndex = 0;
    const lotsAtHorizon = lots.map((lot, index) => {
      const buy = buys[index];
      const exit = buy ? sells[exitIndex++] : null;
      return { ethIn: formatEther(lot), tokenOutRaw: buy?.out.toString() ?? null,
        buyQuoterGasUnits: buy?.quoterGas.toString() ?? null,
        state: !buy ? "buy_quote_unavailable" : exit ? "quoted" : "sell_quote_unavailable",
        ethOut: exit ? formatEther(exit.out) : null, sellQuoterGasUnits: exit?.quoterGas.toString() ?? null,
        returnBeforeTransactionGasPercent: exit ? Number((exit.out - lot) * 10_000n / lot) / 100 : null };
    });
    outcomes.push({ minutes, state: anchor.number <= finalized.number ? "finalized" : "provisional",
      anchor: { number: anchor.number, hash: anchor.hash, at: anchor.at }, lots: lotsAtHorizon });
  }
  return { ...evidence, state: buys.some(Boolean) ? "observed" : "entry_quote_unavailable", outcomes };
}

const { head } = await read("events?includeSignals=true&limit=1");
const startCursor = process.argv[3] === undefined ? null : Number(process.argv[3]);
if (startCursor !== null && (!Number.isSafeInteger(startCursor) || startCursor < 0)) throw new Error("invalid_start_cursor");
const journal = await read("events?includeSignals=true&after=" + (startCursor ?? Math.max(0, head - 100)) + "&limit=100");
if (journal.state !== "ok") throw new Error("signal_journal_" + journal.state);
const { events } = journal;
const removed = new Set(events.filter(event => event.kind === "signal.publication_corrected").map(event => event.evidence.originalCursor));
const publications = events.filter(event => event.kind === "signal.published" && event.evidence.quoteUnit === "ETH" && !removed.has(event.cursor));
const signals = startCursor === null ? publications.slice(-4) : publications.slice(0, 4);
const [rawLatest, rawFinalized, chain] = await rpc([blockRequest("latest"), blockRequest("finalized"), { method: "eth_chainId", params: [] }]);
if (Number(chain) !== robinhoodChainId) throw new Error("unexpected_rpc_network");
const latest = parseBlock(rawLatest);
const finalized = parseBlock(rawFinalized);
const results = [];
for (const event of signals) {
  try {
    results.push(await inspectSignal(event, latest, finalized));
  } catch (error) {
    results.push({ cursor: event.cursor, token: event.evidence.candidate.id, symbol: event.evidence.candidate.identity?.symbol ?? null,
      state: "quote_probe_failed", reason: error.message });
  }
}
console.log(JSON.stringify({ observedAt: Date.now(), origin: origin.origin, journalHead: head, startCursor, latest, finalized, decisionDelayMs, quoter,
  basis: "Independent read-only exact-input entry and exit simulations on the unchanged historical pool states. Quoter gas units exclude transaction costs.",
  results }, null, 2));
