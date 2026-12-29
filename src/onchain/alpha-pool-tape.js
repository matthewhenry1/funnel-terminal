import { alphaRpc, blockRequest, blockTag, parseBlock, quantity } from "./robinhood-launches.js";
import { decodeEvmSwap } from "./curated-evm-market.js";
import { decodePumpSwapTrades, solanaMarketRpc } from "./curated-solana-market.js";
import { solanaMainnetGenesis } from "./network-ids.js";

export const poolTapeDisplayLimit = 50;

export function emptyPoolTape(id, reason = "pending_collection") {
  return { id, state: "unavailable", reason, source: null, checkedAt: null, fromAt: null,
    throughAt: null, throughPosition: null, swaps: [], total: 0 };
}

const evmTopics = {
  2: "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822",
  3: "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
};
const maxEvmLogs = 64;
const signaturePageSize = 1000;
const signatureBudget = 256;
const receiptBudget = 8;
const solanaColdLookback = 15 * 60_000;
const signaturePattern = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const hashPattern = /^0x[0-9a-f]{64}$/i;
const transient = new Set(["rpc_rate_limited", "rpc_unavailable", "rpc_incomplete", "log_window_failed",
  "tape_receipt_unavailable", "tape_receipt_logs_unavailable"]);

function validHeadTimestamp(at) {
  return Number.isSafeInteger(at) && at > 0 && at <= Date.now() + 30_000;
}

function recentStatus(throughPosition, headPosition, reason = "catching_up") {
  return throughPosition < headPosition ? { state: "catching_up", reason } : { state: "observed", reason: null };
}

async function evmLogWindow(market, from, proposedTo, rpc) {
  let to = proposedTo;
  const topic = evmTopics[market.version];
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const [rawFirst, rawLast, logs] = await rpc([blockRequest(from), blockRequest(to), {
        method: "eth_getLogs", params: [{ address: market.pool, topics: [topic], fromBlock: blockTag(from), toBlock: blockTag(to) }],
      }]);
      const first = parseBlock(rawFirst);
      const last = parseBlock(rawLast);
      if (first.number !== from || last.number !== to || first.at > last.at) throw new Error("tape_anchor_mismatch");
      if (!Array.isArray(logs) || logs.length >= maxEvmLogs) throw new Error("log_window_failed");
      const positions = new Set([from, to]);
      const ids = new Set();
      const entries = [];
      for (const log of logs) {
        const position = quantity(log?.blockNumber);
        const index = quantity(log?.logIndex);
        const key = log?.blockHash + ":" + log?.transactionHash + ":" + index;
        if (!Number.isSafeInteger(position) || position < from || position > to || !Number.isSafeInteger(index) ||
            log.removed !== false || log.address?.toLowerCase() !== market.pool || log.topics?.[0] !== topic ||
            !hashPattern.test(log.blockHash ?? "") || !hashPattern.test(log.transactionHash ?? "") ||
            !/^0x[0-9a-f]+$/i.test(log.data ?? "") || log.data.length !== 2 + (market.version === 2 ? 4 : 5) * 64) {
          throw new Error("tape_unverified_log");
        }
        if (ids.has(key)) continue;
        ids.add(key);
        positions.add(position);
        entries.push(log);
      }
      const requested = [...positions].sort((a, b) => a - b);
      const blocks = (await rpc(requested.map(blockRequest))).map(parseBlock);
      if (blocks.length !== requested.length || blocks[0]?.hash !== first.hash || blocks.at(-1)?.hash !== last.hash ||
          blocks.some((block, index) => block.number !== requested[index] || block.at < first.at || block.at > last.at)) {
        throw new Error("tape_anchor_mismatch");
      }
      return { first, last, entries, blocks: new Map(blocks.map(block => [block.number, block])) };
    } catch (error) {
      if (error.message !== "log_window_failed" || to <= from || attempt === 4) throw error;
      to = from + Math.floor((to - from) / 2);
    }
  }
}

