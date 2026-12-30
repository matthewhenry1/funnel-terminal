import { activity as traderActivity } from "../research/traders/contract.js";
import { z } from "zod";
import { maxAlphaCandidateLimit } from "../onchain/alpha-candidates.js";

const epoch = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const numberOrNull = z.number().nullable();
const state = z.enum(["available", "partial", "unavailable"]);
export const instrumentId = z.string().trim().min(1).max(16).regex(/^[A-Za-z0-9]+$/).transform(id => id.toUpperCase());
export const instrumentIds = z.array(instrumentId).min(1).max(20);
export const historyRange = z.enum(["1D", "1W", "1M", "ALL"]);
export const group = z.enum(["macro", "equity", "crypto"]);
export const limit = z.number().int().min(1).max(30);
export const time = epoch;

export const instrumentSchema = z.strictObject({
  id: z.string(), name: z.string(), group, unit: z.string(),
  chain: z.string().optional(), contract: z.string().optional(), tracksBenchmark: z.string().optional(), connected: z.boolean(),
});

export const point = z.strictObject({ at: epoch, value: z.number() });
const observation = z.strictObject({
  source: z.string(), observedAt: epoch.nullable(), retrievedAt: epoch.nullable(),
  freshness: z.enum(["live", "delayed", "daily", "snapshot"]), isStale: z.boolean(),
});
const reference = z.strictObject({
  chainId: count, blockNumber: count.optional(), contract: z.string().optional(), roundId: z.string().optional(),
  usdConversion: z.strictObject({
    source: z.string(), contract: z.string(), roundId: z.string(), observedAt: epoch, value: z.number(),
  }).optional(),
});
const market = z.strictObject({
  pool: z.string(), pair: z.string(), liquidity: numberOrNull, volume24h: numberOrNull,
});
const comparisonWindow = z.strictObject({ from: epoch, to: epoch });
const marketCap = z.strictObject({
  valueUsd: z.number().positive(), basis: z.enum(["shares", "circulating_supply", "reported"]),
  observedAt: epoch, source: z.string(), sourceUrl: z.url(),
  units: z.number().positive().optional(), unitsObservedAt: epoch.optional(),
  priceSource: z.string().optional(),
  license: z.strictObject({ name: z.string(), url: z.url() }).optional(),
});
export const quote = z.strictObject({
  id: z.string(), state: z.enum(["available", "unavailable", "no-market"]),
  source: z.string().nullable(), sourceUrl: z.string().nullable(), unit: z.string(),
  value: numberOrNull, change: numberOrNull, changeUnit: z.string().nullable(), comparison: z.string().nullable(),
  comparisonWindow: comparisonWindow.nullable().optional(),
  referenceChange: z.strictObject({
    value: z.number(), comparison: z.string(), window: comparisonWindow.nullable(),
  }).optional(),
  intradayChange: z.strictObject({
    value: z.number(), comparison: z.string(), window: comparisonWindow,
  }).optional(),
  sessionDate: z.iso.date().optional(),
  points: z.array(point), observation: observation.nullable(),
  reference: reference.nullable(), market: market.nullable(), marketCap: marketCap.optional(), reason: z.string().optional(),
});
const publisher = z.strictObject({
  id: z.string(), name: z.string(), state: z.enum(["available", "unavailable"]), retainedAt: epoch.optional(), hasMore: z.boolean().optional(),
  delivery: z.array(z.strictObject({
    checkedAt: epoch, httpStatus: z.number().int().nullable(), eligible: z.number().int().nonnegative().nullable(),
    accepted: z.number().int().nonnegative().nullable(),
  })).optional(),
});
const newsItem = z.strictObject({
  id: z.string(), source: z.string(), sourceUrl: z.string(), publishedAt: epoch.nullable(), observedAt: epoch.nullable(),
  publishedOn: z.iso.date().optional(), effectiveOn: z.iso.date().optional(),
  retrievedAt: epoch.optional(), updatedAt: epoch.optional(), feedUrl: z.url().optional(), referencePeriod: z.string().optional(),
  discoverySourceUrl: z.string().optional(),
  originalUrl: z.string().optional(),
  title: z.string(), summary: z.string().nullable(), category: z.string().nullable(), sourceCategory: z.string(),
  sourceCategories: z.array(z.string()).optional(), instruments: z.array(z.string()),
  author: z.string().optional(), attributionNote: z.string().optional(),
  license: z.strictObject({ name: z.string(), url: z.string() }).optional(),
});
export const wire = z.strictObject({
  source: z.string(), state, retrievedAt: epoch.nullable(), sources: z.array(publisher), items: z.array(newsItem),
});
export const releases = z.strictObject({
  state, retrievedAt: epoch,
  sources: z.array(z.strictObject({ id: z.enum(["bls", "bea", "fed"]), state })),
  upcoming: z.array(z.strictObject({
    id: z.string(), kind: z.enum(["cpi", "jobs", "pce", "gdp", "fomc", "fomc-minutes"]), title: z.string(),
    date: z.iso.date(), scheduledAt: epoch.nullable(), referencePeriod: z.string().nullable(),
    tentative: z.boolean(), source: z.string(), sourceUrl: z.url(),
  })),
  facts: z.array(z.strictObject({
    id: z.string(), name: z.string(), unit: z.string(), cadence: z.enum(["daily", "monthly", "quarterly"]),
    period: z.iso.date(), value: z.number(), upper: z.number().optional(), source: z.string(), sourceUrl: z.url(),
    retrievedAt: epoch, publishedAt: epoch.optional(), preliminary: z.boolean().optional(), retained: z.boolean().optional(),
    revision: z.strictObject({ previous: z.number(), observedAt: epoch }).optional(),
  })),
});
export const overview = z.strictObject({
  simulated: z.literal(false), asOf: epoch.nullable(), revision: z.string(),
  instruments: z.array(instrumentSchema), quotes: z.array(quote), wire, releases: releases.optional(),
});
const seriesMetadata = {
  seriesId: z.string().optional(), session: z.enum(["regular", "provider-daily"]).optional(),
  volumeUnit: z.enum(["shares", "UBTC", "UETH", "USOL", "HYPE"]).optional(),
};
export const history = z.strictObject({
  id: z.string(), range: historyRange, kind: z.enum(["daily", "oracle", "swap", "candles"]).nullable(), state,
  unit: z.string().nullable(), source: z.string().nullable(), sourceUrl: z.string().optional(),
  points: z.array(point), retainedAt: epoch.optional(), emptyReason: z.string().optional(),
  license: z.strictObject({ name: z.string(), url: z.string() }).optional(),
  ...seriesMetadata,
  coverage: z.strictObject({
    requestedFrom: epoch.nullable(), requestedTo: epoch,
    observedFrom: epoch.nullable(), observedTo: epoch.nullable(), samplingFrom: epoch.nullable().optional(),
    expectedBars: count.optional(), missingBars: count.optional(), missingStarts: z.array(epoch).optional(),
    lastAttemptAt: epoch.nullable().optional(), lastSuccessAt: epoch.nullable().optional(),
    nextUpdateAt: epoch.nullable().optional(), oldestAsOf: epoch.nullable().optional(), asOf: epoch.optional(),
  }),
});
export const candles = z.union([
  z.strictObject({
    id: z.string(), range: historyRange, state: z.literal("unavailable"), interval: z.string().nullable(),
    candles: z.tuple([]), reason: z.enum(["ohlc_feed_not_connected", "ohlc_feed_unavailable", "as_of_not_supported"]), historyTool: z.literal("get_history"),
  }),
  z.strictObject({
    id: z.string(), range: historyRange, state, interval: z.string(),
    source: z.string(), sourceUrl: z.string(), unit: z.enum(["USD", "USDC", "WETH"]), adjustedForSplits: z.boolean(),
    coverage: history.shape.coverage, retainedAt: epoch.optional(), emptyReason: z.string().optional(),
    ...seriesMetadata,
    candles: z.array(z.strictObject({ at: epoch, open: z.number(), high: z.number(), low: z.number(),
      close: z.number(), volume: z.number(), closeAt: epoch.optional(), receivedAt: epoch.optional(),
      complete: z.literal(true).optional(), backfill: z.boolean().optional() })),
  }),
]);
export const movers = z.strictObject({
  asOf: epoch.nullable(), excluded: z.array(z.strictObject({ id: z.string(), reason: z.string() })),
  groups: z.array(z.strictObject({
    comparison: z.string(), changeUnit: z.string(), from: epoch, to: epoch,
    gainers: z.array(quote), losers: z.array(quote),
  })),
});
const address = z.string().regex(/^0x[0-9a-f]{40}$/);
const hash = z.string().regex(/^0x[0-9a-f]{64}$/);
const alphaId = z.string().regex(/^4663:0x[0-9a-f]{40}$/);
const alphaIdentity = z.strictObject({ name: z.string().nullable(), symbol: z.string().nullable(),
  observedAt: epoch, sourceUrl: z.url(), imageUrl: z.url().optional() });
