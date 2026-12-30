import bs58 from "bs58";
import { z } from "zod";
import { readFeed } from "../market/wire.js";
import { solanaMainnetId } from "./network-ids.js";

const limit = 12;
const sourceUrl = "https://pumpdata.fun/wallets/top?followable=1&limit=" + limit;
const dispatchInterval = 30 * 60_000;
const pollInterval = 2 * dispatchInterval;
const maxBackoff = 24 * pollInterval;

export function nextWalletLeadersPoll(now) {
  return Math.floor(now / dispatchInterval) * dispatchInterval + pollInterval;
}

function retryAfterAt(value, now) {
  if (!value) return 0;
  const at = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isFinite(at) && at > now ? Math.min(at, 8.64e15) : 0;
}
const epoch = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/).refine(value => bs58.decode(value).length === 32);

const providerBoard = z.object({
  sort: z.literal("own"),
  followable_only: z.literal(true),
  total: count,
  wallets: z.array(z.object({
    rank: count.positive(),
    address,
    pnl_sol: z.number(),
    coins: count,
    recent: z.object({ median_hold_s: z.number().nonnegative().nullish() }).nullish(),
  })).max(limit),
}).refine(board => board.total >= board.wallets.length &&
  new Set(board.wallets.map(wallet => wallet.address)).size === board.wallets.length &&
  board.wallets.every((wallet, index) => wallet.rank === index + 1));

export const walletLeadersOutput = z.strictObject({
  chain: z.literal(solanaMainnetId),
  quoteUnit: z.literal("SOL"),
  window: z.literal("lifetime"),
  basis: z.literal("net_sol_spent_and_received_on_covered_swaps"),
  source: z.literal("PumpData"),
  sourceUrl: z.url(),
  state: z.enum(["observed", "stale", "unavailable"]),
  reason: z.string().nullable(),
  retrievedAt: epoch.nullable(),
  total: count.nullable(),
  rows: z.array(z.strictObject({
    rank: count.positive(),
    address,
    netFlowSol: z.number(),
    coins: count,
    recentMedianHoldSeconds: z.number().nonnegative().nullable(),
    sourceUrl: z.url(),
  })).max(limit),
});

export function walletLeadersReading(record, now = Date.now()) {
  const snapshot = record?.snapshot;
  const reason = record?.reason ?? (!snapshot ? "pending_collection" :
    now - snapshot.retrievedAt >= 2 * pollInterval ? "refresh_overdue" : null);
  return {
    chain: solanaMainnetId, quoteUnit: "SOL", window: "lifetime", basis: "net_sol_spent_and_received_on_covered_swaps",
    source: "PumpData", sourceUrl, state: !snapshot ? "unavailable" : reason ? "stale" : "observed", reason,
    retrievedAt: snapshot?.retrievedAt ?? null, total: snapshot?.total ?? null, rows: snapshot?.rows ?? [],
  };
}

export async function pollWalletLeaders(previous, now = Date.now()) {
  const failed = (reason, httpStatus = null, retryAfter = null) => {
    const failures = Math.min((previous?.failures ?? 0) + 1, 6);
    const minimum = reason === "source_denied" ? maxBackoff :
      reason === "rate_limited" ? 2 * pollInterval : pollInterval;
    const delay = Math.min(minimum * 2 ** (failures - 1), maxBackoff);
    return { ...previous, reason, httpStatus, failures, retryAt: Math.max(now + delay, retryAfterAt(retryAfter, now)) };
  };
  try {
    // The Worker's compatibility date predates support for redirect: "error".
    // Inspect 3xx responses without following them or issuing a second request.
    const response = await fetch(sourceUrl, { headers: { Accept: "application/json" }, redirect: "manual",
      signal: AbortSignal.timeout(5_000) });
    if (!response.ok) {
      const { status } = response;
      const reason = status === 429 ? "rate_limited" :
        [401, 402, 403].includes(status) ? "source_denied" :
        status >= 300 && status < 400 ? "unexpected_redirect" : "source_unavailable";
      await response.body?.cancel().catch(() => {});
      return failed(reason, status, response.headers.get("Retry-After"));
    }
    const parsed = providerBoard.safeParse(JSON.parse(await readFeed(response, "utf-8", 48 * 1024)));
    if (!parsed.success) return failed("invalid_snapshot", response.status);
    const { wallets, total } = parsed.data;
    return {
      reason: null, failures: 0, retryAt: nextWalletLeadersPoll(now),
      snapshot: { retrievedAt: Date.now(), total, rows: wallets.map(wallet => ({
        rank: wallet.rank, address: wallet.address, netFlowSol: wallet.pnl_sol, coins: wallet.coins,
        recentMedianHoldSeconds: wallet.recent?.median_hold_s ?? null,
        sourceUrl: "https://pumpdata.fun/wallet/" + wallet.address,
      })) },
    };
  } catch (error) {
    if (error instanceof SyntaxError) return failed("invalid_snapshot");
    if (error?.name === "TimeoutError" || error?.name === "AbortError") return failed("source_timeout");
    return failed("source_unavailable");
  }
}