export async function advanceEvmPoolTape(market, retained, decimals, rpc) {
  const [rawChain, rawHead] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest("finalized")]);
  const head = parseBlock(rawHead);
  if (quantity(rawChain) !== market.chainId || !validHeadTimestamp(head.at)) throw new Error("tape_chain_mismatch");
  const cursor = retained?.cursor;
  if (cursor?.number > head.number) throw new Error("rpc_head_behind");
  if (cursor) {
    const [header] = await rpc([blockRequest(cursor.number)]);
    const canonical = parseBlock(header);
    if (canonical.number !== cursor.number) throw new Error("tape_anchor_mismatch");
    if (canonical.hash !== cursor.hash) return { reset: true };
    if (head.number === cursor.number) {
      if (head.hash !== cursor.hash) throw new Error("tape_anchor_mismatch");
      return { ...retained, state: "observed", reason: null, swaps: [] };
    }
  }
  const span = market.version === 2 ? 120 : 5000;
  const from = cursor ? cursor.number + 1 : Math.max(0, head.number - span + 1);
  const to = Math.min(head.number, from + span - 1);
  const { first, last, entries, blocks } = await evmLogWindow(market, from, to, rpc);
  if (cursor && first.parentHash !== cursor.hash) throw new Error("tape_anchor_mismatch");
  if (last.number === head.number && last.hash !== head.hash) throw new Error("tape_anchor_mismatch");
  const swaps = [];
  for (const entry of entries) {
    const block = blocks.get(quantity(entry.blockNumber));
    if (!block || block.hash !== entry.blockHash.toLowerCase()) throw new Error("tape_anchor_mismatch");
    const swap = decodeEvmSwap(entry, market, block, market.token < market.quoteToken, decimals.base, decimals.quote);
    if (swap) swaps.push(swap);
  }
  return { ...recentStatus(last.number, head.number), cursor: last, fromAt: retained?.fromAt ?? first.at,
    throughAt: last.at, throughPosition: last.number, swaps };
}

function normalizeSignature(entry) {
  if (!signaturePattern.test(entry?.signature ?? "") || !Number.isSafeInteger(entry.slot) ||
      !Number.isSafeInteger(entry.blockTime) || entry.blockTime <= 0 ||
      entry.confirmationStatus !== "finalized" || !Object.hasOwn(entry, "err")) throw new Error("tape_unverified_signature");
  return { signature: entry.signature, slot: entry.slot, blockTime: entry.blockTime, failed: entry.err !== null };
}

function stageNewHead(head, retained) {
  return { phase: "seek", before: null, entries: [], bookmark: null, throughPosition: head.slot, throughAt: head.at,
    fromAt: retained?.fromAt ?? Math.max(0, head.at - solanaColdLookback) };
}

async function seekPoolSignatures(market, retained, pending, rpc) {
  const rows = await rpc("getSignaturesForAddress", [market.pool, {
    commitment: "finalized", limit: signaturePageSize, minContextSlot: pending.throughPosition,
    ...(pending.before && { before: pending.before }),
  }]);
  if (!Array.isArray(rows) || rows.length > signaturePageSize) throw new Error("tape_unverified_signature");
  const page = rows.map(normalizeSignature);
  const identities = new Set(pending.entries.map(entry => entry.signature));
  const result = { ...pending, entries: [...pending.entries] };
  let reachedBoundary = false;
  let priorSlot = pending.entries.at(-1)?.slot ?? Number.POSITIVE_INFINITY;
  for (const item of page) {
    if (item.slot > pending.throughPosition) continue;
    if (item.slot > priorSlot || identities.has(item.signature) || item.blockTime * 1000 > pending.throughAt) {
      throw new Error("tape_unverified_signature");
    }
    priorSlot = item.slot;
    if (retained?.cursor ? item.signature === retained.cursor.signature : item.blockTime * 1000 < pending.fromAt) {
      if (retained?.cursor && item.slot !== retained.cursor.slot) throw new Error("tape_cursor_missing");
      result.bookmark = item;
      reachedBoundary = true;
      break;
    }
    identities.add(item.signature);
    // A contiguous run of failed transactions cannot contain an executed swap.
    if (item.failed && result.entries.at(-1)?.failed) continue;
    result.entries.push(item);
    if (result.entries.length > signatureBudget) {
      // Finish the earliest receipts first. The newer range is still beyond the committed cursor.
      result.omittedNextSlot = result.entries.shift().slot;
    }
  }
  if (!reachedBoundary && page.length < signaturePageSize) {
    if (retained?.cursor) throw new Error("tape_cursor_missing");
    reachedBoundary = true;
  }
  if (reachedBoundary) return { ...result, phase: "decode" };
  const before = page.at(-1)?.signature;
  if (!before || before === pending.before) throw new Error("tape_cursor_missing");
  return { ...result, before };
}

