import { z } from "zod";

const modes = { trending: "toptrending/1h", recent: "recent" };
const source = { name: "Jupiter", url: "https://jup.ag/pulse" };
const mint = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const time = z.number().int().nonnegative();
const amount = z.number().nonnegative().nullable();
const token = z.strictObject({
  mint, name: z.string(), symbol: z.string(), icon: z.url().nullable(), meme: z.boolean(), firstPoolAt: time.nullable(),
  updatedAt: time.nullable(), liquidityUsd: amount, volume1hUsd: amount, change1hPercent: z.number().nullable(),
  marketCapUsd: amount.optional(), fdvUsd: amount.optional(), volume24hUsd: amount.optional(), change24hPercent: z.number().nullable().optional(),
});
const feed = z.strictObject({
  state: z.enum(["available", "stale", "unavailable"]), reason: z.string().nullable(), retrievedAt: time.nullable(),
  tokens: z.array(token).max(50),
});
export const alphaDiscoveryInput = z.strictObject({ mode: z.enum(["trending", "recent"]) });
export const alphaDiscoveryOutput = feed.extend({
  ...alphaDiscoveryInput.shape,
  network: z.literal("solana"),
  source: z.strictObject({ name: z.string(), url: z.url() }),
});

function asTime(value, now) {
  const epoch = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isSafeInteger(epoch) && epoch >= 0 && epoch <= now ? epoch : null;
}
function asNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonnegative(value) {
  const number = asNumber(value);
  return number !== null && number >= 0 ? number : null;
}

function usdVolume(stats) {
  const buyVolume = nonnegative(stats?.buyVolume);
  const sellVolume = nonnegative(stats?.sellVolume);
  return buyVolume !== null && sellVolume !== null ? asNumber(buyVolume + sellVolume) : null;
}

export function discoveryReading(mode, snapshot, now = Date.now()) {
  const current = snapshot ?? { state: "unavailable", reason: "pending_collection", retrievedAt: null, tokens: [] };
  const stale = current.state === "available" && now - current.retrievedAt > 8 * 60_000;
  return { ...current, ...(stale ? { state: "stale", reason: "previous_observation" } : {}),
    mode, source, network: "solana" };
}

export async function collectAlphaDiscovery(mode, previous, { key, now = Date.now(), fetcher = fetch } = {}) {
  const failed = reason => previous?.retrievedAt != null
    ? { ...previous, state: "stale", reason }
    : { state: "unavailable", reason, retrievedAt: null, tokens: [] };
  try {
    const response = await fetcher("https://api.jup.ag/tokens/v2/" + modes[mode], {
      headers: key?.trim() ? { "x-api-key": key.trim() } : {},
      redirect: "manual", signal: AbortSignal.timeout(6500),
    });
    if (!response.ok) return failed(response.status === 429 ? "rate_limited" : "source_unavailable");
    const rows = await response.json();
    if (!Array.isArray(rows)) return failed("invalid_response");
    const tokens = new Map();
    for (const row of rows.slice(0, 50)) {
      if (!mint.safeParse(row?.id).success || typeof row.symbol !== "string" || !row.symbol.trim() || tokens.has(row.id)) continue;
      const stats = row.stats1h;
      const firstPoolAt = asTime(row.firstPool?.createdAt, now);
      if (mode === "recent" && firstPoolAt === null) continue;
      tokens.set(row.id, {
        icon: typeof row.icon === "string" && /^https:\/\/static\.datapi\.jup\.ag\/token-icons\/[a-zA-Z0-9_.-]+$/.test(row.icon) ? row.icon : null,
        mint: row.id, name: typeof row.name === "string" ? row.name.trim().slice(0, 120) : "",
        symbol: row.symbol.trim().slice(0, 40), meme: Array.isArray(row.tags) && row.tags.includes("meme"),
        updatedAt: asTime(row.updatedAt, now), firstPoolAt, liquidityUsd: nonnegative(row.liquidity),
        marketCapUsd: nonnegative(row.mcap), fdvUsd: nonnegative(row.fdv),
        volume1hUsd: usdVolume(stats), change1hPercent: asNumber(stats?.priceChange),
        volume24hUsd: usdVolume(row.stats24h), change24hPercent: asNumber(row.stats24h?.priceChange),
      });
    }
    if (rows.length && !tokens.size) return failed("invalid_response");
    return { state: "available", reason: null, retrievedAt: now, tokens: [...tokens.values()] };
  } catch {
    return failed("source_unavailable");
  }
}