const poolMarketSnapshot = z.strictObject({
  state: z.enum(["available", "stale"]), source: z.enum(["DEX Screener", "CoinMarketCap"]), sourceUrl: z.url(),
  retrievedAt: epoch, observedAt: epoch.optional(), priceUsd: z.number().positive().nullable(), change24hPercent: z.number().nullable(),
  volume24hUsd: z.number().nonnegative().nullable(), liquidityUsd: z.number().nonnegative().nullable(),
  fdvUsd: z.number().positive().nullable(), marketCapUsd: z.number().positive().nullable().optional(), baseAssetMetrics: z.literal("provider_pair_reversed").optional(),
});
const launch = z.strictObject({
  id: z.string(), contract: address, protocol: z.enum(["pons-v3", "pons-v2"]), emitter: address,
  deployer: address, quoteAddress: address, curve: address.nullable(),
  pool: z.strictObject({ manager: address, id: hash, hook: address }).nullable(),
  launchedAt: epoch, receivedAt: epoch, backfill: z.boolean(), block: count, blockHash: hash, transaction: hash,
  transactionIndex: count, logIndex: count, evidenceId: z.string(), sourceUrl: z.url(),
  finality: z.literal("finalized"), identity: alphaIdentity.nullable().optional(), marketSnapshot: poolMarketSnapshot.optional(),
});
const alphaCoverage = z.strictObject({
  protocols: z.array(z.string()), fromBlock: count.nullable(), throughBlock: count.nullable(),
  fromAt: epoch.nullable(), throughAt: epoch.nullable(), lastSuccessAt: epoch.nullable(), finalized: z.literal(true),
});
const alphaLimit = z.number().int().min(1).max(100).optional();
export const launchInput = z.strictObject({
  limit: alphaLimit, since: epoch.optional(), until: epoch.optional(), page: z.string().max(256).optional(),
  includeMarketSnapshots: z.boolean().optional(),
}).refine(({ since, until }) => since === undefined || until === undefined || since <= until, "since must be at or before until");
export const launches = z.strictObject({
  chain: z.literal("Robinhood Chain"), state, launches: z.array(launch), reason: z.string(),
  revision: count.optional(), nextPage: z.string().nullable().optional(),
  coverage: alphaCoverage.optional(),
  marketCoverage: z.strictObject({ state: z.enum(["available", "stale", "unavailable"]),
    reason: z.string().nullable(), retrievedAt: epoch.nullable(), retryAt: epoch.optional() }).optional(),
});
export const alphaEventsInput = z.strictObject({ after: count.optional(), limit: alphaLimit, includeSignals: z.boolean().optional(), includeTraders: z.boolean().optional() });
const alphaFlowStatus = z.enum(["observed", "unavailable", "stale"]);
const alphaFlowValues = {
  rank: count.nullable(), unrankedReason: z.string().nullable(), buys: count, sells: count, excluded: count,
  buyWei: z.string().regex(/^\d+$/), sellWei: z.string().regex(/^\d+$/), netWei: z.string().regex(/^-?\d+$/),
};
const alphaSwap = z.strictObject({
  tokenId: alphaId, evidenceId: z.string(), direction: z.enum(["buy", "sell"]), at: epoch, block: count,
  transaction: hash, quoteWei: z.string().regex(/^\d+$/), tokenDeltaRaw: z.string().regex(/^-?\d+$/), sourceUrl: z.url(),
});
const alphaRpcSource = z.enum(["Robinhood Chain RPC", "Pinax Robinhood Chain RPC",
  "Robinhood Chain RPC + Pinax Robinhood Chain RPC", "Pinax Robinhood Chain RPC + Robinhood Chain RPC"]);
