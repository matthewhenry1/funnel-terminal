import { zeroAddress } from "viem";
import {
  paperQuoteDelayMs, paperQuoteGraceMs, paperQuoteInputWei, ponsNativePoolKey, readPonsPoolQuote,
} from "./alpha-paper-quotes.js";
import { blockRequest, parseBlock, ponsV3, robinhoodChainId } from "./robinhood-launches.js";

export const recencyControlWindowMs = 60 * 60_000;
export const primaryPaperHorizon = 60;

export function selectLaunchRecencyControl(catalog, candidate, publishedAt) {
  const since = publishedAt - recencyControlWindowMs;
  if (catalog.state === "unavailable" || catalog.coverage?.throughAt == null ||
      catalog.coverage.throughAt < publishedAt) return { launch: null, reason: "catalog_coverage_incomplete" };

  // The retained page is already newest first. Stop at its first eligible exact pool.
  const launch = catalog.launches.find(item => item.protocol === ponsV3.version &&
    item.quoteAddress === zeroAddress && item.pool?.id && item.finality === "finalized" &&
    item.id !== candidate.id && item.pool.id !== candidate.poolId &&
    item.launchedAt >= since && item.launchedAt <= publishedAt && item.receivedAt <= publishedAt);
  if (launch) return { launch, reason: null };

  const incomplete = catalog.nextPage || catalog.coverage.fromAt == null || catalog.coverage.fromAt > since;
  return { launch: null, reason: incomplete ? "catalog_coverage_incomplete" : "no_eligible_launch" };
}

function suitableAnchor(observation, dueAt) {
  return observation?.blockHash && Number.isSafeInteger(observation.block) &&
    observation.state !== "orphaned" && observation.dueAt === dueAt &&
    observation.blockAt >= dueAt && observation.blockAt < dueAt + paperQuoteGraceMs;
}

function witness(observation, rawBlock) {
  const block = parseBlock(rawBlock);
  return block.number === observation.block && block.hash === observation.blockHash && block.at === observation.blockAt;
}

async function replayPool(launch, receipt, entry, exit, rpc) {
  const record = {
    id: launch.id, symbol: launch.identity?.symbol ?? null, poolId: launch.pool.id,
    launchedAt: launch.launchedAt, receivedAt: launch.receivedAt, launchUrl: launch.sourceUrl,
    entry: null, entrySellCheck: null, exit: null, profitableBeforeTransactionCosts: null, returnPercentBeforeTransactionCosts: null,
  };
  const key = receipt?.status === "0x1" && receipt.blockHash === launch.blockHash
    ? ponsNativePoolKey(launch, receipt.logs) : null;
  if (!key) return { ...record, status: "pool_unverified" };

  async function quote(direction, amount, anchor) {
    try {
      const result = await readPonsPoolQuote(key, launch.pool.id, direction, amount, anchor.blockHash, rpc);
      return { ...result, status: result.amountOut ? "quoted" : result.reason };
    } catch (error) {
      if (error.message === "rpc_rate_limited") throw error;
      return { status: "quote_unavailable", reason: error.message };
    }
  }

  record.entry = await quote(true, paperQuoteInputWei, entry);
  if (!record.entry.amountOut) return { ...record, status: "entry_unmeasured" };
  record.entrySellCheck = await quote(false, record.entry.amountOut, entry);
  if (!record.entrySellCheck.amountOut) return { ...record, status: "entry_blocked" };
  record.exit = await quote(false, record.entry.amountOut, exit);
  if (!record.exit.amountOut) return { ...record, status: "exit_unmeasured" };

  const input = BigInt(paperQuoteInputWei);
  const output = BigInt(record.exit.amountOut);
  return { ...record, status: "measured", profitableBeforeTransactionCosts: output > input,
    returnPercentBeforeTransactionCosts: Number(output - input) / Number(input) * 100 };
}

