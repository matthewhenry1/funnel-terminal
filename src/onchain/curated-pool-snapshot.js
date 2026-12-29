const endpoint = "https://api.dexscreener.com/latest/dex/pairs/";
const source = "DEX Screener";
export const poolSnapshotInterval = 2 * 60_000;
const maxAge = 3 * poolSnapshotInterval;
const networks = { "eip155:4663": "robinhood", "eip155:1": "ethereum" };

function currency(value, minimum = 0) {
  const numeric = typeof value === "string" && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) ? Number(value) : value;
  return typeof numeric === "number" && Number.isFinite(numeric) && numeric >= minimum ? numeric : null;
}

export function marketSnapshotReading(record, now = Date.now()) {
  const last = record?.snapshot ?? null;
  if (!last) return null;
  return { ...last, state: record.reason || now - last.retrievedAt > maxAge ? "stale" : "available" };
}

export async function collectPoolSnapshot(market, previous, { fetcher = fetch, now = Date.now } = {}) {
  const chain = market.kind === "solana" ? "solana" : networks[market.chain];
  const prior = previous?.snapshot ?? null;
  const failed = reason => ({ snapshot: prior, reason, checkedAt: now() });
  const normalize = market.kind === "evm" ? address => address?.toLowerCase() : address => address;
  const matches = (value, expected) => typeof value === "string" && normalize(value) === normalize(expected);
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
    const priceUsd = currency(pair.priceUsd, Number.MIN_VALUE);
    const volume24hUsd = currency(pair.volume?.h24);
    const liquidityUsd = currency(pair.liquidity?.usd);
    const fdvUsd = currency(pair.fdv, Number.MIN_VALUE);
    const change = pair.priceChange?.h24;
    const change24hPercent = typeof change === "number" && Number.isFinite(change) ? change : null;
    if ([priceUsd, volume24hUsd, liquidityUsd, fdvUsd, change24hPercent].every(item => item === null)) {
      return failed("empty_provider_metrics");
    }
    const retrievedAt = now();
    return { reason: null, checkedAt: retrievedAt, snapshot: {
      source, sourceUrl: "https://dexscreener.com/" + chain + "/" + market.pool, retrievedAt,
      priceUsd, change24hPercent, volume24hUsd, liquidityUsd, fdvUsd,
    } };
  } catch {
    return failed("source_unavailable");
  }
}