export const alphaActivity = z.strictObject({
  chain: z.literal("Robinhood Chain"),
  basis: z.literal("pons_v3_native_eth_pool_flow_v1"),
  status: alphaFlowStatus,
  reason: z.string().nullable(),
  fromAt: epoch.nullable(), throughAt: epoch.nullable(), observedAt: epoch.nullable(),
  fromBlock: count.nullable(), throughBlock: count.nullable(), quoteUnit: z.literal("ETH"), complete: z.boolean(),
  rpcSource: alphaRpcSource.nullable(),
  rows: z.array(z.strictObject({
    token: alphaId, contract: address, launchedAt: epoch, poolId: hash, identity: alphaIdentity.nullable().optional(),
    ...alphaFlowValues, swaps: z.array(alphaSwap),
  })),
});
const candidateWindow = z.strictObject({ fromAt: epoch, throughAt: epoch, observedAt: epoch, fromBlock: count, throughBlock: count,
  rpcSource: alphaRpcSource, complete: z.boolean() });
const candidateLimit = z.number().int().min(1).max(maxAlphaCandidateLimit);
export const alphaCandidatesInput = z.strictObject({ limit: candidateLimit.optional() });
const alphaCandidate = z.strictObject({
  id: alphaId, contract: address, poolId: hash, identity: alphaIdentity, launchedAt: epoch,
  signal: z.enum(["accelerating_buy_flow", "new_buy_flow", "early_buy_flow", "net_buying"]), window: candidateWindow,
  comparison: z.strictObject({ window: candidateWindow, grossWei: z.string().regex(/^\d+$/) }).nullable(),
  grossWei: z.string().regex(/^\d+$/), buyWei: z.string().regex(/^\d+$/), sellWei: z.string().regex(/^\d+$/),
  netWei: z.string().regex(/^[1-9]\d*$/), buys: count, sells: count, excluded: count, swaps: z.array(alphaSwap),
});
export const alphaCandidatesOutput = z.strictObject({
  schemaVersion: z.literal(1), method: z.literal("pons_native_eth_buy_flow_v1"), chain: z.literal("Robinhood Chain"), quoteUnit: z.literal("ETH"),
  status: z.enum(["observed", "partial", "unavailable", "stale"]), reason: z.string().nullable(), limit: candidateLimit,
  criteria: z.strictObject({ windowMs: count, minCountedBuys: count, minNetWei: z.string().regex(/^[1-9]\d*$/),
    minGrossGrowthBps: count, maxComparisonGapMs: count }),
  lookbackMs: count, poolsReviewed: count, eligibleCount: count, currentWindow: candidateWindow.nullable(),
  candidates: z.array(alphaCandidate).max(maxAlphaCandidateLimit),
  recentPublications: z.array(alphaCandidate.pick({ id: true, poolId: true, identity: true, netWei: true, signal: true })
    .extend({ cursor: count, publishedAt: epoch })).max(3).optional(),
});
export const alphaWalletsInput = z.strictObject({ id: alphaId.optional(), poolId: hash.optional() })
  .refine(({ id, poolId }) => !poolId || !!id, "A pool requires its token ID");
