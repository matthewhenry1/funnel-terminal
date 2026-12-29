import { explorer } from "./robinhood-launches.js";
import { erc20Transfer, nativeEth } from "./robinhood-activity.js";

const rowLimit = 10;
const evidenceLimit = 6;
const zeroAddress = nativeEth;
const addressPattern = /^0x[0-9a-f]{40}$/;

export function emptyAlphaWallets({ id, poolId } = {}, reason = "pending_collection") {
  return { id: id ?? null, poolId: poolId ?? null, state: "unavailable", reason,
    method: "exact_token_transfer_pool_flow_v1", quoteUnit: "ETH", coverage: null,
    totals: { observedSwaps: 0, attributedSwaps: 0, unattributedSwaps: 0, excludedSwaps: 0, addresses: 0 }, rows: [] };
}

function indexedAddress(topic) {
  return /^0x0{24}[0-9a-f]{40}$/.test(topic) ? "0x" + topic.slice(-40) : null;
}

function exactTokenParty(evidence, token, poolId) {
  const { action, raw } = evidence;
  const { log, receiptEvidence, transactionFrom, transactionTo } = raw;
  const poolCaller = indexedAddress(log.topics[2]);
  if (log.topics[1] !== poolId || !poolCaller || !addressPattern.test(transactionFrom ?? "") ||
      !addressPattern.test(transactionTo ?? "") || !Array.isArray(receiptEvidence)) return null;

  const net = new Map();
  const seen = new Set();
  for (const transfer of receiptEvidence) {
    if (transfer.address !== token || transfer.topics?.[0] !== erc20Transfer) continue;
    const from = indexedAddress(transfer.topics[1]);
    const to = indexedAddress(transfer.topics[2]);
    if (transfer.topics.length !== 3 || !from || !to || from === zeroAddress || to === zeroAddress ||
        transfer.transactionHash !== log.transactionHash || transfer.blockHash !== log.blockHash ||
        transfer.blockNumber !== log.blockNumber || transfer.removed !== false ||
        !/^0x[0-9a-f]+$/.test(transfer.logIndex) || !/^0x[0-9a-f]{64}$/.test(transfer.data)) return null;
    if (seen.has(transfer.logIndex)) return null;
    seen.add(transfer.logIndex);
    const amount = BigInt(transfer.data);
    net.set(from, (net.get(from) ?? 0n) - amount);
    net.set(to, (net.get(to) ?? 0n) + amount);
  }

  const tokenDelta = BigInt(action.tokenDeltaRaw);
  const parties = [...net].filter(([address, delta]) => address !== log.address && delta !== 0n);
  if (parties.length !== 1 || net.get(log.address) !== -tokenDelta) return null;
  const [[address, delta]] = parties;
  if (delta !== tokenDelta || (address !== transactionFrom && (address === poolCaller || address === transactionTo))) return null;
  return { address, swap: { ...action, poolId, transactionFrom, transactionTo, poolCaller } };
}

export function summarizeWalletActivity(query, coverage, evidence, coveredPools, staleReason = null) {
  const base = emptyAlphaWallets(query, staleReason);
  const totals = { ...base.totals };
  const wallets = new Map();
  for (const row of evidence) {
    const { log, block } = row.raw;
    const poolId = log.topics?.[1];
    const target = coveredPools.get(poolId);
    if (!target || block.number < coverage.fromBlock || block.number > coverage.throughBlock) continue;
    totals.observedSwaps++;
    if (row.exclusion || !row.action) {
      totals.excludedSwaps++;
      continue;
    }
    const party = exactTokenParty(row, target.contract, poolId);
    if (!party) {
      totals.unattributedSwaps++;
      continue;
    }
    totals.attributedSwaps++;
    const { address, swap } = party;
    const wallet = wallets.get(address) ?? { address, buys: 0, sells: 0, buyWei: 0n, sellWei: 0n, pools: new Map(), swaps: [] };
    if (swap.direction === "buy") {
      wallet.buys++;
      wallet.buyWei += BigInt(swap.quoteWei);
    } else {
      wallet.sells++;
      wallet.sellWei += BigInt(swap.quoteWei);
    }
    wallet.pools.set(poolId, { id: swap.tokenId, poolId });
    wallet.swaps.push(swap);
    wallets.set(address, wallet);
  }
  totals.addresses = wallets.size;
  const rows = [...wallets.values()].map(wallet => ({ ...wallet, grossWei: wallet.buyWei + wallet.sellWei }))
    .sort((left, right) => left.grossWei === right.grossWei ? left.address.localeCompare(right.address) : left.grossWei > right.grossWei ? -1 : 1)
    .slice(0, rowLimit)
    .map(wallet => ({
      address: wallet.address, sourceUrl: explorer + "/address/" + wallet.address, buys: wallet.buys, sells: wallet.sells,
      poolBuyWei: wallet.buyWei.toString(), poolSellWei: wallet.sellWei.toString(),
      poolGrossWei: wallet.grossWei.toString(), poolNetWei: (wallet.buyWei - wallet.sellWei).toString(),
      pools: [...wallet.pools.values()].sort((left, right) => left.poolId.localeCompare(right.poolId)),
      swaps: wallet.swaps.sort((left, right) => right.block - left.block || right.at - left.at ||
        left.evidenceId.localeCompare(right.evidenceId)).slice(0, evidenceLimit),
    }));
  return { ...base, state: staleReason ? "stale" : "observed", coverage, totals, rows };
}
