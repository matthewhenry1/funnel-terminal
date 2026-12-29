import { tendiesFallbackRpcUrl } from "../market/tendies.js";
import { decodePoolSwap, v4Swap } from "./robinhood-activity.js";
import { alphaRpc, blockRequest, blockTag, parseBlock, quantity, robinhoodChainId } from "./robinhood-launches.js";

const blockSpan = 1200;
const reducedBlockSpan = 160;
const headOverlap = 32;
const maxLogs = 40;
const maxPoolCache = 24;
const refreshMs = 8000;
const idleRetryMs = 2500;
const maxHeadLagMs = 40_000;
const prime = { name: "Robinhood Chain RPC", rpc: alphaRpc };
const fallback = { name: "Pinax Robinhood Chain RPC", rpc: requests => alphaRpc(requests, fetch, tendiesFallbackRpcUrl) };
const retryable = new Set(["rpc_rate_limited", "rpc_unavailable", "rpc_incomplete", "head_delayed", "head_behind", "log_window_failed"]);

export function emptyAlphaTape(id, reason, poolId = null) {
  return { id, poolId, state: "unavailable", reason, coverage: null, totals: null, swaps: [] };
}

async function readSpan(provider, launch, prior, invalidatePrior, now) {
  const { rpc, name } = provider;
  const [chain, rawHead] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest("latest")]);
  if (quantity(chain) !== robinhoodChainId) throw new Error("wrong_chain");
  const head = parseBlock(rawHead);
  if (head.at > now() + 30_000 || now() - head.at > maxHeadLagMs || head.number < launch.block) {
    throw new Error("head_delayed");
  }
  const start = Math.max(launch.block, head.number - blockSpan + 1);
  let fromBlock = start;
  let readFrom = start;
  let retained = [];
  const preceding = prior?.coverage;
  if (preceding && preceding.throughBlock >= start) {
    if (preceding.throughBlock > head.number) throw new Error("head_behind");
    const anchor = preceding.throughBlock === head.number ? head : parseBlock((await rpc([blockRequest(preceding.throughBlock)]))[0]);
    if (anchor.number !== preceding.throughBlock) throw new Error("pool_block_mismatch");
    if (anchor.hash === preceding.throughBlockHash) {
      fromBlock = Math.max(start, preceding.fromBlock);
      readFrom = Math.max(fromBlock, preceding.throughBlock - headOverlap + 1);
      retained = prior.events.filter(event => event.block >= fromBlock && event.block < readFrom);
    } else invalidatePrior();
  }

  async function logsFrom(first) {
    if (first > head.number) return [];
    const [logs] = await rpc([{ method: "eth_getLogs", params: [{ address: launch.pool.manager,
      topics: [v4Swap, launch.pool.id], fromBlock: blockTag(first), toBlock: blockTag(head.number) }] }]);
    if (!Array.isArray(logs) || logs.length >= maxLogs) throw new Error("log_window_failed");
    return logs;
  }

  let logs;
  try {
    logs = await logsFrom(readFrom);
    if (retained.length + logs.length >= 2 * maxLogs) throw new Error("log_window_failed");
  } catch (error) {
    const reduced = Math.max(launch.block, head.number - reducedBlockSpan + 1);
    if (error.message !== "log_window_failed" || reduced <= fromBlock) throw error;
    fromBlock = reduced;
    readFrom = reduced;
    retained = [];
    logs = await logsFrom(readFrom);
  }

  const unique = new Map();
  for (const log of logs) {
    const number = quantity(log?.blockNumber);
    const logIndex = quantity(log?.logIndex);
    if (!Number.isSafeInteger(number) || number < readFrom || number > head.number ||
        !Number.isSafeInteger(logIndex) || log.topics?.[1] !== launch.pool.id) throw new Error("pool_log_mismatch");
    const key = `${log.blockHash}:${log.transactionHash}:${logIndex}`;
    const duplicate = unique.get(key);
    if (duplicate && (log.data !== duplicate.data || log.address !== duplicate.address ||
        JSON.stringify(log.topics) !== JSON.stringify(duplicate.topics))) throw new Error("pool_log_mismatch");
    unique.set(key, log);
  }
  const numbers = [...new Set([fromBlock, ...[...unique.values()].map(log => quantity(log.blockNumber))])];
  const transactions = [...new Set([...unique.values()].map(log => log.transactionHash))];
  const evidence = await rpc([...numbers.map(blockRequest),
    ...transactions.map(transaction => ({ method: "eth_getTransactionReceipt", params: [transaction] }))]);
  const blocks = new Map(numbers.map((number, index) => {
    const block = parseBlock(evidence[index]);
    if (block.number !== number || block.at > head.at) throw new Error("pool_block_mismatch");
    return [number, block];
  }));
  const receipts = new Map(transactions.map((transaction, index) => [transaction, evidence[numbers.length + index]]));
  const first = blocks.get(fromBlock);
  const events = [...retained];
  for (const log of unique.values()) {
    const block = blocks.get(quantity(log.blockNumber));
    if (block.at < first.at) throw new Error("pool_block_mismatch");
    const { action, exclusion } = decodePoolSwap(log, receipts.get(log.transactionHash), block, launch, { includeSignalExclusions: true });
    events.push({ block: block.number, index: quantity(log.logIndex), action: action ? { ...action, signalExclusion: exclusion } : null });
  }
  const confirmed = parseBlock((await rpc([blockRequest(head.number)]))[0]);
  if (confirmed.number !== head.number || confirmed.hash !== head.hash) {
    invalidatePrior();
    throw new Error("pool_block_changed");
  }
  events.sort((left, right) => right.block - left.block || right.index - left.index);
  const coverage = { basis: "latest", source: name, fromBlock, throughBlock: head.number, throughBlockHash: head.hash,
    fromAt: first.at, throughAt: head.at, observedAt: now(), reduced: fromBlock > start };
  const totals = { buys: 0, sells: 0, excluded: 0, signalExcluded: 0, buyWei: 0n, sellWei: 0n };
  const swaps = [];
  for (const event of events) {
    const { action } = event;
    if (!action) totals.excluded++;
    else {
      if (action.signalExclusion) totals.signalExcluded++;
      totals[`${action.direction}s`]++;
      totals[`${action.direction}Wei`] += BigInt(action.quoteWei);
      if (swaps.length < 12) swaps.push(action);
    }
  }
  return { id: launch.id, poolId: launch.pool.id, state: "observed", reason: null, coverage, events,
    totals: { ...totals, buyWei: totals.buyWei.toString(), sellWei: totals.sellWei.toString(),
      netWei: (totals.buyWei - totals.sellWei).toString() }, swaps };
}

