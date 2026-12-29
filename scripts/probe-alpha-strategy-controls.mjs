import { DatabaseSync } from "node:sqlite";
import { tendiesFallbackRpcUrl } from "../src/market/tendies.js";
import { paperQuoteDelayMs, paperQuoteGraceMs, paperQuoteInputWei, ponsNativePoolKey, readPonsPoolQuote } from "../src/onchain/alpha-paper-quotes.js";
import { alphaRpc, blockRequest, parseBlock, robinhoodChainId } from "../src/onchain/robinhood-launches.js";

const file = process.argv[2];
const selectedCursor = process.argv[3] === undefined ? null : Number(process.argv[3]);
if (!file || (selectedCursor !== null && (!Number.isSafeInteger(selectedCursor) || selectedCursor < 1))) {
  console.error("Usage: node scripts/probe-alpha-strategy-controls.mjs PATH_TO_RETAINED_ALPHA_SQLITE [PUBLICATION_CURSOR_TO_QUOTE]");
  process.exit(2);
}

const reasons = new Set([null, "fewer_than_two_buys", "no_positive_flow"]);
const db = new DatabaseSync(file, { readOnly: true });

async function quoteControls(decision) {
  if (decision?.state !== "covered") return { state: "unavailable", reason: "decision_unavailable" };
  const row = db.prepare("SELECT payload FROM alpha_paper_quotes WHERE cursor = ? AND corrected_at IS NULL")
    .get(decision.cursor);
  const sample = row ? JSON.parse(row.payload) : null;
  if (sample?.poolId !== decision.signal) return { state: "unavailable", reason: "exact_sample_unavailable" };
  const [entry, exit] = [0, 60].map(minutes => sample.observations.find(leg => leg.minutes === minutes));
  const target = decision.publishedAt + paperQuoteDelayMs;
  const acceptable = (leg, dueAt) => leg?.blockHash && Number.isSafeInteger(leg.block) && leg.state !== "orphaned" &&
    leg.dueAt === dueAt && leg.blockAt >= dueAt && leg.blockAt < dueAt + paperQuoteGraceMs;
  if (!acceptable(entry, target) || !acceptable(exit, target + 3_600_000) || entry.block >= exit.block) {
    return { state: "unavailable", reason: "retained_anchors_unavailable" };
  }

  const rpc = calls => alphaRpc(calls, fetch, tendiesFallbackRpcUrl);
  const [chain, finalized, entryBlock, exitBlock] = await rpc([
    { method: "eth_chainId", params: [] }, blockRequest("finalized"), blockRequest(entry.block), blockRequest(exit.block),
  ]);
  const matches = (raw, leg) => {
    const block = parseBlock(raw);
    return block.hash === leg.blockHash && block.number === leg.block && block.at === leg.blockAt;
  };
  if (Number(chain) !== robinhoodChainId || parseBlock(finalized).number < exit.block ||
      !matches(entryBlock, entry) || !matches(exitBlock, exit)) {
    return { state: "unavailable", reason: "anchors_unverified" };
  }

  const selection = { signal: decision.signal, highestGrossEth: decision.selections.highestGrossEth,
    highestNetEth: decision.selections.highestNetEth };
  const pools = [];
  for (const poolId of new Set(Object.values(selection))) {
    const launchRow = db.prepare(`SELECT raw, payload FROM alpha_launches
      WHERE json_extract(payload, '$.pool.id') = ? AND orphaned_cursor IS NULL ORDER BY cursor DESC LIMIT 1`).get(poolId);
    const launch = launchRow ? JSON.parse(launchRow.payload) : null;
    const policies = Object.keys(selection).filter(policy => selection[policy] === poolId);
    const key = launch?.receivedAt <= decision.publishedAt ? ponsNativePoolKey(launch, JSON.parse(launchRow.raw).relatedLogs) : null;
    if (!key) {
      pools.push({ poolId, policies, state: "pool_unverified", returnPercentBeforeTransactionCosts: null });
      continue;
    }
    const buy = await readPonsPoolQuote(key, poolId, true, paperQuoteInputWei, entry.blockHash, rpc);
    const sell = buy.amountOut ? await readPonsPoolQuote(key, poolId, false, buy.amountOut, exit.blockHash, rpc) : null;
    const returnPercentBeforeTransactionCosts = sell?.amountOut
      ? Number(BigInt(sell.amountOut) - BigInt(paperQuoteInputWei)) / Number(paperQuoteInputWei) * 100 : null;
    pools.push({ poolId, policies, id: launch.id, launchUrl: launch.sourceUrl, buy, sell, returnPercentBeforeTransactionCosts });
  }
  return { state: "replayed", basis: "historical_same_pool_quote_before_transaction_costs",
    cursor: decision.cursor, inputWei: paperQuoteInputWei, entry, exit, pools };
}
try {
  const journal = db.prepare(`SELECT cursor, received_at, payload FROM alpha_events WHERE kind = 'signal.published'
    ORDER BY cursor DESC LIMIT 25`).all().reverse();
  const corrections = new Set(db.prepare(`SELECT json_extract(payload, '$.originalCursor') AS original
    FROM alpha_events WHERE kind = 'signal.publication_corrected' AND cursor > ?`)
    .all(journal[0]?.cursor ?? 0).map(row => row.original));
  const windowAt = db.prepare("SELECT payload FROM alpha_activity_windows WHERE observed_at = ?");

  function rank(rows, value) {
    return rows.slice().sort((left, right) => {
      const a = value(left);
      const b = value(right);
      if (a !== b) return a > b ? -1 : 1;
      return left.poolId.localeCompare(right.poolId);
    })[0].poolId;
  }

  const decisions = journal.map(({ cursor, received_at: publishedAt, payload }) => {
    const { candidate } = JSON.parse(payload);
    const observedAt = candidate.window.observedAt;
    const base = { cursor, publishedAt, observedAt, signal: candidate.poolId, token: candidate.id,
      throughBlock: candidate.window.throughBlock };
    if (corrections.has(cursor)) return { ...base, state: "corrected" };
    const frozen = observedAt <= publishedAt ? windowAt.get(observedAt) : null;
    if (!frozen) return { ...base, state: "window_unavailable" };
    const window = JSON.parse(frozen.payload);
    if (!window.complete || window.status !== "observed" || window.quoteUnit !== "ETH" ||
        window.throughBlock !== candidate.window.throughBlock || window.fromBlock !== candidate.window.fromBlock) {
      return { ...base, state: "window_unverified" };
    }
    const eligible = window.rows.filter(row => row.launchedAt <= window.throughAt && reasons.has(row.unrankedReason));
    if (!eligible.some(row => row.poolId === candidate.poolId)) return { ...base, state: "signal_absent_from_window" };
    return { ...base, state: "covered", eligible: eligible.length, selections: {
      newestInWindow: rank(eligible, row => row.launchedAt),
      highestGrossEth: rank(eligible, row => BigInt(row.buyWei) + BigInt(row.sellWei)),
      highestNetEth: rank(eligible, row => BigInt(row.netWei)),
    } };
  });
  const covered = decisions.filter(row => row.state === "covered");
  const policyNames = ["newestInWindow", "highestGrossEth", "highestNetEth"];
  let replay = null;
  if (selectedCursor !== null) {
    try {
      replay = await quoteControls(decisions.find(row => row.cursor === selectedCursor));
    } catch (error) {
      replay = { state: "unavailable", reason: error.message };
    }
  }
  console.log(JSON.stringify({ basis: "retained_published_signal_windows", quoteUnit: "ETH",
    publications: decisions.length, covered: covered.length,
    uniqueSignalPools: new Set(covered.map(row => row.signal)).size,
    policies: Object.fromEntries(policyNames.map(policy => [policy, {
      samePool: covered.filter(row => row.selections[policy] === row.signal).length,
      differentPool: covered.filter(row => row.selections[policy] !== row.signal).length,
    }])), decisions, replay }, null, 2));
} finally {
  db.close();
}
