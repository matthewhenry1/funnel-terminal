import { reportAlpacaFailure, alpacaConfigured, alpacaEquityIds, alpacaNewsEnabled, alpacaSource, queryAlpacaCandles, queryAlpacaNews, unavailableAlpacaNews } from "../market/alpaca.js";
import { queryMarketData, queryMacroQuotes } from "../market/sources.js";
import { queryMacroReleases } from "../market/macro-releases.js";
import { pollWirePublisher, scheduledPublishers, storedWire } from "../market/wire.js";
import { queryFreshCompanyValuations } from "../market/company-valuations.js";
import { queryMarketCapInputs } from "../market/market-cap.js";
import { massiveEnabled, massiveEquityIds, queryMassiveCandles } from "../market/massive-equities.js";
import { queryMarketHistory } from "../market/history.js";
import { dailyMacroIds, liveSources } from "../market/instruments.js";
import { loadSpotCandles, spotInterval, spotProvider } from "../market/spot-candles.js";
import { perpetualRanges, queryPerpetual } from "../market/hyperliquid-perpetuals.js";
import { perpetualMarket } from "../market/venue-markets.js";
import { TendiesCandles } from "./tendies-candles.js";
import { ListedHistory } from "./listed-history.js";
import { listedInterval } from "../market/listed-history.js";
import { collectAlphaDiscovery } from "../onchain/alpha-discovery.js";
import { collectStockOutlook } from "../market/sentiment-stock-survey.js";
import { collectMarketSentiment } from "../market/sentiment.js";

export function equityProvider(env, id) {
  if (alpacaConfigured(env) && (!id || alpacaEquityIds.includes(id))) return "alpaca";
  if (massiveEnabled(env) && (!id || massiveEquityIds.includes(id))) return "massive";
  return null;
}

export function marketCollectorName(env) {
  return alpacaConfigured(env) ? "market:alpaca" : "market:" + massiveEnabled(env);
}

export async function collectHistory(id, range, env, readSnapshot, interval) {
  const provider = equityProvider(env, id);
  if (provider) {
    const series = await (provider === "alpaca" ? queryAlpacaCandles(id, range, env, Date.now(), interval) :
      queryMassiveCandles(id, range, env.MASSIVE_API_KEY, Date.now(), interval)).catch(error => {
      if (provider === "alpaca") reportAlpacaFailure("bars", error);
      return null;
    });
    if (series?.candles.length) {
      return { ...series, kind: "candles", points: series.candles.map(bar => ({ at: bar.at, value: bar.close })) };
    }
  }
  if (interval) return { id, range, interval, state: "unavailable", candles: [], points: [] };

  const daily = dailyMacroIds.includes(id);
  const snapshot = daily || liveSources[id]?.startsWith("Chainlink") ? await readSnapshot().catch(() => undefined) : undefined;
  const anchor = snapshot?.quotes?.find(quote => quote.id === id && (daily ||
    (quote.state === "available" && quote.reference?.roundId)));
  return queryMarketHistory(id, range, anchor);
}