export class RobinhoodTape {
  constructor({ providers = [prime, fallback], now = Date.now } = {}) {
    this.providers = providers;
    this.now = now;
    this.cache = new Map();
    this.active = null;
    this.nextScanAt = 0;
    this.failedScans = 0;
    this.retryAt = 0;
  }

  cached(launch) {
    const sample = this.cache.get(launch.evidenceId);
    if (!sample) return emptyAlphaTape(launch.id, "waiting_for_head", launch.pool.id);
    const { events, ...response } = sample;
    if (this.failedScans > 0 || this.now() - sample.coverage.throughAt > maxHeadLagMs) {
      return { ...response, state: "stale", reason: "head_refresh_delayed" };
    }
    return response;
  }

  async read(launch) {
    const key = launch.evidenceId;
    const previous = this.cache.get(key);
    if (this.now() - (previous?.coverage.observedAt ?? 0) < refreshMs) return this.cached(launch);
    if (this.active?.key === key) return this.active.promise;
    if (this.active || this.now() < Math.max(this.nextScanAt, this.retryAt)) return this.cached(launch);
    const promise = this.refresh(launch, previous);
    this.active = { key, promise };
    return promise;
  }

  async refresh(launch, previous) {
    const key = launch.evidenceId;
    let prior = previous;
    const invalidatePrior = () => {
      prior = null;
      this.cache.delete(key);
    };
    try {
      for (const provider of this.providers) {
        try {
          const sample = await readSpan(provider, launch, prior, invalidatePrior, this.now);
          this.cache.delete(key);
          this.cache.set(key, sample);
          if (this.cache.size > maxPoolCache) this.cache.delete(this.cache.keys().next().value);
          this.failedScans = 0;
          this.retryAt = 0;
          return this.cached(launch);
        } catch (error) {
          if (!retryable.has(error.message) && error.name !== "TimeoutError" && !(error instanceof TypeError)) break;
        }
      }
      this.failedScans++;
      this.retryAt = this.now() + Math.min(refreshMs * 2 ** this.failedScans, 60_000);
      return this.cache.has(key) ? this.cached(launch) : emptyAlphaTape(launch.id,
        previous && !prior ? "chain_reorganization" : "head_provider_unavailable", launch.pool.id);
    } finally {
      this.active = null;
      this.nextScanAt = this.now() + idleRetryMs;
    }
  }
}