const alphaWalletSwap = alphaSwap.extend({ poolId: hash, transactionFrom: address, transactionTo: address, poolCaller: address });
export const alphaWalletsOutput = z.strictObject({
  id: alphaId.nullable(), poolId: hash.nullable(), state: alphaFlowStatus, reason: z.string().nullable(),
  method: z.literal("exact_token_transfer_pool_flow_v1"), quoteUnit: z.literal("ETH"),
  coverage: candidateWindow.extend({ complete: z.literal(true) }).nullable(),
  totals: z.strictObject({ observedSwaps: count, attributedSwaps: count, unattributedSwaps: count, excludedSwaps: count, addresses: count }),
  rows: z.array(z.strictObject({
    address, sourceUrl: z.url(), buys: count, sells: count,
    poolBuyWei: z.string().regex(/^\d+$/), poolSellWei: z.string().regex(/^\d+$/),
    poolGrossWei: z.string().regex(/^\d+$/), poolNetWei: z.string().regex(/^-?\d+$/),
    pools: z.array(z.strictObject({ id: alphaId, poolId: hash })).max(8), swaps: z.array(alphaWalletSwap).max(6),
  })).max(10),
});
export const alphaTokenInput = z.strictObject({ id: alphaId });
export const alphaTape = z.strictObject({
  id: alphaId, poolId: hash.nullable(), state: z.enum(["observed", "stale", "unavailable"]), reason: z.string().nullable(),
  coverage: z.strictObject({ basis: z.literal("latest"), source: alphaRpcSource, fromBlock: count,
    throughBlock: count, throughBlockHash: hash, fromAt: epoch, throughAt: epoch, observedAt: epoch, reduced: z.boolean() }).nullable(),
  totals: z.strictObject({ buys: count, sells: count, excluded: count, signalExcluded: count, buyWei: z.string().regex(/^\d+$/),
    sellWei: z.string().regex(/^\d+$/), netWei: z.string().regex(/^-?\d+$/) }).nullable(),
  swaps: z.array(alphaSwap.extend({ signalExclusion: z.enum(["launch", "launch_submitter", "complex_route"]).nullable() })).max(12),
});
const curatedMarketId = z.enum(["tendies-robinhood", "pepe-ethereum", "fartcoin-solana", "neet-solana"]);
const rawAmount = z.string().regex(/^\d+$/);
const curatedSwap = z.strictObject({ id: z.string(), transaction: z.string(), position: count, at: epoch,
  direction: z.enum(["buy", "sell"]), sourceUrl: z.url(), baseRaw: rawAmount, quoteRaw: rawAmount, price: z.number().positive() });