export async function replayPaperPair({ publication, signalLaunch, sample, catalog, rpc }) {
  const { cursor, receivedAt: publishedAt, evidence: { candidate } } = publication;
  const startAt = publishedAt + paperQuoteDelayMs;
  const comparison = {
    method: "pons_launch_recency_v2", basis: "historical_same_pool_quote_before_transaction_costs",
    cursor, publishedAt, evidenceThroughAt: candidate.window.throughAt, startAt, inputWei: paperQuoteInputWei,
    quoteUnit: "ETH", horizonMinutes: primaryPaperHorizon,
    signal: { id: candidate.id, poolId: candidate.poolId, symbol: candidate.identity?.symbol ?? null }, control: null, pairedDeltaPercentagePoints: null,
  };
  const selection = selectLaunchRecencyControl(catalog, candidate, publishedAt);
  const control = selection.launch;
  if (control) comparison.control = { id: control.id, poolId: control.pool.id,
    symbol: control.identity?.symbol ?? null, launchedAt: control.launchedAt, receivedAt: control.receivedAt };
  if (!control) return { ...comparison, status: "unmatched", reason: selection.reason };
  if (signalLaunch?.id !== candidate.id || signalLaunch?.pool?.id !== candidate.poolId ||
      signalLaunch.receivedAt > publishedAt) return { ...comparison, status: "unmeasured", reason: "signal_pool_unverified" };
  if (sample?.cursor !== cursor || sample.poolId !== candidate.poolId || sample.publishedAt !== publishedAt ||
      sample.inWei !== paperQuoteInputWei || sample.correctedAt !== null) {
    return { ...comparison, status: "unmeasured", reason: "exact_sample_unavailable" };
  }

  const entry = sample.observations.find(item => item.minutes === 0);
  const exit = sample.observations.find(item => item.minutes === primaryPaperHorizon);
  const forwardState = quote => ({ state: quote?.state ?? "unavailable", reason: quote?.reason ?? null });
  comparison.forwardSample = { entry: forwardState(entry), exit: forwardState(exit) };
  if (!suitableAnchor(entry, startAt) || !suitableAnchor(exit, startAt + primaryPaperHorizon * 60_000) ||
      entry.block >= exit.block) return { ...comparison, status: "unmeasured", reason: "retained_anchors_unavailable" };

  const receipt = launch => ({ method: "eth_getTransactionReceipt", params: [launch.transaction] });
  const [chain, head, rawEntry, rawExit, signalReceipt, controlReceipt] = await rpc([
    { method: "eth_chainId", params: [] }, blockRequest("finalized"), blockRequest(entry.block), blockRequest(exit.block),
    receipt(signalLaunch), receipt(control),
  ]);
  if (Number(chain) !== robinhoodChainId) return { ...comparison, status: "unmeasured", reason: "unexpected_rpc_network" };
  if (parseBlock(head).number < exit.block) return { ...comparison, status: "unmeasured", reason: "exit_not_finalized" };
  if (!witness(entry, rawEntry) || !witness(exit, rawExit)) {
    return { ...comparison, status: "unmeasured", reason: "retained_anchor_changed" };
  }

  const signal = await replayPool({ ...signalLaunch, identity: candidate.identity }, signalReceipt, entry, exit, rpc);
  const baseline = await replayPool(control, controlReceipt, entry, exit, rpc);
  const pairMeasured = signal.returnPercentBeforeTransactionCosts !== null &&
    baseline.returnPercentBeforeTransactionCosts !== null;
  const anchor = ({ dueAt, block, blockAt, blockHash, sourceUrl }) => ({ dueAt, block, blockAt, blockHash, sourceUrl });
  return { ...comparison, status: pairMeasured ? "measured" : "unmeasured",
    entryAnchor: anchor(entry), exitAnchor: anchor(exit), signal, control: baseline,
    pairedDeltaPercentagePoints: pairMeasured
      ? signal.returnPercentBeforeTransactionCosts - baseline.returnPercentBeforeTransactionCosts : null };
}