export async function advanceSolanaPoolTape(market, retained, decimals, rpc) {
  const [chain, slot] = await Promise.all([rpc("getGenesisHash", []), rpc("getSlot", [{ commitment: "finalized" }])]);
  if (chain !== solanaMainnetGenesis || !Number.isSafeInteger(slot)) throw new Error("tape_chain_mismatch");
  if (slot < (retained?.throughPosition ?? 0) || slot < (retained?.pending?.throughPosition ?? 0)) throw new Error("rpc_head_behind");
  const seconds = await rpc("getBlockTime", [slot]);
  const at = seconds * 1000;
  if (!Number.isSafeInteger(seconds) || !validHeadTimestamp(at)) throw new Error("tape_anchor_mismatch");
  if (!retained?.pending && retained?.throughPosition === slot) return { ...retained, state: "observed", reason: null, swaps: [] };
  let pending = retained?.pending ?? stageNewHead({ slot, at }, retained);
  if (pending.phase === "seek") pending = await seekPoolSignatures(market, retained, pending, rpc);
  if (pending.phase === "seek") return { ...retained, state: "catching_up", reason: "seeking_cursor", pending, swaps: [] };

  let receiptReads = 0;
  const batch = [];
  for (const entry of pending.entries.toReversed()) {
    if (!entry.failed && ++receiptReads > receiptBudget) break;
    batch.push(entry);
  }
  const results = await Promise.all(batch.map(async entry => {
    if (entry.failed) return [];
    const receipt = await rpc("getTransaction", [entry.signature, {
      commitment: "finalized", encoding: "jsonParsed", maxSupportedTransactionVersion: 1,
    }]);
    if (!receipt) throw new Error("tape_receipt_unavailable");
    return decodePumpSwapTrades(receipt, entry, market, decimals.base, true);
  }));
  const remaining = pending.entries.slice(0, pending.entries.length - batch.length);
  const cursor = batch.at(-1) ?? retained?.cursor ?? pending.bookmark;
  const unverifiedSlot = remaining.at(-1)?.slot ?? pending.omittedNextSlot;
  if (unverifiedSlot !== undefined) {
    const completed = batch.findLast(entry => entry.slot < unverifiedSlot);
    return {
      state: "catching_up", reason: remaining.length ? "verifying_receipts" : "draining_backlog", cursor, fromAt: pending.fromAt,
      throughAt: completed ? completed.blockTime * 1000 : retained?.throughAt,
      throughPosition: completed?.slot ?? retained?.throughPosition, swaps: results.flat(),
      pending: remaining.length ? { ...pending, entries: remaining } : null,
    };
  }
  return { ...recentStatus(pending.throughPosition, slot), cursor, fromAt: pending.fromAt,
    throughAt: pending.throughAt, throughPosition: pending.throughPosition,
    swaps: results.flat(), pending: null };
}

export async function advancePoolTape(market, retained, decimals) {
  const read = provider => market.kind === "evm" ?
    advanceEvmPoolTape(market, retained, decimals, requests => alphaRpc(requests, fetch, provider.endpoint)) :
    advanceSolanaPoolTape(market, retained, decimals, (method, params) => solanaMarketRpc(provider.endpoint, method, params));
  let provider = market;
  let result;
  try {
    result = await read(provider);
  } catch (error) {
    if (!market.fallback || (!transient.has(error.message) && error.name !== "TimeoutError" && !(error instanceof TypeError))) throw error;
    provider = { ...market, ...market.fallback };
    result = await read(provider);
  }
  return { ...result, source: provider.source };
}
