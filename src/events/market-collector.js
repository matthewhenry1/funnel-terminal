import { queryMarketData } from "../market/sources.js";
import { queryOfficialWire } from "../market/wire.js";
import { queryCompanyNews } from "../market/company-news.js";
import { queryFreshCompanyValuations } from "../market/company-valuations.js";
import { massiveEnabled, massiveEquityIds, queryMassiveCandles } from "../market/massive-equities.js";
import { queryMarketHistory } from "../market/history.js";
import { liveSources } from "../market/instruments.js";

export async function collectHistory(id, range, env, readSnapshot, interval) {
  if (massiveEnabled(env) && massiveEquityIds.includes(id)) {
    const series = await queryMassiveCandles(id, range, env.MASSIVE_API_KEY, Date.now(), interval).catch(() => null);
    if (series?.candles.length) {
      return { ...series, kind: "candles", points: series.candles.map(bar => ({ at: bar.at, value: bar.close })) };
    }
  }
  if (interval) return { id, range, interval, state: "unavailable", candles: [], points: [] };

  const snapshot = liveSources[id]?.startsWith("Chainlink") ? await readSnapshot().catch(() => undefined) : undefined;
  const anchor = snapshot?.quotes?.find(quote =>
    quote.id === id && quote.state === "available" && quote.reference?.roundId);
  return queryMarketHistory(id, range, anchor);
}

export function shouldRetainHistory(previous, next) {
  if (!previous?.points.length) return false;
  return next.retainedAt || !next.points.length ||
    next.coverage.observedTo < previous.coverage.observedTo ||
    (previous.kind === "candles" && next.kind !== "candles") ||
    (next.coverage.observedTo === previous.coverage.observedTo && next.points.length < previous.points.length);
}

function reconcileQuotes(previous, snapshot, now) {
  const known = new Map((previous?.quotes ?? []).map(quote => [quote.id, quote]));
  const quotes = snapshot.quotes.map(quote => {
    const last = known.get(quote.id);
    if (!last?.observation || last.state !== "available") return quote;
    const older = quote.observation?.observedAt < last.observation.observedAt;
    if (quote.state !== "unavailable" && !older) return quote;
    return { ...last, change: null, comparisonWindow: null, referenceChange: undefined,
      observation: { ...last.observation, isStale: true } };
  });
  return { ...snapshot, quotes, collectedAt: now };
}

export class MarketCollector {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.record = state.storage.get("snapshot");
    this.pending = null;
    this.retryAt = 0;
  }

  refresh(config, previous) {
    if (!this.pending) {
      this.pending = this.collect(config, previous).finally(() => { this.pending = null; });
    }
    return this.pending;
  }

  async collect({ load, retain, ttl }, previous) {
    try {
      const data = await load(previous?.data);
      const now = Date.now();
      this.retryAt = now + ttl(data);
      if (retain?.(previous?.data, data)) return previous;
      const record = { data, collectedAt: now, expiresAt: this.retryAt };
      await this.state.storage.put("snapshot", record).catch(() => {
        console.warn("Market collector could not persist snapshot");
      });
      this.record = Promise.resolve(record);
      return record;
    } catch (error) {
      this.retryAt = Date.now() + 60_000;
      if (previous) return previous;
      throw error;
    }
  }

  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const range = searchParams.get("range");
    const interval = searchParams.get("interval") ?? undefined;
    const market = pathname === "/market";
    const history = pathname === "/history";
    const options = market ? {
      ttl: () => 50_000,
      load: async previous => {
        const data = await queryMarketData(this.env.MASSIVE_API_KEY, async () => {
          const response = await this.env.MARKET_COLLECTOR.getByName("official-wire").fetch("https://market-collector/wire");
          if (!response.ok) return previous?.wire ?? { source: "Publisher feeds", state: "unavailable", items: [] };
          return response.json();
        });
        return reconcileQuotes(previous, { ...data, equityHistoryEnabled: massiveEnabled(this.env) }, Date.now());
      },
    } : history ? {
      ttl: data => data.state === "available" ? 180_000 : 60_000,
      retain: shouldRetainHistory,
      load: () => collectHistory(id, range, this.env, async () => {
        const response = await this.env.MARKET_COLLECTOR.getByName("market:" + massiveEnabled(this.env))
          .fetch("https://market-collector/market?peek=1");
        return response.ok ? response.json() : undefined;
      }, interval),
    } : pathname === "/wire" ? {
      ttl: () => 300_000, load: queryOfficialWire,
    } : pathname === "/company-news" ? {
      ttl: () => 300_000, load: () => queryCompanyNews(id),
    } : {
      ttl: () => 3600_000, load: () => queryFreshCompanyValuations(),
    };
    const saved = await this.record;
    if (searchParams.has("peek")) return saved ? Response.json(saved.data) : new Response(null, { status: 404 });
    const due = !saved || ((!market || searchParams.has("collect")) && saved.expiresAt <= Date.now());
    if (due && Date.now() >= this.retryAt) {
      const pending = this.refresh(options, saved);
      if (!saved) return Response.json((await pending).data);
      this.state.waitUntil(pending.catch(() => {}));
    } else if (!saved && this.pending) {
      return Response.json((await this.pending).data);
    }
    if (!saved) return new Response(null, { status: 503 });
    if (saved.expiresAt > Date.now()) return Response.json(saved.data);
    if (history) {
      return Response.json({ ...saved.data, state: saved.data.state === "available" ? "partial" : saved.data.state,
        retainedAt: saved.collectedAt });
    }
    if (market && Date.now() - saved.collectedAt > 120_000) {
      const quotes = saved.data.quotes.map(quote => quote.observation
        ? { ...quote, observation: { ...quote.observation, isStale: true } } : quote);
      return Response.json({ ...saved.data, quotes });
    }
    return Response.json(saved.data);
  }
}
