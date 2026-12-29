const endpoint = "https://api.dexscreener.com/latest/dex/pairs/";
const source = "DEX Screener";
const robinhoodTokenEndpoint = "https://api.dexscreener.com/tokens/v1/robinhood/";
export const launchPoolSnapshotLimit = 25;
export const launchPoolSnapshotInterval = 5 * 60_000;
const launchPoolRetryInterval = 15 * 60_000;
export const poolSnapshotInterval = 2 * 60_000;
const maxAge = 3 * poolSnapshotInterval;
const networks = { "eip155:4663": "robinhood", "eip155:1": "ethereum" };
const cmcEndpoint = "https://pro-api.coinmarketcap.com/v4/dex/pairs/quotes/latest";
const cmcNetworks = { robinhood: "300", ethereum: "1", solana: "16" };
const fallbackInterval = 20 * 60_000;
const dexRetryInterval = 10 * 60_000;

function marketNetwork(market) {
  return market.kind === "solana" ? "solana" : networks[market.chain];
}

function sameAddress(market, actual, expected) {
  return typeof actual === "string" && (market.kind === "evm" ? actual.toLowerCase() === expected.toLowerCase() : actual === expected);
}

function currency(value, minimum = 0) {
  const numeric = typeof value === "string" && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) ? Number(value) : value;
  return typeof numeric === "number" && Number.isFinite(numeric) && numeric >= minimum ? numeric : null;
}

export function marketSnapshotReading(record, now = Date.now()) {
  const last = record?.snapshot ?? null;
  if (!last) return null;
  const ageLimit = last.source === source ? maxAge : 2 * fallbackInterval;
  return { ...last, state: record.reason || now - (last.observedAt ?? last.retrievedAt) > ageLimit ? "stale" : "available" };
}

export async function collectPoolSnapshot(market, previous, { fetcher = fetch, now = Date.now } = {}) {
  const chain = marketNetwork(market);
  const prior = previous?.snapshot ?? null;
  const failed = reason => ({ snapshot: prior, reason, checkedAt: now() });
  const matches = (value, expected) => sameAddress(market, value, expected);
  try {
    const response = await fetcher(endpoint + chain + "/" + market.pool, {
      redirect: "manual", signal: AbortSignal.timeout(5500),
    });
    if (!response.ok) {
      if (response.status === 429) return failed("rate_limited");
      if (response.status === 403) return failed("source_denied");
      return failed("source_unavailable");
    }
    const data = await response.json();
    const pair = Array.isArray(data?.pairs) && data.pairs.find(pair => pair?.chainId === chain &&
      matches(pair.pairAddress, market.pool) && matches(pair.baseToken?.address, market.token) &&
      matches(pair.quoteToken?.address, market.quoteToken));
    if (!pair) return failed("pool_identity_unverified");
    const retrievedAt = now();
    const snapshot = dexSnapshot(pair, chain, market.pool, retrievedAt);
    return snapshot ? { reason: null, checkedAt: retrievedAt, snapshot } : failed("empty_provider_metrics");
  } catch {
    return failed("source_unavailable");
  }
}

function dexSnapshot(pair, chain, pool, retrievedAt) {
  const priceUsd = currency(pair.priceUsd, Number.MIN_VALUE);
  const volume24hUsd = currency(pair.volume?.h24);
  const liquidityUsd = currency(pair.liquidity?.usd);
  const fdvUsd = currency(pair.fdv, Number.MIN_VALUE);
  const marketCapUsd = currency(pair.marketCap, Number.MIN_VALUE);
  const change = pair.priceChange?.h24;
  const change24hPercent = typeof change === "number" && Number.isFinite(change) ? change : null;
  if ([priceUsd, volume24hUsd, liquidityUsd, fdvUsd, marketCapUsd, change24hPercent].every(value => value === null)) return null;
  return { source, sourceUrl: "https://dexscreener.com/" + chain + "/" + pool, retrievedAt,
    priceUsd, change24hPercent, volume24hUsd, liquidityUsd, fdvUsd, marketCapUsd };
}

export async function collectLaunchPoolSnapshots(launches, previous, { fetcher = fetch, now = Date.now } = {}) {
  const checkedAt = now();
  const deferred = reason => ({ checkedAt, reason, retrievedAt: previous?.retrievedAt ?? null,
    retryAt: checkedAt + launchPoolRetryInterval, snapshots: previous?.snapshots ?? {} });
  const markets = new Map(launches.slice(0, launchPoolSnapshotLimit).filter(launch => launch.pool)
    .map(launch => [launch.pool.id, launch]));
  const tokens = [...new Set([...markets.values()].map(launch => launch.contract))];
  if (!tokens.length) return { checkedAt, reason: null, retrievedAt: null,
    retryAt: checkedAt + launchPoolSnapshotInterval, snapshots: {} };
  try {
    const response = await fetcher(robinhoodTokenEndpoint + tokens.join(","), {
      redirect: "manual", signal: AbortSignal.timeout(5500),
    });
    if (!response.ok) return deferred(response.status === 429 ? "rate_limited" : "source_unavailable");
    const pairs = await response.json();
    if (!Array.isArray(pairs)) return deferred("invalid_response");
    const retrievedAt = now();
    const snapshots = {};
    for (const pair of pairs) {
      if (pair?.chainId !== "robinhood" || typeof pair.pairAddress !== "string") continue;
      const pool = pair.pairAddress.toLowerCase();
      const launch = markets.get(pool);
      if (!launch || snapshots[pool] || !sameAddress({ kind: "evm" }, pair.baseToken?.address, launch.contract) ||
          !sameAddress({ kind: "evm" }, pair.quoteToken?.address, launch.quoteAddress)) continue;
      const snapshot = dexSnapshot(pair, "robinhood", pool, retrievedAt);
      if (snapshot) snapshots[pool] = snapshot;
    }
    return { checkedAt, reason: null, retrievedAt, retryAt: checkedAt + launchPoolSnapshotInterval, snapshots };
  } catch {
    return deferred("source_unavailable");
  }
}

