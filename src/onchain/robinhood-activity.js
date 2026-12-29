import { tendiesFallbackRpcUrl } from "../market/tendies.js";
import { alphaRpc, blockRequest, blockTag, explorer, parseBlock, ponsV3, quantity, robinhoodChain, robinhoodChainId } from "./robinhood-launches.js";

export const activityScheduleMs = 2 * 60_000;
export const activityFreshMs = 3 * activityScheduleMs;
export const activityWindowMs = 25 * 60_000;
export const activityMethod = "pons_v3_native_eth_pool_flow_v1";
export const nativeEth = "0x" + "0".repeat(40);
export const v4Swap = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
const v3Swap = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
const modifyLiquidity = "0xf208f4912782fd25c7f114ca3723a2d5dd6f3bcc3ac8db5af63baa85f711d5ec";
export const erc20Transfer = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const maxBlocks = 20_000;
const maxWindowLogs = 1024;
const maxRangeLogs = 256;
const logSpan = 2500;
const receiptBudget = 80;
const transportBudget = 36;
const methodBudget = 112;
const primaryActivityCooldown = 5 * 60_000;

function signedWord(data, offset) {
  const value = BigInt("0x" + data.slice(2 + offset * 64, 66 + offset * 64));
  const signed = BigInt.asIntN(128, value);
  if (BigInt.asUintN(256, signed) !== value) throw new Error("invalid_pool_swap");
  return signed;
}

function sameEvent(left, right) {
  return left.logIndex === right.logIndex && left.address === right.address &&
    left.data === right.data && JSON.stringify(left.topics) === JSON.stringify(right.topics);
}

export function decodePoolSwap(log, receipt, block, launch, { includeSignalExclusions = false } = {}) {
  if (launch.quoteAddress !== nativeEth || !launch.pool ||
      log.address !== launch.pool.manager || log.topics?.[0] !== v4Swap ||
      log.topics?.[1] !== launch.pool.id || log.topics.length !== 3 ||
      !/^0x0{24}[0-9a-f]{40}$/.test(log.topics[2]) ||
      !/^0x[0-9a-f]{384}$/.test(log.data ?? "") || log.removed ||
      !/^0x[0-9a-f]{64}$/.test(log.transactionHash) ||
      !Number.isSafeInteger(quantity(log.logIndex)) || block.hash !== log.blockHash ||
      block.number !== quantity(log.blockNumber) || block.number < launch.block ||
      receipt?.status !== "0x1" || receipt.blockHash !== block.hash ||
      receipt.transactionHash !== log.transactionHash ||
      !/^0x[0-9a-f]{40}$/.test(receipt.from ?? "") ||
      !receipt.logs?.some(item => sameEvent(item, log))) throw new Error("unverified_pool_swap");

  // ETH is currency0 in these pools. Positive deltas are owed to the swap caller.
  const quote = signedWord(log.data, 0);
  const token = signedWord(log.data, 1);
  const supportedDeltas = quote !== 0n && token !== 0n && (quote < 0n) !== (token < 0n);
  let exclusion = null;
  if (receipt.transactionHash === launch.transaction ||
      receipt.logs.some(item => item.address === ponsV3.emitter && item.topics?.[0] === ponsV3.topic)) {
    exclusion = "launch";
  } else if (receipt.from === launch.deployer) {
    exclusion = "launch_submitter";
  } else if (receipt.logs.filter(item => item.topics?.[0] === v4Swap || item.topics?.[0] === v3Swap).length !== 1 ||
      receipt.logs.some(item => item.address === launch.pool.manager && item.topics?.[0] === modifyLiquidity)) {
    exclusion = "complex_route";
  } else if (!supportedDeltas) {
    exclusion = "unsupported_deltas";
  }
  const direction = quote < 0n ? "buy" : "sell";
  const action = !supportedDeltas || (exclusion && !includeSignalExclusions) ? null : {
    tokenId: launch.id, evidenceId: [robinhoodChainId, block.hash, log.transactionHash, quantity(log.logIndex)].join(":"),
    direction, at: block.at, block: block.number, transaction: log.transactionHash,
    quoteWei: (quote < 0n ? -quote : quote).toString(), tokenDeltaRaw: token.toString(),
    sourceUrl: explorer + "/tx/" + log.transactionHash };
  const transactionTo = /^0x[0-9a-f]{40}$/.test(receipt.to ?? "") ? receipt.to : null;
  return { action, exclusion, raw: { block, log, transactionFrom: receipt.from, transactionTo,
    receiptEvidence: receipt.logs.filter(item => item.address === launch.pool.manager ||
      item.address === ponsV3.emitter || (item.address === launch.contract && item.topics?.[0] === erc20Transfer) ||
      item.topics?.[0] === v3Swap) } };
}