export const poolTapeInput = z.strictObject({ id: curatedMarketId });
export const poolTapeSchema = z.strictObject({
  ...poolTapeInput.shape, state: z.enum(["observed", "catching_up", "stale", "unavailable"]), reason: z.string().nullable(),
  source: z.string().nullable(), checkedAt: epoch.nullable(), fromAt: epoch.nullable(), throughAt: epoch.nullable(),
  throughPosition: count.nullable(), swaps: z.array(curatedSwap), total: count,
});
export const curatedMarketsInput = z.strictObject({ id: curatedMarketId.optional() });
export const curatedMarketSchema = z.strictObject({
  id: curatedMarketId, symbol: z.string(), chain: z.string(), network: z.string(), venue: z.string(), token: z.string(),
  quoteToken: z.string(), quoteUnit: z.enum(["WETH", "SOL"]), pool: z.string(), source: z.string(), poolUrl: z.url(),
  state: alphaFlowStatus, reason: z.string().nullable(),
  receivedAt: epoch.nullable(), quoteDecimals: count.nullable(), baseRaw: rawAmount.nullable(), quoteRaw: rawAmount.nullable(),
  quoteAdjustmentRaw: z.string().regex(/^-?\d+$/).nullable(),
  balanceBasis: z.enum(["pool_balances", "pool_reserves", "pool_vaults"]).nullable(),
  identity: z.strictObject({ name: z.string().nullable(), symbol: z.string().nullable(), decimals: count,
    totalSupplyRaw: rawAmount.nullable(), metadataUri: z.string().nullable(), basis: z.enum(["erc20", "metaplex", "spl_mint"]),
    account: z.string(), sourceUrl: z.url() }).nullable(),
  anchor: z.strictObject({ position: count, kind: z.enum(["block", "slot"]), hash: z.string().nullable(), at: epoch,
    finality: z.literal("finalized") }).nullable(),
  price: z.strictObject({ value: z.number().positive(), basis: z.enum(["pool_state", "effective_pool_reserves", "last_sampled_swap"]), at: epoch }).nullable(),
  estimatedFdv: z.strictObject({ value: z.number().positive(), basis: z.literal("total_supply_times_pool_mark"),
    priceAt: epoch, supplyAt: epoch }).nullable(),
  marketCap: z.null(),
  snapshotCoverage: z.strictObject({ checkedAt: epoch.nullable(), reason: z.string().nullable() }).optional(),
  snapshot: poolMarketSnapshot.optional(),
  researchVenue: z.strictObject({ pool: z.string(), venue: z.string(), poolUrl: z.url(),
    snapshot: poolMarketSnapshot.nullable() }).optional(),
  volume24h: z.strictObject({ raw: rawAmount, from: epoch, to: epoch, source: z.string(), transactions: count }).optional(),
  priceHistory: z.array(z.strictObject({ at: epoch, value: z.number().positive(), position: count, hash: z.string().nullable(),
    source: z.string(), sourceUrl: z.url() })).optional(),
  changes: z.object({
    day: z.object({ percent: z.number(), from: epoch, to: epoch }).nullable(),
    week: z.object({ percent: z.number(), from: epoch, to: epoch }).nullable(),
  }).optional(),
  history: z.strictObject({ basis: z.enum(["finalized_logs", "finalized_signatures"]), reason: z.string().nullable(),
    fromAt: epoch.nullable(), throughAt: epoch.nullable(), scanned: count.nullable(),
    swaps: z.array(curatedSwap) }).nullable(),
});
export const curatedMarketDirectorySchema = z.strictObject({ schemaVersion: z.literal(1), markets: z.array(curatedMarketSchema) });