export function launchPoolSnapshotReading(record, now = Date.now()) {
  const retrievedAt = record?.retrievedAt ?? null;
  if (retrievedAt === null) return { state: "unavailable", retrievedAt, reason: record?.reason ?? "pending_collection" };
  if (record.reason || now - retrievedAt > 2 * launchPoolSnapshotInterval) {
    return { state: "stale", retrievedAt, reason: record.reason ?? "previous_observation" };
  }
  return { state: "available", retrievedAt, reason: Object.keys(record.snapshots).length ? null : "no_matching_pools" };
}

async function coinMarketCapSnapshot(market, apiKey, fetcher, now) {
  const chain = marketNetwork(market);
  const networkId = cmcNetworks[chain];
  const query = new URLSearchParams({ network_id: networkId, contract_address: market.pool, convert: "USD" });
  const matches = (value, expected) => sameAddress(market, value, expected);
  try {
    const response = await fetcher(cmcEndpoint + "?" + query, {
      headers: { "X-CMC_PRO_API_KEY": apiKey }, redirect: "manual", signal: AbortSignal.timeout(5500),
    });
    if (!response.ok) return { reason: response.status === 429 ? "rate_limited" : "source_unavailable" };
    const data = await response.json();
    if (![0, "0"].includes(data?.status?.error_code) || !Array.isArray(data.data)) return { reason: "source_unavailable" };
    const pair = data.data.find(row => String(row?.network_id) === networkId && matches(row.contract_address, market.pool));
    const direct = pair && matches(pair.base_asset_contract_address, market.token) && matches(pair.quote_asset_contract_address, market.quoteToken);
    const inverse = pair && matches(pair.base_asset_contract_address, market.quoteToken) && matches(pair.quote_asset_contract_address, market.token);
    if (!direct && !inverse) return { reason: "pool_identity_unverified" };
    const quote = Array.isArray(pair.quote) && pair.quote.find(entry => String(entry?.convert_id) === "2781");
    if (!quote) return { reason: "empty_provider_metrics" };
    const unitPrice = currency(quote.price, Number.MIN_VALUE);
    const quotedUnits = currency(quote.price_by_quote_asset, Number.MIN_VALUE);
    // The provider reports WETH first for the Robinhood pair. Re-express the exact-pair price per TENDIES.
    // Its 24h change and FDV refer to WETH and cannot be attached to the reversed pair.
    const priceUsd = direct ? unitPrice : unitPrice && quotedUnits ? currency(unitPrice / quotedUnits, Number.MIN_VALUE) : null;
    const change = quote.percent_change_price_24h;
    const change24hPercent = direct && typeof change === "number" && Number.isFinite(change * 100) ? change * 100 : null;
    const volume24hUsd = currency(quote.volume_24h);
    const liquidityUsd = currency(quote.liquidity);
    const fdvUsd = direct ? currency(quote.fully_diluted_value, Number.MIN_VALUE) : null;
    if ([priceUsd, change24hPercent, volume24hUsd, liquidityUsd, fdvUsd].every(item => item === null)) {
      return { reason: "empty_provider_metrics" };
    }
    const retrievedAt = now();
    const observedAt = Date.parse(quote.last_updated);
    if (!Number.isFinite(observedAt) || observedAt <= 0 || observedAt > retrievedAt + 60_000) {
      return { reason: "invalid_provider_timestamp" };
    }
    return { reason: null, snapshot: {
      source: "CoinMarketCap", sourceUrl: "https://coinmarketcap.com/dexscan/" + chain + "/" + market.pool + "/",
      observedAt, retrievedAt, priceUsd, change24hPercent, volume24hUsd, liquidityUsd, fdvUsd,
      ...(!direct && { baseAssetMetrics: "provider_pair_reversed" }),
    } };
  } catch {
    return { reason: "source_unavailable" };
  }
}

export async function refreshMarketSnapshot(market, previous, { apiKey, fetcher = fetch, now = Date.now } = {}) {
  const checkedAt = now();
  const dexInterval = previous?.dexReason === "rate_limited" || previous?.dexReason === "source_denied" ? dexRetryInterval : poolSnapshotInterval;
  const dexDue = !previous || checkedAt - previous.checkedAt >= dexInterval;
  let record = previous;
  if (dexDue) {
    const dex = await collectPoolSnapshot(market, previous, { fetcher, now });
    if (!dex.reason) return { ...record, ...dex, dexReason: null };
    const cachedFallback = record?.fallbackSnapshot;
    const reason = record?.snapshot?.source === "CoinMarketCap" ? record.reason : dex.reason;
    record = { ...record, ...dex, dexReason: dex.reason, reason };
    if (cachedFallback && checkedAt - cachedFallback.observedAt <= 2 * fallbackInterval) {
      record.snapshot = cachedFallback;
      record.reason = record.fallbackReason ?? null;
    }
  }
  if (!apiKey || !record?.dexReason || (record.fallbackCheckedAt && checkedAt - record.fallbackCheckedAt < fallbackInterval)) {
    return record;
  }
  const fallback = await coinMarketCapSnapshot(market, apiKey, fetcher, now);
  return { ...record, snapshot: fallback.snapshot ?? record.snapshot, reason: fallback.reason,
    fallbackSnapshot: fallback.snapshot ?? record.fallbackSnapshot, fallbackReason: fallback.reason,
    fallbackCheckedAt: now() };
}
