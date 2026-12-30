import bs58 from "bs58";
import { z } from "zod";
import { readFeed } from "../market/wire.js";
import { solanaMainnetId } from "./network-ids.js";

const limit = 12;
const sourceUrl = "https://pumpdata.fun/wallets/top?followable=1&limit=" + limit;
const interval = 30 * 60_000;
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
    now - snapshot.retrievedAt >= 2 * interval ? "refresh_overdue" : null);
  return {
    chain: solanaMainnetId, quoteUnit: "SOL", window: "lifetime", basis: "net_sol_spent_and_received_on_covered_swaps",
    source: "PumpData", sourceUrl, state: !snapshot ? "unavailable" : reason ? "stale" : "observed", reason,
    retrievedAt: snapshot?.retrievedAt ?? null, total: snapshot?.total ?? null, rows: snapshot?.rows ?? [],
  };
}

export async function pollWalletLeaders(previous, now = Date.now()) {
  const failed = (reason, retryAfter) => {
    const until = retryAfter && (/^\d+$/.test(retryAfter) ? now + Number(retryAfter) * 1_000 : Date.parse(retryAfter));
    const hold = reason === "rate_limited" ? 4 * interval : interval;
    return { ...previous, reason, retryAt: Math.max(now + hold, Number.isSafeInteger(until) ? until : 0) };
  };
  try {
    const response = await fetch(sourceUrl, { headers: { Accept: "application/json" }, redirect: "error",
      signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return failed(response.status === 429 ? "rate_limited" : "source_unavailable", response.headers.get("Retry-After"));
    const parsed = providerBoard.safeParse(JSON.parse(await readFeed(response, "utf-8", 48 * 1024)));
    if (!parsed.success) return failed("invalid_snapshot");
    const { wallets, total } = parsed.data;
    return {
      reason: null, retryAt: (Math.floor(now / interval) + 1) * interval,
      snapshot: { retrievedAt: Date.now(), total, rows: wallets.map(wallet => ({
        rank: wallet.rank, address: wallet.address, netFlowSol: wallet.pnl_sol, coins: wallet.coins,
        recentMedianHoldSeconds: wallet.recent?.median_hold_s ?? null,
        sourceUrl: "https://pumpdata.fun/wallet/" + wallet.address,
      })) },
    };
  } catch {
    return failed("source_unavailable");
  }
}