export function shouldRetainHistory(previous, next) {
  if (!previous?.points.length) return false;
  if (next.kind === "candles" && next.points.length &&
      previous.kind !== "candles" && !next.retainedAt) return false;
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
    const sourceChanged = quote.source !== last.source;
    const changedAlpaca = sourceChanged && [quote.source, last.source].includes(alpacaSource);
    const older = !changedAlpaca && quote.observation?.observedAt < last.observation.observedAt;
    if (quote.state !== "unavailable" && !older) return quote;
    return { ...last, change: null, comparisonWindow: null, referenceChange: undefined, intradayChange: undefined,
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
    this.spotPending = new Map();
    this.spotTail = Promise.resolve();
    this.nextSpotRequestAt = 0;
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

  async wire(collect) {
    const storage = this.state.storage;
    const keys = scheduledPublishers.map(publisher => "wire:" + publisher.id);
    if (collect && !this.wireCollection) {
      this.wireCollection = (async () => {
        const prior = await storage.get(keys);
        for (let offset = 0; offset < scheduledPublishers.length; offset += 4) {
          await Promise.all(scheduledPublishers.slice(offset, offset + 4).map(async publisher => {
            const key = "wire:" + publisher.id;
            const previous = prior.get(key);
            const next = await pollWirePublisher(publisher, previous);
            if (previous !== next) await storage.put(key, next);
          }));
        }
      })().finally(() => { this.wireCollection = null; });
    }
    if (collect) await this.wireCollection;
    const saved = await storage.get(keys);
    if (!saved.size) {
      const previous = await this.record;
      if (previous?.data?.items) return previous.data;
    }
    return storedWire(Object.fromEntries(keys.map(key => [key.slice(5), saved.get(key)])));
  }

  async spot(id, interval, readOnly) {
    const provider = spotProvider(this.env, id);
    if (!provider || !interval || !spotInterval("1D", interval)) return new Response(null, { status: 404 });
    const key = "spot:" + id + ":" + interval;
    const saved = await this.state.storage.get(key);
    if (saved?.expiresAt > Date.now()) return Response.json(saved.data ?? {});
    if (readOnly) return Response.json(saved?.data ? { ...saved.data, retainedAt: saved.checkedAt } : {});
    if (!this.spotPending.has(key)) {
      const waitForSlot = this.spotTail.then(async () => {
        const delay = this.nextSpotRequestAt - Date.now();
        if (delay > 1500) return saved?.data;
        if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
        this.nextSpotRequestAt = Date.now() + 1100;
        try {
          const data = await loadSpotCandles(provider, id, interval, saved?.data);
          const checkedAt = Date.now();
          await this.state.storage.put(key, { data, checkedAt, expiresAt: checkedAt + 180_000 });
          return data;
        } catch {
          this.nextSpotRequestAt = Date.now() + 60_000;
          return saved?.data ? { ...saved.data, retainedAt: saved.checkedAt } : undefined;
        }
      }).finally(() => this.spotPending.delete(key));
      this.spotPending.set(key, waitForSlot);
      this.spotTail = waitForSlot.catch(() => undefined);
    }
    const pending = this.spotPending.get(key);
    if (saved?.data) {
      this.state.waitUntil(pending.catch(() => {}));
      return Response.json({ ...saved.data, retainedAt: saved.checkedAt });
    }
    return Response.json(await pending ?? {});
  }

  async ingestionRequests(request) {
    const operation = (this.ingestionTail ?? Promise.resolve()).then(() => this.updateIngestionRequests(request));
    this.ingestionTail = operation.catch(() => {});
    return operation;
  }

  async updateIngestionRequests(request) {
    const storage = this.state.storage;
    const now = Date.now();
    if (request.method === "POST") {
      const entry = await request.json();
      const key = "request:" + entry.kind + ":" + entry.id + ":" + (entry.range ?? "") + ":" + (entry.interval ?? "");
      const saved = await storage.get(key);
      if (!saved || saved.expiresAt < now + 25 * 60_000 || (entry.foreground && !saved.foreground && !saved.served)) {
        const limited = saved || (await storage.list({ prefix: "request:", limit: 200 })).size < 200;
        if (limited) await storage.put(key, { ...entry, dueAt: saved?.dueAt ?? now, expiresAt: now + 30 * 60_000,
          foreground: Boolean(entry.foreground || saved?.foreground), served: saved?.served ?? false });
      }
      return new Response(null, { status: 204 });
    }
    const requests = [...await storage.list({ prefix: "request:", limit: 200 })];
    const expired = requests.filter(([, item]) => item.expiresAt <= now).map(([key]) => key);
    if (expired.length) await storage.delete(expired);
    const due = requests.filter(([, item]) => item.dueAt <= now && item.expiresAt > now)
      .sort((left, right) => left[1].dueAt - right[1].dueAt);
    const priority = due.filter(([, item]) => item.foreground && !item.served).slice(0, 2);
    const claimed = [...priority, ...due.filter(entry => !priority.includes(entry))].slice(0, 4);
    if (claimed.length) await storage.put(Object.fromEntries(claimed.map(([key, item]) =>
      [key, { ...item, served: true, dueAt: now + (item.kind === "news" ? 300_000 : 180_000) }])));
    return Response.json(claimed.map(([, item]) => item));
  }

  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const range = searchParams.get("range");
    const interval = searchParams.get("interval") ?? undefined;
    const market = pathname === "/market";
    const history = pathname === "/history";
    const hyperliquidPerpetual = pathname === "/hyperliquid-perpetual";
    const scheduled = searchParams.has("collect");
    const env = this.env;
    if (pathname === "/ingestion-requests") return this.ingestionRequests(request);
    if (pathname === "/listed-history") {
      if (equityProvider(env, id) !== "alpaca" || !interval || !listedInterval(range, interval)) {
        return new Response(null, { status: 404 });
      }
      this.listed ??= new ListedHistory(this.state.storage, env);
      if (scheduled) {
        await this.listed.collect(id, interval);
        return new Response(null, { status: 204 });
      }
      const asOf = searchParams.has("asOf") ? Number(searchParams.get("asOf")) : undefined;
      return Response.json(this.listed.read(id, range, interval, asOf));
    }
    if (pathname === "/tendies-candles") {
      this.tendies ??= new TendiesCandles(this.state);
      if (scheduled) {
        await this.tendies.collect();
        return Response.json({ collected: true });
      }
      if (!searchParams.has("peek")) this.state.waitUntil(this.tendies.collect().catch(() => {}));
      const series = this.tendies.series(range, interval);
      return series ? Response.json(series) : new Response(null, { status: 400 });
    }
    if (pathname === "/spot-bars") return this.spot(id, interval, searchParams.has("peek"));
    if (hyperliquidPerpetual && (env.HYPERLIQUID_SPOT_DATA !== "1" || !perpetualMarket(id) || !Object.hasOwn(perpetualRanges, range))) {
      return new Response(null, { status: 404 });
    }
    if (pathname === "/wire") return Response.json(await this.wire(scheduled));
    const news = pathname === "/alpaca-news";
    if (news && (!alpacaNewsEnabled(env) || !alpacaEquityIds.includes(id))) {
      return new Response(null, { status: 404 });
    }
    const options = market ? {
      ttl: () => 50_000,
      load: async previous => {
        const read = async (name, path, fallback) => {
          try {
            const response = await this.env.MARKET_COLLECTOR.getByName(name).fetch("https://market-collector/" + path);
            if (response.ok) return await response.json();
          } catch {
            // Keep the prior source snapshot available when an independent collector fails.
          }
          return fallback;
        };
        const data = await queryMarketData(this.env.MASSIVE_API_KEY,
          () => read("official-wire", "wire", previous?.wire ?? { source: "Publisher feeds", state: "unavailable", items: [] }),
          async () => {
            const [macro, releases] = await Promise.all([
              read("macro-quotes-v2", "macro-quotes", { quotes: previous?.quotes.filter(item => dailyMacroIds.includes(item.id)) ?? [] }),
              read("macro-releases-v2", "macro-releases", previous?.releases),
            ]);
            return { ...macro, releases };
          }, env);
        return reconcileQuotes(previous, { ...data, equityHistoryEnabled: Boolean(equityProvider(env)) }, Date.now());
      },
    } : history ? {
      ttl: data => data.state === "available" ? 180_000 : 60_000,
      retain: shouldRetainHistory,
      load: () => collectHistory(id, range, env, async () => {
        const daily = dailyMacroIds.includes(id);
        const name = daily ? "macro-quotes-v2" : marketCollectorName(env);
        const path = daily ? "macro-quotes" : "market?peek=1";
        const response = await this.env.MARKET_COLLECTOR.getByName(name).fetch("https://market-collector/" + path);
        return response.ok ? response.json() : undefined;
      }, interval),
    } : hyperliquidPerpetual ? {
      ttl: () => 45_000, load: () => queryPerpetual(id, range),
    } : news ? {
      ttl: () => 300_000,
      load: previous => queryAlpacaNews(id, env, Date.now(), previous).catch(error => {
        reportAlpacaFailure("news", error);
        return unavailableAlpacaNews(previous);
      }),
    } : pathname === "/macro-quotes" ? {
      ttl: () => 600_000,
      load: async previous => reconcileQuotes(previous, await queryMacroQuotes(), Date.now()),
    } : pathname === "/macro-releases" ? {
      ttl: () => 65 * 60_000,
      load: previous => queryMacroReleases(previous, Date.now(), async () => {
        const response = await this.env.MARKET_COLLECTOR.getByName("official-wire").fetch("https://market-collector/wire");
        if (!response.ok) throw new Error("Official wire snapshot unavailable");
        return response.json();
      }),
    } : pathname === "/market-cap-inputs" ? {
      ttl: () => 6 * 3_600_000, load: previous => queryMarketCapInputs(previous),
    } : pathname === "/alpha-discovery" ? {
      ttl: () => 3 * 60_000, load: previous => collectAlphaDiscovery(id, previous, { key: env.JUPITER_API_KEY }),
    } : pathname === "/alpha-stock-outlook" ? {
      ttl: reading => reading.state === "available" ? 6 * 3_600_000 : 10 * 60_000,
      load: previous => collectStockOutlook(previous),
    } : pathname === "/alpha-published-indicators" ? {
      ttl: () => 3_600_000, load: previous => collectMarketSentiment(previous, { apiKey: env.CMC_PRO_API_KEY }),
    } : {
      ttl: () => 3600_000, load: () => queryFreshCompanyValuations(),
    };
    const saved = await this.record;
    const readOnly = searchParams.has("peek");
    if (readOnly && !saved) return new Response(null, { status: 404 });
    const refreshOnRead = !readOnly && (history || news || hyperliquidPerpetual);
    if (!refreshOnRead && !scheduled && !saved) return new Response(null, { status: 503 });
    const cmcJustConfigured = pathname === "/alpha-published-indicators" && Boolean(env.CMC_PRO_API_KEY?.trim()) &&
      saved?.data?.coinMarketCap?.reason === "credential_unconfigured";
    const due = (refreshOnRead || scheduled) && (!saved || saved.expiresAt <= Date.now() || cmcJustConfigured);
    if (due && (cmcJustConfigured || Date.now() >= this.retryAt)) {
      const pending = this.refresh(options, saved);
      if (!saved) return Response.json((await pending).data);
      this.state.waitUntil(pending.catch(() => {}));
    } else if (!saved && this.pending) {
      return Response.json((await this.pending).data);
    }
    if (!saved) return new Response(null, { status: 503 });
    if (saved.expiresAt > Date.now()) return Response.json(saved.data);
    if (history || hyperliquidPerpetual) {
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
