import { setTimeout as delay } from "node:timers/promises";
import { curatedMarkets } from "../src/onchain/curated-markets.js";

const terminal = new URL(process.argv[2] ?? "https://terminal.matthewhenry.dev");
const at = Date.now();
const fiveMinutes = 5 * 60_000;
const intervalCount = 72;
const through = Math.floor(at / fiveMinutes) * fiveMinutes;
const from = through - intervalCount * fiveMinutes;
const requests = [];

async function read(name, url, init) {
  const request = { name, url: String(url) };
  requests.push(request);
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(8_000), redirect: "error" });
    Object.assign(request, { retrievedAt: Date.now(), status: response.status });
    if (response.headers.has("x-credits-remaining")) request.creditsRemaining = response.headers.get("x-credits-remaining");
    return response.ok ? await response.json() : null;
  } catch (error) {
    request.error = error.name;
    return null;
  }
}

const alpha = (name, params = "") => read("Terminal " + name, new URL("/api/alpha/" + name + params, terminal));
const gecko = "https://api.geckoterminal.com/api/v2/networks/";
const jupiter = "https://api.jup.ag/tokens/v2/";
const paprika = "https://api.dexpaprika.com/networks/";
const [launches, candidates, wallets, solanaNew, robinhoodNew, product] = await Promise.all([
  alpha("launches", "?limit=25"), alpha("candidates"), alpha("wallets"),
  read("GeckoTerminal Solana new pools", gecko + "solana/new_pools?page=1"),
  read("GeckoTerminal Robinhood new pools", gecko + "robinhood/new_pools?page=1"),
  read("Coinbase Exchange SOL-USD product", "https://api.exchange.coinbase.com/products/SOL-USD"),
]);

const lists = {};
for (const [name, path] of Object.entries({ recent: "recent", trending: "toptrending/1h", mostTraded: "toptraded/1h" })) {
  if (Object.keys(lists).length) await delay(2_100);
  const data = await read("Jupiter " + name, jupiter + path + "?limit=30");
  lists[name] = Array.isArray(data) ? data.slice(0, 30).map(row => ({
    mint: row.id, symbol: row.symbol ?? null, firstPoolId: row.firstPool?.id ?? null,
    firstPoolAt: row.firstPool?.createdAt ?? null, updatedAt: row.updatedAt ?? null,
    liquidityUsd: row.liquidity ?? null, stats1h: row.stats1h ? {
      returnPercent: row.stats1h.priceChange ?? null, buyVolumeUsd: row.stats1h.buyVolume ?? null,
      sellVolumeUsd: row.stats1h.sellVolume ?? null, buyers: row.stats1h.numOrganicBuyers ?? null,
    } : null,
    organicScore: row.organicScore ?? null, verified: row.isVerified ?? null,
    mintAuthorityDisabled: row.audit?.mintAuthorityDisabled ?? null, freezeAuthorityDisabled: row.audit?.freezeAuthorityDisabled ?? null,
    topHoldersPercent: row.audit?.topHoldersPercentage ?? null,
  })) : null;
}

function pools(data, network) {
  return data?.data?.map(row => ({
    pool: row.attributes.address, symbolPair: row.attributes.name,
    base: row.relationships.base_token.data.id.slice(network.length + 1),
    quote: row.relationships.quote_token.data.id.slice(network.length + 1),
    createdAt: row.attributes.pool_created_at ?? null, dex: row.relationships.dex.data.id,
  })) ?? null;
}
function overlap(a, b) {
  if (!a || !b) return null;
  const left = new Set(a.filter(Boolean));
  const right = new Set(b.filter(Boolean));
  return { left: left.size, right: right.size, shared: [...left].filter(id => right.has(id)).length };
}
const solanaPools = pools(solanaNew, "solana");
const robinhoodPools = pools(robinhoodNew, "robinhood");
const fartcoin = curatedMarkets.find(market => market.id === "fartcoin-solana");
const neet = curatedMarkets.find(market => market.id === "neet-solana");
const tendies = curatedMarkets.find(market => market.id === "tendies-robinhood");
const mintKeys = [...new Set([fartcoin.token, neet.token, lists.recent?.[0]?.mint].filter(Boolean))];
const matchingPool = solanaPools?.find(pool => lists.recent?.some(token => pool.base === token.mint));
const solanaRpc = "https://api.mainnet-beta.solana.com";
const accounts = (name, keys) => read(name, solanaRpc, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts",
    params: [keys, { encoding: "jsonParsed", commitment: "finalized" }] }),
});

async function fundamentals() {
  return Promise.all(["dailyFees", "dailyHoldersRevenue"].map(async dataType => {
    const url = new URL("https://api.llama.fi/summary/fees/hyperliquid");
    url.search = new URLSearchParams({ dataType, excludeTotalDataChart: true, excludeTotalDataChartBreakdown: true });
    const result = await read("DefiLlama Hyperliquid " + dataType, url);
    return { dataType, currency: "USD", state: result ? "available" : "unavailable",
      protocol: result?.displayName ?? result?.name ?? null, retrievedAt: Date.now(),
      total7d: result?.total7d ?? null, total30d: result?.total30d ?? null };
  }));
}