export async function scanPoolActivity(head, launches, now, rpc = alphaRpc, windowMs = activityWindowMs, replay,
    { receiptLimit = receiptBudget, methodsRemaining = () => Infinity } = {}) {
  const fromAt = Math.max(0, head.at - windowMs);
  const pools = new Map(launches.map(launch => [launch.pool.id, launch]));
  const toBlock = head.number;
  const oldestPoolBlock = Math.min(...launches.map(launch => launch.block));
  if (!pools.size) return { fromAt, fromBlock: toBlock, complete: false, logs: [], observedAt: now };

  // Search only where a tracked pool exists. A prior verified finalized launch
  // proves the pool could not trade before that block.
  const minBlock = Math.max(oldestPoolBlock, toBlock - maxBlocks + 1);
  async function readBlock(number) {
    const block = parseBlock((await rpc([blockRequest(number)]))[0]);
    if (block.number !== number) throw new Error("pool_block_mismatch");
    return block;
  }
  let fromBlock = minBlock;
  let complete;
  if (replay?.frozen) {
    if ((await readBlock(toBlock)).hash !== head.hash || !Number.isSafeInteger(replay.fromBlock) ||
        replay.fromBlock < minBlock || replay.fromBlock > toBlock || typeof replay.windowComplete !== "boolean") {
      throw new Error("activity_checkpoint_changed");
    }
    fromBlock = replay.fromBlock;
    complete = replay.windowComplete;
  } else {
    const earliest = await readBlock(minBlock);
    complete = earliest.at <= fromAt || minBlock === oldestPoolBlock;
    if (earliest.at < fromAt) {
      let before = earliest;
      let after = head;
      while (after.number - before.number > 1) {
        const span = after.number - before.number;
        const interior = Math.min(7, span - 1);
        const numbers = Array.from({ length: interior }, (_, index) =>
          before.number + Math.floor(span * (index + 1) / (interior + 1)));
        const samples = (await rpc(numbers.map(blockRequest))).map(parseBlock);
        const bounds = [before, ...samples, after];
        if (samples.some((block, index) => block.number !== numbers[index]) ||
            bounds.some((block, index) => index > 0 && block.at < bounds[index - 1].at)) {
          throw new Error("pool_block_mismatch");
        }
        const bound = bounds.findIndex(block => block.at >= fromAt);
        before = bounds[bound - 1];
        after = bounds[bound];
      }
      fromBlock = after.number;
    }
  }
  let logRequests = 0;
  async function readLogs(start, end, reserve) {
    if (methodsRemaining() <= reserve) throw new Error("activity_rpc_budget");
    if (++logRequests > 24) throw new Error("activity_log_budget");
    try {
      const logs = (await rpc([{ method: "eth_getLogs", params: [{
        address: launches[0].pool.manager, topics: [v4Swap, [...pools.keys()]],
        fromBlock: blockTag(start), toBlock: blockTag(end),
      }] }]))[0];
      if (!Array.isArray(logs) || logs.length >= maxRangeLogs) throw new Error("log_window_failed");
      return logs;
    } catch (error) {
      if (error.message !== "log_window_failed" || start === end) throw error;
      const middle = Math.floor((start + end) / 2);
      return [...await readLogs(start, middle, reserve), ...await readLogs(middle + 1, end, reserve)];
    }
  }
  let nextBlock = fromBlock;
  let retained = [];
  let reused = false;
  const reusable = replay && replay.fromBlock <= fromBlock && replay.head.number >= fromBlock && replay.head.number <= toBlock &&
    launches.every(launch => replay.poolIds.has(launch.pool.id) || launch.block > replay.head.number);
  if (reusable) {
    const previous = await readBlock(replay.head.number);
    if (previous.hash === replay.head.hash) {
      nextBlock = previous.number + 1;
      reused = true;
      retained = replay.logs.filter(event => event.raw.block.number >= fromBlock && pools.has(event.raw.log.topics[1]));
    } else if (replay.frozen) {
      throw new Error("activity_checkpoint_changed");
    }
  } else if (replay?.frozen) {
    throw new Error("activity_checkpoint_changed");
  }

  const logs = [];
  const hashes = new Set();
  let throughBlock = toBlock;
  let blockChecks = 0;
  const finalChecks = 2;
  // Retained evidence does not consume this pass's receipt budget. Only a
  // fully verified block is a restart point, even when several swaps share it.
  for (let start = nextBlock; start <= toBlock && throughBlock === toBlock; start += logSpan) {
    const end = Math.min(toBlock, start + logSpan - 1);
    let entries;
    try {
      entries = await readLogs(start, end, blockChecks + hashes.size + finalChecks);
    } catch (error) {
      if (error.message !== "activity_rpc_budget" || !logs.length) throw error;
      throughBlock = start - 1;
      break;
    }
    const batches = new Map();
    const seen = new Set();
    for (const log of entries) {
      const number = quantity(log.blockNumber);
      const index = quantity(log.logIndex);
      if (!Number.isSafeInteger(number) || number < start || number > end || !Number.isSafeInteger(index) ||
          log.address !== launches[0].pool.manager || log.topics?.[0] !== v4Swap || !pools.has(log.topics?.[1]) ||
          !/^0x[0-9a-f]{64}$/.test(log.blockHash) || !/^0x[0-9a-f]{64}$/.test(log.transactionHash)) {
        throw new Error("pool_log_mismatch");
      }
      const key = [log.blockHash, log.transactionHash, index].join(":");
      if (seen.has(key)) continue;
      seen.add(key);
      if (!batches.has(number)) batches.set(number, []);
      batches.get(number).push(log);
    }
    for (const [number, batch] of [...batches].sort(([left], [right]) => left - right)) {
      const nextHashes = new Set(batch.map(log => log.transactionHash).filter(hash => !hashes.has(hash)));
      const nextReceiptCount = hashes.size + nextHashes.size;
      const nextMethodCount = nextReceiptCount + blockChecks + 1 + finalChecks;
      if (nextReceiptCount > receiptLimit || nextMethodCount > methodsRemaining()) {
        if (!logs.length && number === nextBlock) {
          throw new Error(nextReceiptCount > receiptLimit ? "activity_log_budget" : "activity_rpc_budget");
        }
        throughBlock = number - 1;
        break;
      }
      for (const hash of nextHashes) hashes.add(hash);
      blockChecks++;
      logs.push(...batch);
      if (retained.length + logs.length > maxWindowLogs) throw new Error("activity_log_budget");
    }
  }
  const blocks = new Map((await rpc([...new Set(logs.map(log => quantity(log.blockNumber)))].map(blockRequest)))
    .map(parseBlock).map(block => [block.number, block]));
  const receipts = new Map((await rpc([...hashes].map(transactionHash => ({
    method: "eth_getTransactionReceipt", params: [transactionHash],
  })))).map(receipt => [receipt?.transactionHash, receipt]));
  const evidence = logs.map(log => {
    const block = blocks.get(quantity(log.blockNumber));
    if (!block || block.at < fromAt || block.at > head.at) throw new Error("pool_log_time_mismatch");
    return decodePoolSwap(log, receipts.get(log.transactionHash), block, pools.get(log.topics[1]));
  });
  const progress = throughBlock < toBlock ? await readBlock(throughBlock) : null;
  if ((await readBlock(toBlock)).hash !== head.hash) {
    throw new Error(replay?.frozen ? "activity_checkpoint_changed" : "pool_block_changed");
  }
  if (progress && progress.at > head.at) throw new Error("pool_block_changed");
  return { fromAt, fromBlock, complete: complete && !progress, windowComplete: complete, progress, verifiedThrough: progress ?? head,
    logs: [...retained, ...evidence], newLogs: evidence, observedAt: now,
    ...(reused && replay.source ? { retainedSource: replay.source } : {}) };
}

