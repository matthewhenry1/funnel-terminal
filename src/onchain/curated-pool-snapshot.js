const endpoint = "https://api.dexscreener.com/latest/dex/pairs/";
const source = "DEX Screener";
export const dexSnapshotNetworks = Object.freeze(["robinhood", "ethereum", "solana"]);
export const launchPoolSnapshotLimit = 25;
export const dexSnapshotSlot = 5 * 60_000;
const maxAge = 2 * dexSnapshotSlot * dexSnapshotNetworks.length;
const dexRateLimitBackoff = 60 * 60_000;
const dexMaxBackoff = 24 * dexRateLimitBackoff;
const networks = { "eip155:4663": "robinhood", "eip155:1": "ethereum" };
const cmcEndpoint = "https://pro-api.coinmarketcap.com/v4/dex/pairs/quotes/latest";
const cmcNetworks = { robinhood: "300", ethereum: "1", solana: "16" };
const fallbackInterval = 20 * 60_000;

export function marketNetwork(market) {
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

function retryAfterAt(value, now) {
  if (!value) return 0;
  const at = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isFinite(at) && at > now ? Math.min(at, 8.64e15) : 0;
}

export async function collectDexSnapshotBatch(network, pools, { fetcher = fetch, now = Date.now } = {}) {
  const failed = (reason, retryAfter) => {
    const checkedAt = now();
    return { network, pairs: [], reason, checkedAt, retryAfterAt: retryAfterAt(retryAfter, checkedAt) };
  };
  try {
    const response = await fetcher(endpoint + network + "/" + [...new Set(pools)].join(","), {
      redirect: "manual", signal: AbortSignal.timeout(5500),
    });
    if (!response.ok) {
      const reason = response.status === 429 ? "rate_limited" : response.status === 403 ? "source_denied" : "source_unavailable";
      return failed(reason, response.headers.get("Retry-After"));
    }
    const data = await response.json();
    if (!Array.isArray(data?.pairs)) return failed("invalid_response");
    return { network, pairs: data.pairs, reason: null, checkedAt: now(), retryAfterAt: 0 };
  } catch {
    return failed("source_unavailable");
  }
}

export function nextDexSnapshotAttempt(slot, previous, batch) {
  if (!batch.reason) {
    return { slot: (slot + 1) % dexSnapshotNetworks.length, failures: 0, reason: null,
      retryAt: batch.checkedAt + dexSnapshotSlot };
  }
  const failures = Math.min((previous?.failures ?? 0) + 1, 6);
  const backoff = batch.reason === "source_denied" ? dexMaxBackoff :
    Math.min((batch.reason === "rate_limited" ? dexRateLimitBackoff : 15 * 60_000) * 2 ** (failures - 1), dexMaxBackoff);
  return { slot, failures, reason: batch.reason, retryAt: Math.max(batch.checkedAt + backoff, batch.retryAfterAt) };
}

function dexPoolSnapshot(market, batch, network = marketNetwork(market)) {
  const matches = (value, expected) => sameAddress(market, value, expected);
  const pair = batch.pairs.find(pair => pair?.chainId === network && matches(pair.pairAddress, market.pool) &&
    matches(pair.baseToken?.address, market.token) && matches(pair.quoteToken?.address, market.quoteToken));
  return pair ? dexSnapshot(pair, network, market.pool, batch.checkedAt) : null;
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

export function launchSnapshotFromDexBatch(launches, previous, batch, retryAt) {
  if (batch.reason) {
    return { checkedAt: batch.checkedAt, reason: batch.reason, retryAt,
      retrievedAt: previous?.retrievedAt ?? null, snapshots: previous?.snapshots ?? {} };
  }
  const snapshots = {};
  for (const launch of launches) {
    const pool = launch.pool.id;
    const snapshot = dexPoolSnapshot({ kind: "evm", pool, token: launch.contract, quoteToken: launch.quoteAddress }, batch, "robinhood");
    if (snapshot) snapshots[pool] = snapshot;
  }
  return { checkedAt: batch.checkedAt, reason: null, retrievedAt: batch.checkedAt, snapshots };
}

export function launchPoolSnapshotReading(record, now = Date.now()) {
  const retrievedAt = record?.retrievedAt ?? null;
  const retry = record?.reason && record.retryAt > now ? { retryAt: record.retryAt } : {};
  if (retrievedAt === null) return { state: "unavailable", retrievedAt, reason: record?.reason ?? "pending_collection", ...retry };
  if (record.reason || now - retrievedAt > maxAge) {
    return { state: "stale", retrievedAt, reason: record.reason ?? "previous_observation", ...retry };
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

export async function refreshMarketSnapshot(market, previous, { batch, apiKey, fetcher = fetch, now = Date.now } = {}) {
  const checkedAt = now();
  let record = previous;
  if (batch && (batch.reason || batch.network === marketNetwork(market))) {
    const snapshot = batch.reason ? null : dexPoolSnapshot(market, batch);
    const checked = batch.network === marketNetwork(market) ? { checkedAt: batch.checkedAt } : {};
    if (snapshot) return { ...record, ...checked, snapshot, reason: null, dexReason: null };
    const dexReason = batch.reason ?? "pool_identity_unverified";
    const reason = record?.snapshot?.source === "CoinMarketCap" ? record.reason : dexReason;
    record = { ...record, ...checked, dexReason, reason };
    const cachedFallback = record.fallbackSnapshot;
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
