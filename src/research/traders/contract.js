import { z } from "zod";

export const day = 86_400_000;
export const networks = { robinhood: "Robinhood Chain", solana: "Solana", eth: "Ethereum", hyperliquid: "Hyperliquid" };
export const providers = {
  dextrading: { name: "DexTrading", url: "https://dextrading.com/mcp" },
  hyperliquid: { name: "Hyperliquid", url: "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint" },
  solanatracker: { name: "Solana Tracker", url: "https://docs.solanatracker.io/guides/pnl-v2/wallet-analysis" },
  cabalspy: { name: "CabalSpy", url: "https://docs.cabalspy.xyz/" },
};

export const lanes = {
  "dex-robinhood": ["dextrading", "robinhood", 240, 12],
  "dex-solana": ["dextrading", "solana", 240, 22],
  "dex-eth": ["dextrading", "eth", 240, 32],
  "hyperliquid": ["hyperliquid", "hyperliquid", 120, 92],
  "solana-tracker": ["solanatracker", "solana", 360, 52],
  "cabalspy": ["cabalspy", "robinhood", 360, 2],
};

const network = z.enum(["robinhood", "solana", "eth", "hyperliquid"]);
const source = z.enum(["dextrading", "hyperliquid", "solanatracker", "cabalspy"]);
const lane = z.enum(Object.keys(lanes));
const time = z.int().nonnegative();
const amount = z.number().nullable();
const count = z.int().nonnegative().nullable();
const timeframe = z.enum(["24h", "7d", "30d", "lifetime"]);
const basis = z.enum(["realized", "account_pnl", "leaderboard_pnl", "fill_closed_pnl"]);
export const traderId = z.string().regex(/^(?:(?:robinhood|eth|hyperliquid):0x[0-9a-f]{40}|solana:[1-9A-HJ-NP-Za-km-z]{32,44})$/);

export function walletId(network, address) {
  if (typeof address !== "string") return null;
  const id = network + ":" + (network === "solana" ? address : address.toLowerCase());
  return traderId.safeParse(id).success ? id : null;
}

const observation = z.strictObject({
  source, sourceUrl: z.url(), observedAt: time.nullable(), retrievedAt: time,
  coverage: z.string(), freshness: z.enum(["observed", "delayed", "stale"]),
});

export const trader = observation.extend({
  id: traderId, network, address: z.string(), labels: z.array(z.string()).max(8), typicalHoldMinutes: amount,
});

export const performance = observation.extend({
  traderId, market: z.string().nullable(), timeframe, basis, unit: z.enum(["USD", "USDC"]),
  pnl: z.number(), roiPct: amount, winRatePct: amount, tradeCount: count,
});

export const position = observation.extend({
  traderId, assetId: z.string(), symbol: z.string(), status: z.enum(["open", "closed"]),
  side: z.enum(["spot", "long", "short"]), quantity: amount, exposure: amount,
  unit: z.enum(["USD", "USDC"]).nullable(), entryPrice: amount, holdMinutes: amount,
});

export const activity = observation.extend({
  id: z.string(), traderId, assetId: z.string(), symbol: z.string(),
  action: z.enum(["buy", "sell", "open", "increase", "reduce", "close", "flip"]),
  side: z.enum(["buy", "sell"]), quantity: amount, value: amount,
  unit: z.enum(["USD", "USDC"]), transaction: z.string().nullable(),
  receipt: z.strictObject({ block: time, blockHash: z.string(), logIndex: time }).nullable(),
});

const flow = observation.extend({
  assetId: z.string(), symbol: z.string(), timeframe: z.enum(["24h", "7d"]).nullable(),
  basis: z.enum(["provider_rollup", "covered_activity", "wallet_comparison"]),
  walletIds: z.array(traderId).max(12), walletCount: count, buyWalletCount: count, sellWalletCount: count,
  bought: amount, sold: amount, unit: z.enum(["USD", "USDC"]).nullable(),
});

const laneStatus = z.strictObject({
  lane, source, network, status: z.enum(["current", "stale", "pending", "disabled", "unavailable", "quota_exhausted"]),
  checkedAt: time.nullable(), retrievedAt: time.nullable(), reason: z.string().nullable(),
});

const limit = z.int().min(1).max(30).optional();
const filters = { network: network.optional(), source: source.optional(), market: z.string().min(1).max(110).optional(), limit };
const rankingRow = z.strictObject({
  trader, performance, positiveSnapshots: z.int().nonnegative(), sampledDays: z.int().nonnegative(),
});

export const topInput = z.strictObject({ ...filters, timeframe: timeframe.optional(), basis: basis.optional() });
export const profileInput = z.strictObject({ id: traderId, source: source.optional() });
export const walletInput = profileInput.extend({ limit });
export const traderTapeInput = z.strictObject({ network: network.optional(), side: activity.shape.side.optional(), limit });
export const flowsInput = z.strictObject({ ...filters, timeframe: flow.shape.timeframe.unwrap().optional() });
const base = { schemaVersion: z.literal(1), revision: z.string().nullable(), coverage: z.array(laneStatus) };
export const topOutput = z.strictObject({ ...base, cohorts: z.array(z.strictObject({
  lane, basis, unit: performance.shape.unit, timeframe, market: performance.shape.market, rows: z.array(rankingRow),
})) });
export const profileOutput = z.strictObject({ ...base, id: traderId, traders: z.array(trader), history: z.array(performance) });
export const positionsOutput = z.strictObject({ ...base, id: traderId, positions: z.array(position) });
export const activityOutput = z.strictObject({ ...base, id: traderId, activity: z.array(activity) });
export const traderTapeOutput = z.strictObject({ ...base, activity: z.array(activity) });
export const flowsOutput = z.strictObject({ ...base, flows: z.array(flow) });

export const traderQueries = {
  top: { name: "get_top_traders", input: topInput, output: topOutput, description: "Rank covered wallets within comparable source, network, timeframe, market, methodology and currency cohorts. Positive snapshots count daily observations of rolling PnL." },
  profile: { name: "get_trader_profile", input: profileInput, output: profileOutput, description: "Read attributable wallet labels and retained performance snapshots by chain-qualified wallet ID." },
  positions: { name: "get_trader_positions", input: walletInput, output: positionsOutput, description: "Read provider-reported holdings and perpetual exposure for a covered wallet." },
  activity: { name: "get_trader_activity", input: walletInput, output: activityOutput, description: "Read covered wallet transactions and fills with source and available receipt evidence." },
  flows: { name: "get_smart_money_flows", input: flowsInput, output: flowsOutput, description: "Read separate provider rollups and scoped activity overlap. Wallet IDs identify addresses. Each cohort has separate coverage and units." },
};

export const batchSchema = z.strictObject({
  traders: z.array(trader).max(22), performance: z.array(performance).max(80),
  positions: z.array(position).max(30), activity: z.array(activity).max(60), flows: z.array(flow).max(15),
});