export async function collectPoolActivity(head, launches, now, { useFallback = false, replay } = {}) {
  let retryPrimaryAt = null;
  let receiptsLeft = receiptBudget;
  let requestsLeft = transportBudget;
  let methodsLeft = methodBudget;
  const call = endpoint => requests => alphaRpc(requests, (url, init) => {
    const batch = JSON.parse(init.body);
    const receipts = batch.filter(request => request.method === "eth_getTransactionReceipt").length;
    if (requestsLeft <= 0 || receipts > receiptsLeft || batch.length > methodsLeft) throw new Error("activity_rpc_budget");
    requestsLeft--;
    receiptsLeft -= receipts;
    methodsLeft -= batch.length;
    return fetch(url, init);
  }, endpoint);
  const limits = () => ({ receiptLimit: receiptsLeft, methodsRemaining: () => methodsLeft });
  const withSource = (snapshot, source) => ({ ...snapshot, retryPrimaryAt,
    rpcSource: [...new Set([...(snapshot.retainedSource?.split(" + ") ?? []), source])].join(" + ") });
  async function bounded(rpc) {
    if (!receiptsLeft || !requestsLeft || !methodsLeft) throw new Error("activity_rpc_budget");
    try {
      return await scanPoolActivity(head, launches, now, rpc, activityWindowMs, replay, limits());
    } catch (error) {
      if (!["activity_log_budget", "log_window_failed"].includes(error.message)) throw error;
      if (!receiptsLeft || !requestsLeft || !methodsLeft) throw new Error("activity_rpc_budget");
      const sample = await scanPoolActivity(head, launches, now, rpc, 3 * 60_000, replay?.frozen ? undefined : replay, limits());
      return { ...sample, complete: false, progress: null, reduced: true };
    }
  }
  if (!useFallback) {
    try {
      const snapshot = await bounded(call());
      return withSource(snapshot, "Robinhood Chain RPC");
    } catch (error) {
      if (!["rpc_rate_limited", "rpc_unavailable", "rpc_incomplete", "log_window_failed", "activity_log_budget"].includes(error.message) &&
          error.name !== "TimeoutError" && !(error instanceof TypeError)) throw error;
      if (error.message === "rpc_rate_limited") retryPrimaryAt = now + primaryActivityCooldown;
    }
  }
  const fallback = call(tendiesFallbackRpcUrl);
  try {
    const [chain, finalized, reference] = await fallback([{ method: "eth_chainId", params: [] },
      blockRequest("finalized"), blockRequest(head.number)]);
    const anchor = parseBlock(reference);
    if (quantity(chain) !== robinhoodChainId || parseBlock(finalized).number < head.number || anchor.number !== head.number) {
      throw new Error("pool_block_mismatch");
    }
    if (anchor.hash !== head.hash) throw new Error(replay?.frozen ? "activity_checkpoint_changed" : "pool_block_mismatch");
    const snapshot = await bounded(fallback);
    return withSource(snapshot, "Pinax Robinhood Chain RPC");
  } catch (error) {
    if (retryPrimaryAt !== null) error.retryPrimaryAt = retryPrimaryAt;
    throw error;
  }
}