const alphaPaperQuote = z.strictObject({
  minutes: count, dueAt: epoch, state: z.enum(["pending", "provisional", "finalized", "orphaned", "missed", "unavailable"]),
  finality: z.enum(["provisional", "finalized"]).optional(),
  reason: z.string().optional(), lastAttemptReason: z.string().optional(), amountOut: rawAmount.optional(),
  gasUnits: rawAmount.optional(), reverseQuote: z.strictObject({ amountOut: rawAmount, gasUnits: rawAmount }).optional(),
  source: alphaRpcSource.optional(),
  block: count.optional(), blockHash: hash.optional(), blockAt: epoch.optional(), receivedAt: epoch.optional(),
  sourceUrl: z.url().optional(),
});
const alphaPricePoint = z.strictObject({ kind: z.enum(["opening_reference", "swap_mark"]), value: z.number().positive(),
  at: epoch, block: count, evidenceId: z.string(), sourceUrl: z.url() });
const alphaPaperOutcome = z.strictObject({ cursor: count, publishedAt: epoch, correctedAt: epoch.nullable(), poolId: hash,
  inWei: rawAmount, quoter: address, observations: z.array(alphaPaperQuote).length(6) });
const paperPageSize = z.number().int().min(1).max(25);
export const alphaPaperHistoryInput = z.strictObject({ before: count.positive().optional(), limit: paperPageSize.optional() });
export const alphaPaperHistory = z.strictObject({
  state: z.enum(["available", "unavailable"]), quoteUnit: z.literal("ETH"),
  basis: z.literal("same_pool_quote_before_transaction_costs"),
  nextBefore: count.nullable(),
  rows: z.array(alphaCandidate.pick({ id: true, poolId: true, identity: true, signal: true }).extend({
    cursor: count, publishedAt: epoch, windowThroughAt: epoch, correctedAt: epoch.nullable(),
    sampleState: z.enum(["sampled", "not_sampled", "outside_sample_retention", "corrected"]),
    outcome: alphaPaperOutcome.nullable(),
    exits: z.array(z.strictObject({ minutes: count, status: z.enum(["quoted", "pending", "provisional", "missed",
      "unavailable", "illiquid", "entry_missing", "orphaned", "corrected"]),
      profitable: z.boolean().nullable(), returnPercent: z.number().nullable() })).max(5),
  })).max(25),
});
export const alphaToken = z.strictObject({
  schemaVersion: z.literal(1), chain: z.literal("Robinhood Chain"), chainId: z.literal(4663), id: alphaId,
  state, reason: z.string(), revision: z.string(), evidenceCursor: count.nullable(), launch: launch.nullable(),
  metadata: alphaIdentity.extend({ tokenId: alphaId, launchEvidenceId: z.string(), decimals: count.nullable(),
    totalSupplyRaw: z.string().regex(/^\d+$/).nullable(), source: alphaRpcSource, block: count, blockHash: hash,
    blockAt: epoch, finality: z.literal("safe"), isStale: z.boolean(),
    profile: z.strictObject({ imageUrl: z.url().nullable(), links: z.array(z.strictObject({
      platform: z.enum(["X", "Telegram", "Discord", "Website", "Farcaster"]), url: z.url(),
    })).max(5) }).nullable().optional() }).nullable(),
  market: z.strictObject({ unit: z.literal("ETH").nullable(), series: z.array(alphaPricePoint), opening: alphaPricePoint.nullable(),
    latest: alphaPricePoint.nullable(), estimatedFdv: z.strictObject({ value: z.number().positive(), unit: z.literal("ETH"),
      basis: z.literal("reported_total_supply_times_pool_mark"), priceAt: epoch, supplyAt: epoch,
      supplySourceUrl: z.url(), priceEvidenceId: z.string() }).nullable(),
    priceState: alphaFlowStatus, reason: z.string().nullable(), marketCap: z.null(), marketCapReason: z.string(),
    depth: z.null(), depthReason: z.string() }).nullable(),
  flow: z.strictObject({ ...alphaFlowValues, fromAt: epoch.nullable(), throughAt: epoch.nullable(), observedAt: epoch.nullable(),
    status: alphaFlowStatus, complete: z.boolean(), reason: z.string().nullable() }).nullable(),
  coverage: alphaCoverage.nullable(),
  context: z.strictObject({ kind: z.literal("protocol"), description: z.string(), source: z.string(),
    sourceUrl: z.url(), projectUrl: z.url(), evidenceId: z.string() }).nullable(), profileReason: z.string(),
  swaps: z.array(alphaSwap.extend({ receivedAt: epoch, logIndex: count })),
  paperOutcome: alphaPaperOutcome.optional(),
});
export const alphaEvents = z.strictObject({
  head: count, earliestCursor: count, nextCursor: count, hasMore: z.boolean(),
  state: z.enum(["ok", "cursor_ahead", "cursor_expired", "unavailable"]),
  events: z.array(z.discriminatedUnion("kind", [
    z.strictObject({ cursor: count, kind: z.literal("token.launched"), block: count, receivedAt: epoch, evidence: launch }),
    z.strictObject({ cursor: count, kind: z.literal("trader.activity"), block: count.nullable(), receivedAt: epoch, evidence: traderActivity }),
    z.strictObject({ cursor: count, kind: z.literal("trader.activity_verified"), block: count.nullable(), receivedAt: epoch, evidence: traderActivity }),
    z.strictObject({ cursor: count, kind: z.literal("signal.corrected"), block: count, receivedAt: epoch,
      evidence: z.strictObject({ id: z.string(), evidenceId: z.string(), originalCursor: count, reason: z.literal("block_reorganized") }) }),
    z.strictObject({ cursor: count, kind: z.literal("signal.published"), block: count, receivedAt: epoch,
      evidence: z.strictObject({ schemaVersion: z.literal(1), method: z.literal("pons_native_eth_buy_flow_v1"),
        firstRecordedAt: epoch, quoteUnit: z.literal("ETH"), candidate: alphaCandidate,
        quoteMark: z.strictObject({ basis: z.literal("observed_pool_swap"), evidenceId: z.string(), at: epoch, block: count,
          quoteWei: rawAmount, tokenDeltaRaw: z.string().regex(/^-?\d+$/), tokenDecimals: count.nullable(), sourceUrl: z.url() }).nullable(),
      }) }),
    z.strictObject({ cursor: count, kind: z.literal("signal.publication_corrected"), block: count, receivedAt: epoch,
      evidence: z.strictObject({ id: alphaId, poolId: hash, originalCursor: count, reason: z.literal("block_reorganized") }) }),
  ])),
});
export const tokenActivity = z.strictObject({
  chain: z.literal("Robinhood Chain"), token: instrumentSchema,
  state, quote, historyUri: z.string(),
  unavailableMetrics: z.array(z.string()),
});