async function candles(market) {
  const url = new URL(gecko + "solana/pools/" + market.pool + "/ohlcv/minute");
  url.search = new URLSearchParams({ aggregate: "5", limit: String(intervalCount + 1),
    before_timestamp: String(through / 1_000 - 1), currency: "token", token: market.token, include_empty_intervals: "false" });
  const response = await read("GeckoTerminal " + market.symbol + " " + market.venue + " candles", url);
  const matches = response?.meta?.base?.address === market.token && response?.meta?.quote?.address === market.quoteToken;
  const observed = matches ? (response.data?.attributes?.ohlcv_list ?? []).map(([seconds, open, high, low, close]) =>
    ({ at: seconds * 1_000, open, high, low, close })).filter(bar => bar.at >= from && bar.at + fiveMinutes <= through)
    .sort((a, b) => a.at - b.at) : [];
  const bars = new Map(observed.map(bar => [bar.at, bar]));
  const contiguous = count => Array.from({ length: count }, (_, index) => bars.get(through - (count - index) * fiveMinutes)).every(Boolean);
  const hourly = contiguous(12) ? (bars.get(through - fiveMinutes).close / bars.get(through - 12 * fiveMinutes).open - 1) * 100 : null;
  return { symbol: market.symbol, mint: market.token, quote: market.quoteToken, quoteUnit: market.quoteUnit,
    pool: market.pool, venue: market.venue, state: matches ? "verified_pair" : response ? "identity_unverified" : "unavailable",
    expectedBars: intervalCount, observedBars: bars.size, hourlyReturnPercent: hourly, candles: [...bars.values()] };
}

const matchingKeys = matchingPool ? [matchingPool.base, matchingPool.pool] : null;
const [chartData, mintAccounts, dexTendies, dexRaydium, mintAndPool, usage] = await Promise.all([
  Promise.all([fartcoin, { ...fartcoin, ...fartcoin.researchVenue }, neet].map(candles)),
  accounts("Solana finalized mint accounts", mintKeys),
  read("DexPaprika exact TENDIES pool", paprika + "robinhood/pools/" + tendies.pool),
  read("DexPaprika exact Raydium FARTCOIN pool", paprika + "solana/pools/" + fartcoin.researchVenue.pool),
  matchingKeys ? accounts("Solana finalized matching mint and pool accounts", matchingKeys) : null,
  fundamentals(),
]);
function dexSample(result, base, quote, pool) {
  const tokens = result?.tokens?.map(token => token.id) ?? [];
  return { pool, state: result?.id === pool && tokens.includes(base) && tokens.includes(quote) ? "verified_pair" :
    result ? "identity_unverified" : "unavailable", dex: result?.dex_name ?? null,
    tokens };
}
const shortlisted = candidates?.candidates?.slice(0, 5) ?? [];
console.log(JSON.stringify({
  at, requests, inputs: { expected5mBars: intervalCount, from, through },
  terminal: {
    origin: terminal.origin, launches: launches?.launches?.length ?? null,
    launchCoverage: launches?.coverage ?? null, signalStatus: candidates?.status ?? null,
    poolsReviewed: candidates?.poolsReviewed ?? null, eligible: candidates?.eligibleCount ?? null,
    signalThroughAt: candidates?.currentWindow?.throughAt ?? null,
    shortlisted: shortlisted.map(row => ({ id: row.id, symbol: row.identity?.symbol, poolId: row.poolId,
      kind: row.signal, windowEnd: row.window.throughAt, swaps: row.buys + row.sells })),
    wallets: wallets?.totals ? { state: wallets.state, coverage: wallets.coverage, ...wallets.totals,
      displayedAddresses: wallets.rows.length,
      displayedTwoWayAddresses: wallets.rows.filter(row => row.buys > 0 && row.sells > 0).length } : null,
  },
  discovery: {
    lists, solanaPools, robinhoodPools,
    mintMatch: matchingPool ? { ...matchingPool, slot: mintAndPool?.result?.context?.slot ?? null,
      jupiterReportedId: lists.recent.find(token => token.mint === matchingPool.base).firstPoolId,
      accounts: matchingKeys.map((address, index) => {
        const account = mintAndPool?.result?.value?.[index];
        return { address, ownerProgram: account?.owner ?? null, type: account?.data?.parsed?.type ?? null };
      }) } : null,
    overlap: {
      recentVsTrendingMints: overlap(lists.recent?.map(r => r.mint), lists.trending?.map(r => r.mint)),
      trendingVsMostTradedMints: overlap(lists.trending?.map(r => r.mint), lists.mostTraded?.map(r => r.mint)),
      recentVsNewBaseMints: overlap(lists.recent?.map(r => r.mint), solanaPools?.map(r => r.base)),
      recentVsNewPoolAddresses: overlap(lists.recent?.map(r => r.firstPoolId), solanaPools?.map(r => r.pool)),
      robinhoodPonsVsNewPoolAddresses: overlap(launches?.launches?.map(r => r.pool?.id), robinhoodPools?.map(r => r.pool)),
    },
  },
  mintAccounts: {
    slot: mintAccounts?.result?.context?.slot ?? null,
    error: mintAccounts?.error?.code ?? null,
    rows: mintKeys.map((mint, index) => {
      const account = mintAccounts?.result?.value?.[index];
      const parsed = account?.data?.parsed;
      return parsed?.type === "mint" ? { mint, ownerProgram: account.owner,
        mintAuthority: parsed.info.mintAuthority, freezeAuthority: parsed.info.freezeAuthority,
        extensions: parsed.info.extensions?.map(item => item.extension) ?? [] } : { mint, state: "unavailable" };
    }),
  },
  charts: chartData,
  dexPaprika: [
    dexSample(dexTendies, tendies.token, tendies.quoteToken, tendies.pool),
    dexSample(dexRaydium, fartcoin.token, fartcoin.quoteToken, fartcoin.researchVenue.pool),
  ],
  fundamentals: usage,
  coinbase: product ? { product: product.id, status: product.status, quoteCurrency: product.quote_currency,
    tradingDisabled: product.trading_disabled, timestampFields: Object.keys(product).filter(key => /time|date|created|listed/i.test(key)) } : null,
}, null, 2));