export function summarizePoolActivity(head, launches, scan) {
  const rows = launches.map(launch => {
    const relevant = scan.logs.filter(event => event.raw.log.topics[1] === launch.pool.id);
    const swaps = relevant.flatMap(event => event.action ? [event.action] : []);
    const buys = swaps.filter(action => action.direction === "buy");
    const sells = swaps.filter(action => action.direction === "sell");
    const quoteVolume = actions => actions.reduce((sum, action) => sum + BigInt(action.quoteWei), 0n);
    const buyWei = quoteVolume(buys);
    const sellWei = quoteVolume(sells);
    const net = buyWei - sellWei;
    let unrankedReason = null;
    if (scan.progress || scan.reduced || (!scan.complete && launch.block < scan.fromBlock)) unrankedReason = "incomplete_window";
    else if (relevant.some(event => event.exclusion === "complex_route" || event.exclusion === "unsupported_deltas")) {
      unrankedReason = "ambiguous_flow";
    }
    else if (buys.length < 2) unrankedReason = "fewer_than_two_buys";
    else if (net <= 0n) unrankedReason = "no_positive_flow";
    return { token: launch.id, contract: launch.contract, launchedAt: launch.launchedAt,
      poolId: launch.pool.id, rank: null, unrankedReason, buys: buys.length, sells: sells.length,
      excluded: relevant.length - swaps.length, buyWei: buyWei.toString(), sellWei: sellWei.toString(), netWei: net.toString(),
      swaps: swaps.sort((left, right) => right.block - left.block || right.evidenceId.localeCompare(left.evidenceId)).slice(0, 6) };
  });
  rows.sort((left, right) => {
    const rankable = Number(Boolean(left.unrankedReason)) - Number(Boolean(right.unrankedReason));
    if (rankable) return rankable;
    const difference = BigInt(right.netWei) - BigInt(left.netWei);
    return difference ? (difference > 0n ? 1 : -1) : left.token.localeCompare(right.token);
  });
  let rank = 0;
  for (const row of rows) if (!row.unrankedReason) row.rank = ++rank;
  return { chain: robinhoodChain, basis: activityMethod, status: rows.length ? "observed" : "unavailable",
    reason: scan.progress ? "receipt_verification_pending" : scan.reduced ? "coverage_budget" : rows.length ? null : "no_covered_pools",
    fromAt: scan.fromAt, throughAt: scan.verifiedThrough?.at ?? head.at, fromBlock: scan.fromBlock,
    throughBlock: scan.verifiedThrough?.number ?? head.number, observedAt: scan.observedAt, quoteUnit: "ETH",
    rpcSource: scan.rpcSource ?? null, complete: scan.complete, rows };
}

export function emptyPoolActivity(reason) {
  return { chain: robinhoodChain, basis: activityMethod, status: "unavailable", reason, fromAt: null, throughAt: null,
    fromBlock: null, throughBlock: null, observedAt: null, quoteUnit: "ETH", rpcSource: null, complete: false, rows: [] };
}
