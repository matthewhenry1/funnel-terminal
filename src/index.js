import { handleAssetResearch } from "./research/asset-research-route.js";
import { traderQueries, traderTapeInput } from "./research/traders/contract.js";
import { readTraders, scheduledTraderLane } from "./research/traders/readings.js";
import { assetRoutes, readAsset, serveAssetRead } from "./research/asset-profiles.js";
import { handleProfileGeneration, handleProfileGenerationMcp } from "./research/profile-generation-route.js";
import * as profileSchemas from "./research/profile-contract.js";
import { companyProfiles } from "./research/profiles.js";
import { alpacaConfigured, alpacaEquityIds, queryAlpacaNews, unavailableAlpacaNews } from "./market/alpaca.js";
import { articleListSnapshot } from "./market/news-discovery.js";
import { filingWire, hasCompanyNews, queryCompanyNews } from "./market/company-news.js";
import { compareWireItems } from "./market/wire-channels.js";
import { queryOverview } from "./overview/fixtures.js";
import { queryMarketData } from "./market/sources.js";
import { alphaDiscoveryInput, discoveryReading } from "./onchain/alpha-discovery.js";
import { marketSentiment } from "./market/sentiment.js";
import { marketCapForQuote } from "./market/market-cap.js";
import { perpetualRanges, queryPerpetual } from "./market/hyperliquid-perpetuals.js";
import { defaultTradeTicker, perpetualMarket, perpetualTickers, stockTokenPair } from "./market/venue-markets.js";
import { loadStockTokenQuote, tradeRequest } from "./trade/robinhood-stock-token.js";
import { handlePaperExecution } from "./trade/execution.js";
import { handleOnchainMcp, handleOnchainTrade } from "./trade/onchain-execution.js";
import { handleWalletAuth } from "./trade/wallet-auth.js";
import { handlePaperReplay } from "./agent/paper-replay.js";
import { historyRanges } from "./market/history.js";
import { instruments, liveSources, tendies } from "./market/instruments.js";
import { handleMcpRequest } from "./mcp/server.js";
import { alphaCandidatesInput, alphaEventsInput, alphaPaperHistoryInput, alphaTokenInput, alphaWalletsInput, curatedMarketsInput, poolTapeInput, launchInput } from "./mcp/contracts.js";
import { readAlphaBoard } from "./onchain/alpha-board.js";
import { emptyAlphaCandidates } from "./onchain/alpha-candidates.js";
import { handleTokenLookup } from "./onchain/token-lookup.js";
import { handlePortfolio } from "./onchain/portfolio.js";
import { emptyPoolActivity } from "./onchain/robinhood-activity.js";
import { walletLeadersReading } from "./onchain/alpha-wallet-leaders.js";
import { emptyAlphaWallets } from "./onchain/robinhood-wallet-activity.js";
import { emptyAlphaToken } from "./onchain/robinhood-research.js";
import { emptyPoolTape } from "./onchain/alpha-pool-tape.js";
import { emptyAlphaTape } from "./onchain/robinhood-tape.js";
import { curatedMarketDirectory, emptyCuratedMarket } from "./onchain/curated-markets.js";
import { queryCompanyValuationHistory, queryCompanyValuations, queryFreshCompanyValuations } from "./market/company-valuations.js";
import { collectHistory, equityProvider, marketCollectorName, shouldRetainHistory } from "./events/market-collector.js";
import { loadSpotCandles, spotCandleSeries, spotInterval, spotProvider } from "./market/spot-candles.js";
import { listedInterval, listedIntervals, listedPilotIds, listedSeriesId } from "./market/listed-history.js";
export { ProfileGeneration } from "./events/profile-generation.js";
export { MarketCollector } from "./events/market-collector.js";
export { NewsDiscoveryLog } from "./events/news-discovery-log.js";
export { FilingLog } from "./events/filing-log.js";
export { AssetProfileLog } from "./events/asset-profile-log.js";
export { AlphaCollector } from "./events/alpha-collector.js";
export { PaperExecutor } from "./events/paper-executor.js";
export { OnchainTradeIntents } from "./trade/onchain-execution.js";
export { WalletAuth } from "./trade/wallet-auth.js";
export { PaperReplayAgent } from "./agent/paper-replay.js";
const instrumentUnits = new Map([...instruments, tendies].map(item => [item.id, item.unit]));
const marketCapCollector = "market-cap-inputs-v2";
const privateInstrumentIds = new Set(queryCompanyValuations().valuations
  .filter(record => !record.symbol).map(record => record.companyId));

async function alphaRead(env, path, args = {}) {
  if (path === "candidates" && env.ALPHA_BOARD) return readAlphaBoard(env.ALPHA_BOARD, args.limit);
  if (env.ALPHA_COLLECTOR) {
    try {
      const response = await env.ALPHA_COLLECTOR.getByName("robinhood:launches:v1").fetch("https://alpha/" + path,
        { method: "POST", body: JSON.stringify(args) });
      if (response.ok) return await response.json();
    } catch {
      // Existing market routes remain available if the Alpha collector fails.
    }
  }
  if (path === "activity") return emptyPoolActivity("chain_activity_feed_not_connected");
  if (path === "candidates") return emptyAlphaCandidates("chain_activity_feed_not_connected", args.limit);
  if (path === "paper-history") return { state: "unavailable", quoteUnit: "ETH",
    basis: "same_pool_quote_before_transaction_costs", nextBefore: null, rows: [] };
  if (path === "wallet-leaders") return walletLeadersReading({ reason: "chain_activity_feed_not_connected" });
  if (path === "wallets") return emptyAlphaWallets(args, "chain_activity_feed_not_connected");
  if (path === "token") return emptyAlphaToken(args.id, "chain_activity_feed_not_connected");
  if (path === "tape" || path === "tape-cache") return emptyAlphaTape(args.id, "chain_activity_feed_not_connected");
  if (path === "pool-tape" || path === "pool-tape-live") return emptyPoolTape(args.id, "pool_tape_not_connected");
  if (path === "markets" || path === "market-live") {
    return curatedMarketDirectory(args.id, market => emptyCuratedMarket(market, "market_collector_unavailable"));
  }
  return path === "events" ? { state: "unavailable", head: 0, earliestCursor: 0, nextCursor: args.after ?? 0, hasMore: false, events: [] } :
    { chain: tendies.chain, state: "unavailable", launches: [], reason: "chain_launch_feed_not_connected" };
}

async function filingLog(env, path, body) {
  const log = env.FILING_LOG.getByName("sec-filings-v1");
  const response = await log.fetch("https://filing-log/" + path, {
    method: "POST", body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Filing log unavailable");
  return response.json();
}

function collector(env, name, path) {
  return env.MARKET_COLLECTOR.getByName(name).fetch(new URL(path, "https://market-collector/").href);
}

function registerIngestion(context, env, request) {
  if (!context || !env.MARKET_COLLECTOR) return;
  const registry = env.MARKET_COLLECTOR.getByName("ingestion-requests");
  context.waitUntil(registry.fetch("https://market-collector/ingestion-requests", {
    method: "POST", body: JSON.stringify(request),
  }).catch(() => {}));
}

function listedHistoryRequest(env, id, range, interval, { collect = false, asOf } = {}) {
  const query = new URLSearchParams({ id, range, interval });
  if (collect) query.set("collect", "1");
  if (asOf !== undefined) query.set("asOf", String(asOf));
  return collector(env, "listed-history:" + listedSeriesId(id, interval), "listed-history?" + query);
}

function readCollectedAlpha(env, name, query = "peek=1") {
  return env.MARKET_COLLECTOR ? collector(env, name, name.split(":")[0] + "?" + query)
    .then(response => response.ok ? response.json() : null).catch(() => null) : null;
}

async function readAlphaSentiment(env) {
  const [snapshot, stockOutlook] = await Promise.all([
    readCollectedAlpha(env, "alpha-published-indicators"),
    readCollectedAlpha(env, "alpha-stock-outlook"),
  ]);
  return marketSentiment(snapshot, { stockOutlook, cmcConfigured: Boolean(env.CMC_PRO_API_KEY?.trim()) });
}

async function readAlphaDiscovery(env, { mode }) {
  return discoveryReading(mode, await readCollectedAlpha(env, "alpha-discovery:" + mode, "peek=1&id=" + mode));
}

async function collectPilotHistory(env) {
  if (!alpacaConfigured(env)) return;
  const series = Object.entries(listedIntervals);
  for (const [range, interval] of series) {
    const ids = range === "1W" ? alpacaEquityIds : listedPilotIds;
    const results = await Promise.all(ids.map(id => listedHistoryRequest(env, id, range, interval, { collect: true })));
    if (results.some(response => !response.ok)) throw new Error("A listed history collector failed.");
  }
}

async function collectRequestedData(env) {
  const response = await collector(env, "ingestion-requests", "ingestion-requests");
  if (!response.ok) return response;
  const requests = await response.json();
  for (const { kind, id, range, interval } of requests) {
    try {
      if (kind === "news") await alpacaWire(env, id);
      else if (kind === "listed") await listedHistoryRequest(env, id, range, interval, { collect: true });
      else if (kind === "perpetual") await perpetualHistory(env, id, range);
      else {
        const url = new URL("https://terminal.internal/api/history");
        url.search = new URLSearchParams({ id, range });
        if (interval) url.searchParams.set("interval", interval);
        await marketHistory(new Request(url), undefined, url.searchParams, env);
      }
    } catch {
      // Each series keeps its last good snapshot and has its own retry delay.
    }
  }
  return response;
}

function marketDataKey(request, env) {
  return new Request(new URL("/internal-cache/market-v21/" + Boolean(equityProvider(env)), request.url));
}

async function readMarketCache(cache, key) {
  const cached = await cache?.match(key).catch(() => undefined);
  return cached && Number(cached.headers.get("X-Market-Cache-Until")) > Date.now() ? cached : undefined;
}

async function alpacaWire(env, id, readOnly) {
  try {
    if (!env.MARKET_COLLECTOR) return readOnly ? unavailableAlpacaNews() : await queryAlpacaNews(id, env);
    const response = await collector(env, "personal-alpaca-news:" + id, "alpaca-news?id=" + id + (readOnly ? "&peek=1" : ""));
    if (response.ok) return await response.json();
  } catch {
    // A reporting outage should not take down the other Wire sources.
  }
  return unavailableAlpacaNews();
}

function mergeWire(primary, supplemental, id) {
  const items = [...primary.items, ...supplemental.items.filter(item => !id || item.instruments.includes(id))]
    .sort(compareWireItems);
  const timestamps = [primary.retrievedAt, supplemental.retrievedAt].filter(Number.isFinite);
  const state = primary.state === supplemental.state ? primary.state : "partial";
  return { ...primary, items, sources: [...(primary.sources ?? []), ...supplemental.sources],
    state, retrievedAt: timestamps.length ? Math.max(...timestamps) : null };
}

async function articleDiscovery(env, collect = false, seed = false) {
  try {
    const log = env.NEWS_DISCOVERY.getByName("article-list");
    const response = await log.fetch("https://news-discovery/articles" + (collect ? "?collect=1" : "") + (seed ? "&seed=1" : ""));
    if (response.ok) return await response.json();
  } catch {
    // The rest of the Wire stays available when discovery fails.
  }
  return articleListSnapshot();
}

async function marketData(request, context, env, readOnly = false) {
  const [response, discovery, capInputs] = await Promise.all([
    marketSnapshot(request, context, env, readOnly).catch(() => new Response(null, { status: 503 })),
    env.NEWS_DISCOVERY ? articleDiscovery(env, !readOnly) : null,
    env.MARKET_COLLECTOR ? collector(env, marketCapCollector, "market-cap-inputs?peek=1")
      .then(result => result.ok ? result.json() : null).catch(() => null) : null,
  ]);
  const markets = {
    spotHistoryIds: ["BTC", "ETH", "SOL", "HYPE"].filter(id => spotProvider(env, id)),
    perpetualTickers: env.HYPERLIQUID_SPOT_DATA === "1" ? perpetualTickers : [],
    alpacaHistoryIds: alpacaConfigured(env) ? alpacaEquityIds : [],
  };
  if (!response.ok) {
    const official = await storedMarketWire(env);
    return Response.json({ ...markets, quotes: [], quoteState: response.status === 404 ? "pending_collection" : "unavailable",
      wire: discovery ? mergeWire(official, discovery) : official }, { status: response.status });
  }
  const data = await response.json();
  const stored = data.wire?.items?.length ? null : await storedMarketWire(env);
  const official = stored?.items.length ? stored : data.wire ?? stored ?? emptyWire();
  const now = Date.now();
  return Response.json({ ...data, ...markets, krakenSpot: spotProvider(env, "BTC") === "kraken",
    quotes: data.quotes.map(quote => {
      const reading = quote.unit != null ? quote : { ...quote, unit: instrumentUnits.get(quote.id) };
      const marketCap = marketCapForQuote(reading, capInputs, now);
      return marketCap ? { ...reading, marketCap } : reading;
    }),
    wire: discovery ? mergeWire(official, discovery) : official });
}

async function storedMarketWire(env) {
  if (!env.MARKET_COLLECTOR) return emptyWire();
  try {
    const response = await collector(env, "official-wire", "wire");
    if (response.ok) {
      const snapshot = await response.json();
      if (Array.isArray(snapshot?.items)) return snapshot;
    }
  } catch {
    // An unavailable publisher should not block the quote snapshot.
  }
  return emptyWire();
}

async function marketSnapshot(request, context, env, readOnly) {
  if (env?.MARKET_COLLECTOR) {
    const [response, filings] = await Promise.all([
      collector(env, marketCollectorName(env), "market?peek=1"),
      env.FILING_LOG ? filingLog(env, "read", { mode: "snapshot", limit: 100 }).then(snapshot => filingWire(snapshot, {
        materialOnly: true,
      })).catch(() => null) : null,
    ]);
    if (!response.ok || !filings) return response;
    const data = await response.json();
    data.wire.sources.push(...filings.sources);
    // Keep low-frequency results visible without letting filing backfills dominate the timeline.
    data.wire.items = [...data.wire.items, ...filings.items.slice(0, 10)].sort(compareWireItems);
    data.wire.state = data.wire.state === "unavailable" && filings.items.length ? "partial" : data.wire.state;
    return Response.json(data);
  }
  const cache = alpacaConfigured(env) ? undefined : globalThis.caches?.default;
  const key = marketDataKey(request, env);
  const cached = await readMarketCache(cache, key);
  if (cached) return cached;
  if (readOnly) return Response.json({ simulated: false, quotes: [], wire: emptyWire() });

  const data = { ...await queryMarketData(env?.MASSIVE_API_KEY, undefined, undefined, env), equityHistoryEnabled: Boolean(equityProvider(env)) };
  const upstreamFailure = data.wire.state === "unavailable" ||
    data.quotes.some(quote => quote.state === "unavailable");
  const partialTendies = data.quotes.some(quote => quote.id === "TENDIES" &&
    quote.state === "available" && quote.change == null);
  const partialBenchmarks = data.quotes.some(quote => (quote.id === "SPY" || quote.id === "QQQ") &&
    quote.state === "available" && quote.points.length < 2);
  const ttl = partialTendies || partialBenchmarks ? 15 : 60;
  const response = Response.json(data, { headers: {
    "Cache-Control": upstreamFailure ? "no-store" : `public, max-age=${ttl}`,
    "X-Market-Cache-Until": String(Date.now() + ttl * 1000),
  } });
  if (cache && context && !upstreamFailure) context.waitUntil(cache.put(key, response.clone()));
  return response;
}

function perpetualHistory(env, id, range, readOnly = false) {
  const market = perpetualMarket(id);
  if (!market || !Object.hasOwn(perpetualRanges, range)) return new Response(null, { status: 404 });
  if (env.MARKET_COLLECTOR) {
    const query = new URLSearchParams({ id, range, ...(readOnly && { peek: "1" }) });
    return collector(env, "hyperliquid:" + market.coin + ":" + range, "hyperliquid-perpetual?" + query);
  }
  if (readOnly) return new Response(null, { status: 404 });
  return queryPerpetual(id, range).then(data => Response.json(data));
}

function unavailableHistory(id, range) {
  return Response.json({
    id, range, kind: null, source: null, state: "unavailable", points: [],
    unit: id === tendies.id ? "WETH" : instruments.find(item => item.id === id)?.unit ?? null,
    coverage: { requestedFrom: null, requestedTo: Date.now(), observedFrom: null, observedTo: null },
    emptyReason: "history_not_collected",
  });
}

async function marketHistory(request, context, params, env, readOnly = false) {
  const id = params.get("id") ?? "";
  const range = params.get("range") ?? "";
  const providerEquity = equityProvider(env, id);
  const requested = params.get("interval");
  const providerSpot = range === "ALL" && !requested ? null : spotProvider(env, id);
  if ((!Object.hasOwn(liveSources, id) && !providerEquity) || !Object.hasOwn(historyRanges, range)) {
    return Response.json({ error: "A supported instrument and a range of 1D, 1W, 1M, or ALL are required" }, { status: 400 });
  }

  const asOfParam = params.get("asOf");
  const asOf = asOfParam === null ? undefined : Number(asOfParam);
  if (asOf !== undefined && (!/^\d{1,16}$/.test(asOfParam) || !Number.isSafeInteger(asOf) || asOf > Date.now())) {
    return Response.json({ error: "asOf must be a past or current Unix millisecond timestamp" }, { status: 400 });
  }
  const resolution = providerEquity === "alpaca" && listedInterval(range, requested);
  if (env.MARKET_COLLECTOR && resolution) {
    if (asOf === undefined && resolution !== listedIntervals["1W"] && !listedPilotIds.includes(id)) {
      registerIngestion(context, env, { kind: "listed", id, range: "1M", interval: resolution,
        foreground: !readOnly && params.get("chart") === "1" });
    }
    return listedHistoryRequest(env, id, range, resolution, { asOf });
  }
  if (asOf !== undefined) {
    return Response.json({ ...await unavailableHistory(id, range).json(), emptyReason: "as_of_not_supported" });
  }
  if (readOnly && (providerEquity || providerSpot || !requested)) {
    registerIngestion(context, env, { kind: "history", id, range, interval: requested });
  }
  if (id === tendies.id && env.MARKET_COLLECTOR) {
    const query = new URLSearchParams({ range });
    if (requested) query.set("interval", requested);
    if (readOnly) query.set("peek", "1");
    const response = await collector(env, "tendies-trades", "tendies-candles?" + query);
    if (response.ok) {
      const series = await response.json();
      if (series.candles?.length || requested) return Response.json(series);
    } else if (requested) return unavailableHistory(id, range);
  }
  const spotResolution = providerSpot && spotInterval(range, requested);
  if (spotResolution) {
    let snapshot;
    if (env.MARKET_COLLECTOR) {
      const query = new URLSearchParams({ id, interval: spotResolution });
      if (readOnly) query.set("peek", "1");
      const response = await collector(env, "spot:" + providerSpot, "spot-bars?" + query);
      if (response.ok) snapshot = await response.json();
    } else if (!readOnly) {
      snapshot = await loadSpotCandles(providerSpot, id, spotResolution).catch(() => undefined);
    }
    if (snapshot?.candles?.length || requested) {
      return Response.json(spotCandleSeries(snapshot ?? {}, providerSpot, id, range, spotResolution));
    }
  } else if (providerSpot && requested) {
    return unavailableHistory(id, range);
  }

  const interval = providerEquity && ["1m", "5m", "30m", "1h", "1d", "1mo"].includes(requested)
    ? params.get("interval") : null;
  if (env?.MARKET_COLLECTOR) {
    const group = [id, range, interval ?? "default", providerEquity].join(":");
    const query = new URLSearchParams({ id, range });
    if (interval) query.set("interval", interval);
    if (readOnly) query.set("peek", "1");
    const response = await collector(env, "history:" + group, "history?" + query);
    return readOnly && !response.ok ? unavailableHistory(id, range) : response;
  }

  const cache = alpacaConfigured(env) ? undefined : globalThis.caches?.default;
  const key = new Request(new URL(`/api/history?id=${id}&range=${range}&schema=8&equities=${Boolean(providerEquity)}&interval=${interval ?? "default"}`, request.url));
  const cached = await cache?.match(key).catch(() => undefined);
  const saved = cached ? await cached.json() : null;
  if (readOnly) return saved ? Response.json(saved.history) : unavailableHistory(id, range);

  async function refresh() {
    const history = await collectHistory(id, range, env, async () =>
      (await readMarketCache(cache, marketDataKey(request, env)))?.json(), interval ?? undefined);
    if (shouldRetainHistory(saved?.history, history)) return history;
    if (cache && context && history.points.length && !history.retainedAt) {
      await cache.put(key, Response.json({ history, savedAt: Date.now() }, {
        headers: { "Cache-Control": "public, max-age=604800" },
      })).catch(() => {});
    }
    return history;
  }

  if (saved) {
    const freshFor = saved.history.state === "available" ? 180 : 45;
    const remaining = freshFor - Math.floor((Date.now() - saved.savedAt) / 1000);
    if (remaining > 0) {
      return Response.json(saved.history, { headers: { "Cache-Control": `public, max-age=${remaining}` } });
    }
    if (context) context.waitUntil(refresh().catch(() => {}));
    return Response.json({ ...saved.history, retainedAt: saved.savedAt }, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  const history = await refresh();
  const maxAge = history.retainedAt ? 0 : history.state === "available" ? 180 : history.state === "partial" ? 45 : 0;
  return Response.json(history, { headers: {
    "Cache-Control": maxAge ? `public, max-age=${maxAge}` : "no-store",
  } });
}

function emptyWire() {
  return { source: "Terminal", state: "unavailable", retrievedAt: null, sources: [], items: [] };
}

async function companyNews(request, context, id, env, readOnly = false) {
  if (!alpacaConfigured(env) || !alpacaEquityIds.includes(id)) return companyFilings(request, context, id, env, readOnly);
  if (readOnly) registerIngestion(context, env, { kind: "news", id });
  const [response, news] = await Promise.all([
    hasCompanyNews(id) ? companyFilings(request, context, id, env, readOnly) : null,
    alpacaWire(env, id, readOnly),
  ]);
  if (!response?.ok) return Response.json({ ...news, items: news.items.filter(item => item.instruments.includes(id)) });
  return Response.json(mergeWire(await response.json(), news, id));
}

async function companyFilings(request, context, id, env, readOnly) {
  if (!hasCompanyNews(id)) return Response.json({ error: "Unsupported company" }, { status: 400 });
  if (env?.FILING_LOG) {
    try {
      const result = await filingLog(env, "read", { mode: "snapshot", ids: [id], limit: 30 });
      return Response.json(filingWire(result));
    } catch {
      return Response.json({ source: "SEC EDGAR", state: "unavailable", retrievedAt: null, sources: [], items: [] });
    }
  }
  const cache = alpacaConfigured(env) ? undefined : globalThis.caches?.default;
  if (env?.MARKET_COLLECTOR) {
    return Response.json({ source: "SEC EDGAR", state: "unavailable", retrievedAt: null, sources: [], items: [] });
  }
  const key = new Request(new URL("/api/company-news?id=" + id, request.url));
  const cached = await cache?.match(key).catch(() => undefined);
  if (cached) return cached;
  if (readOnly) return Response.json(emptyWire());
  const data = await queryCompanyNews(id);
  const response = Response.json(data, { headers: {
    "Cache-Control": data.state === "available" ? "public, max-age=300" : "no-store",
  } });
  if (cache && context && data.state === "available") context.waitUntil(cache.put(key, response.clone()));
  return response;
}

async function companyValuations(request, context, companyId, env, readOnly = false) {
  const filter = companyId ?? "";
  if (filter && !["anthropic", "openai", "stripe"].includes(filter)) {
    return Response.json({ valuations: [], valuationHistory: [], sharePrices: [], sharePriceHistory: [] });
  }
  if (env?.MARKET_COLLECTOR) {
    const response = await collector(env, "company-valuations", readOnly ? "company-valuations?peek=1" : "company-valuations").catch(() => null);
    if (!response?.ok) return Response.json(queryCompanyValuations(companyId));
    const { valuations, sharePrices, sharePriceHistory } = await response.json();
    return Response.json({
      valuations: filter ? valuations.filter(item => item.companyId === filter) : valuations,
      sharePrices: filter ? sharePrices.filter(item => item.companyId === filter) : sharePrices,
      sharePriceHistory: filter ? sharePriceHistory.filter(item => item.companyId === filter) : sharePriceHistory,
      valuationHistory: queryCompanyValuationHistory(companyId),
    });
  }
  const key = new Request(new URL("/api/company-valuations?schema=5&company=" + filter, request.url));
  const cache = alpacaConfigured(env) ? undefined : globalThis.caches?.default;
  const saved = await cache?.match(key).catch(() => undefined);
  if (saved) return saved;
  if (readOnly) return Response.json(queryCompanyValuations(companyId));
  const data = await queryFreshCompanyValuations(companyId);
  const response = Response.json(data, { headers: { "Cache-Control": "public, max-age=3600" } });
  if (cache && context) context.waitUntil(cache.put(key, response.clone()));
  return response;
}

export default {
  async scheduled(controller, env) {
    // Stagger the two discovery reads to stay well below Jupiter's shared keyless limit.
    const scheduledMinute = Math.floor((controller?.scheduledTime ?? Date.now()) / 60_000);
    const discoveryMode = scheduledMinute % 2 ? "recent" : "trending";
    const traderLane = scheduledTraderLane(env, scheduledMinute);
    const tasks = {
      filings: env.FILING_LOG ? filingLog(env, "collect") : null,
      alphaTraders: traderLane ? env.ALPHA_COLLECTOR.getByName("robinhood:launches:v1")
        .fetch("https://alpha/collect-traders?lane=" + traderLane, { method: "POST" }) : null,
      discovery: env.NEWS_DISCOVERY ? articleDiscovery(env, true, true) : null,
      alpha: env.ALPHA_COLLECTOR ? env.ALPHA_COLLECTOR.getByName("robinhood:launches:v1")
        .fetch("https://alpha/collect", { method: "POST" }) : null,
      alphaWalletLeaders: env.ALPHA_COLLECTOR && scheduledMinute % 30 === 5 ? env.ALPHA_COLLECTOR.getByName("robinhood:launches:v1")
        .fetch("https://alpha/collect-wallet-leaders", { method: "POST" }) : null,
      alphaPoolSnapshots: env.ALPHA_COLLECTOR ? env.ALPHA_COLLECTOR.getByName("robinhood:launches:v1")
        .fetch("https://alpha/collect-pool-snapshots", { method: "POST" }) : null,
      alphaMarkets: env.ALPHA_COLLECTOR ? env.ALPHA_COLLECTOR.getByName("robinhood:launches:v1")
        .fetch("https://alpha/collect-markets", { method: "POST" }) : null,
      alphaPoolTape: env.ALPHA_COLLECTOR ? env.ALPHA_COLLECTOR.getByName("robinhood:launches:v1")
        .fetch("https://alpha/collect-pool-tape", { method: "POST" }) : null,
      alphaPaperQuotes: env.ALPHA_COLLECTOR ? env.ALPHA_COLLECTOR.getByName("robinhood:launches:v1")
        .fetch("https://alpha/collect-paper-quotes", { method: "POST" }) : null,
      ...(!env.MARKET_COLLECTOR ? {} : {
        market: collector(env, marketCollectorName(env), "market?collect=1"),
        wire: collector(env, "official-wire", "wire?collect=1"),
        macroQuotes: collector(env, "macro-quotes-v2", "macro-quotes?collect=1"),
        macroReleases: collector(env, "macro-releases-v2", "macro-releases?collect=1"),
        valuations: collector(env, "company-valuations", "company-valuations?collect=1"),
        marketCaps: collector(env, marketCapCollector, "market-cap-inputs?collect=1"),
        tendies: collector(env, "tendies-trades", "tendies-candles?collect=1"),
        listedHistory: collectPilotHistory(env),
        requestedData: collectRequestedData(env),
        alphaSentiment: collector(env, "alpha-published-indicators", "alpha-published-indicators?collect=1"),
        alphaStockOutlook: collector(env, "alpha-stock-outlook", "alpha-stock-outlook?collect=1"),
        alphaDiscovery: collector(env, "alpha-discovery:" + discoveryMode, "alpha-discovery?collect=1&id=" + discoveryMode),
      }),
    };
    const [filings, ...other] = await Promise.allSettled(Object.values(tasks));
    if (filings.status === "rejected" || filings.value?.coverage.some(source => source.state === "unavailable")) {
      throw new Error("An SEC issuer submissions request failed. See MCP filing coverage.");
    }
    const names = Object.keys(tasks).slice(1);
    const failed = names.filter((_, index) => {
      const result = other[index];
      return result.status === "rejected" || result.value?.ok === false;
    });
    if (failed.length) {
      throw new Error("Scheduled collectors failed (" + failed.join(", ") + ")");
    }
  },
  fetch: serve,
};

function serve(request, env = {}, context) {
  const url = new URL(request.url);
  const { pathname, searchParams } = url;
  const assetRoute = Object.keys(assetRoutes).find(key => assetRoutes[key].path === pathname);
  if (assetRoute) return serveAssetRead(request, assetRoute, env);
  if (pathname === "/api/trade/onchain") return handleOnchainTrade(request, env);
  if (pathname === "/api/token-lookup") return handleTokenLookup(request);
  if (pathname === "/api/portfolio") return handlePortfolio(request);
  if (pathname === "/api/trade/auth/challenge" || pathname === "/api/trade/auth/exchange") return handleWalletAuth(request, env);
  if (pathname === "/api/research/asset-profile-generation") return handleAssetResearch(request, env);
  if (pathname === "/api/company-profile-generation") return handleProfileGeneration(request, env);
  if (pathname === "/mcp/research") return handleProfileGenerationMcp(request, env);
  if (pathname === "/mcp/trade") return handleOnchainMcp(request, env);
  if (pathname === "/api/trade/paper" || pathname === "/mcp/execution") return handlePaperExecution(request, env);
  if (pathname === "/api/trade/paper-runs") return handlePaperReplay(request, env);
  if (pathname === "/mcp") {
    return handleMcpRequest(request, {
      perpetualMarkets: env.HYPERLIQUID_SPOT_DATA === "1" ? perpetualTickers.map(perpetualMarket) : [],
      perpetualHistory: async market => {
        registerIngestion(context, env, { kind: "perpetual", id: market.ticker, range: "1W" });
        const response = await perpetualHistory(env, market.ticker, "1W", true);
        if (response.ok) return response.json();
        return { id: market.ticker, market: market.coin, kind: "perpetual", range: "1W", state: "unavailable",
          emptyReason: "pending_collection", quote: null, book: null, candles: [] };
      },
      alphaLaunches: args => alphaRead(env, "launches", args),
      alphaSentiment: () => readAlphaSentiment(env),
      assetResearch: (kind, args) => readAsset(kind, args, env),
      alphaDiscovery: args => readAlphaDiscovery(env, args),
      alphaActivity: env.ALPHA_COLLECTOR ? () => alphaRead(env, "activity") : undefined,
      alphaCandidates: args => alphaRead(env, "candidates", args),
      alphaPaperHistory: args => alphaRead(env, "paper-history", args),
      alphaWallets: args => alphaRead(env, "wallets", args),
      traders: (kind, args) => readTraders(env, kind, args),
      alphaWalletLeaders: () => alphaRead(env, "wallet-leaders"),
      alphaEvents: env.ALPHA_COLLECTOR ? args => alphaRead(env, "events", args) : undefined,
      alphaToken: env.ALPHA_COLLECTOR ? args => alphaRead(env, "token", args) : undefined,
      alphaTape: env.ALPHA_COLLECTOR ? args => alphaRead(env, "tape-cache", args) : undefined,
      alphaMarkets: env.ALPHA_COLLECTOR ? args => alphaRead(env, "markets", args) : undefined,
      alphaPoolTape: env.ALPHA_COLLECTOR ? args => alphaRead(env, "pool-tape", args) : undefined,
      filingLog: env.FILING_LOG ? args => filingLog(env, "read", args) : undefined,
      marketData: async () => {
        const response = await marketData(request, context, env, true);
        const data = await response.json();
        if (!response.ok) return { simulated: false, quotes: [], wire: data.wire ?? emptyWire() };
        return data;
      },
      marketHistory: async (id, range, asOf) => (await marketHistory(request, context,
        new URLSearchParams({ id, range, ...(asOf !== undefined && { asOf }) }), env, true)).json(),
      companyValuations: async id => (await companyValuations(request, context, id, env, true)).json(),
      equityProviderEnabled: Boolean(equityProvider(env)),
      alpacaConfigured: alpacaConfigured(env),
      candleFeedConnected: id => Boolean(equityProvider(env, id) || spotProvider(env, id) || (id === tendies.id && env.MARKET_COLLECTOR)),
      defaultSpotInterval: (id, range) => spotProvider(env, id) ? spotInterval(range) : null,
      equityCandles: (id, range, interval, asOf) => {
        if (!["1m", "5m", "30m", "1h", "1d", "1mo"].includes(interval)) return {};
        return marketHistory(request, context, new URLSearchParams({ id, range, interval, ...(asOf !== undefined && { asOf }) }), env, true)
          .then(response => response.json()).catch(() => ({}));
      },
      articleDiscovery: env.NEWS_DISCOVERY ? () => articleDiscovery(env) : undefined,
      companyNews: async id => (await companyNews(request, context, id, env, true)).json(),
    });
  }
  const legacyPerpetual = pathname === "/api/hyperliquid/ant";
  const legacyQuote = pathname === "/api/trade/ant-quote";
  const tradeQuote = pathname === "/api/trade/quote" || legacyQuote;
  if (pathname === "/api/hyperliquid/perpetual" || legacyPerpetual || tradeQuote) {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const headers = { "Cache-Control": "no-store" };
    const id = legacyPerpetual || legacyQuote ? defaultTradeTicker : searchParams.get("id");
    if (tradeQuote) {
      if (!stockTokenPair(id)) return Response.json({ error: "invalid_pair" }, { status: 404, headers });
      const fields = new URLSearchParams(searchParams);
      fields.delete("id");
      const args = tradeRequest.safeParse(Object.fromEntries(fields));
      if (!args.success) return Response.json({ error: "invalid_amount" }, { status: 400, headers });
      return loadStockTokenQuote(id, args.data).then(data => Response.json(data, { headers }), error => {
        const reason = error.message === "exit_unavailable" ? "exit_unavailable" : "service_unavailable";
        console.warn("Stock token quote unavailable", id, error.message);
        return Response.json({ error: reason }, { status: 503, headers });
      });
    }
    if (env.HYPERLIQUID_SPOT_DATA !== "1" || !perpetualMarket(id)) return new Response(null, { status: 404 });
    const range = searchParams.get("range") ?? "1W";
    if (!Object.hasOwn(perpetualRanges, range)) return Response.json({ error: "Use 1D, 1W or 1M" }, { status: 400, headers });
    return perpetualHistory(env, id, range).then(response => {
      if (!response.ok) throw new Error("Hyperliquid unavailable");
      headers["Content-Type"] = "application/json";
      return new Response(response.body, { headers });
    }).catch(() => Response.json({ error: "Hyperliquid perpetual unavailable" }, { status: 503, headers }));
  }
  if (["/api/company-profiles", "/api/company-profile", "/api/company-profile-history", "/api/company-exposures"].includes(pathname)) {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const [schema, read] = pathname === "/api/company-profiles" ? [profileSchemas.listProfilesInput, companyProfiles.list] :
      pathname === "/api/company-profile" ? [profileSchemas.getProfileInput, companyProfiles.get] :
      pathname === "/api/company-profile-history" ? [profileSchemas.profileHistoryInput, companyProfiles.history] :
        [profileSchemas.searchExposuresInput, companyProfiles.search];
    const fields = Object.fromEntries(searchParams);
    for (const key of ["asOf", "before", "limit"]) {
      if (/^\d+$/.test(fields[key] ?? "")) fields[key] = Number(fields[key]);
    }
    const parsed = schema.safeParse(fields);
    if (!parsed.success || searchParams.size !== Object.keys(fields).length) {
      return Response.json({ error: "invalid_company_profile_query" }, { status: 400 });
    }
    return Response.json(read(parsed.data), { headers: { "Cache-Control": "no-store" } });
  }
  if (pathname.startsWith("/api/alpha/traders/")) {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const kind = pathname.slice("/api/alpha/traders/".length);
    const schemaKind = kind === "board" ? "top" : kind;
    const definition = kind === "tape" ? { input: traderTapeInput } : kind === "detail" ? traderQueries.positions :
      Object.hasOwn(traderQueries, schemaKind) ? traderQueries[schemaKind] : null;
    if (!definition) return Response.json({ error: "Trader view not found" }, { status: 404 });
    const query = Object.fromEntries(searchParams);
    if (/^\d{1,2}$/.test(query.limit ?? "")) query.limit = Number(query.limit);
    const parsed = definition.input.safeParse(query);
    if (!parsed.success || Object.keys(query).length !== searchParams.size) {
      return Response.json({ error: "Invalid trader query" }, { status: 400 });
    }
    return readTraders(env, kind, parsed.data).then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  if (pathname === "/api/alpha/discovery") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const parsed = alphaDiscoveryInput.safeParse(Object.fromEntries(searchParams));
    if (!parsed.success || searchParams.size !== 1) return Response.json({ error: "Invalid Alpha query" }, { status: 400 });
    return readAlphaDiscovery(env, parsed.data).then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  if (pathname === "/api/alpha/sentiment") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    if (searchParams.size) return Response.json({ error: "Invalid Alpha query" }, { status: 400 });
    return readAlphaSentiment(env).then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  if (pathname === "/api/alpha/activity") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    if (searchParams.size) return Response.json({ error: "Invalid Alpha query" }, { status: 400 });
    return alphaRead(env, "activity").then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  if (pathname === "/api/alpha/candidates") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const query = Object.fromEntries(searchParams);
    if (/^\d{1,2}$/.test(query.limit ?? "")) query.limit = Number(query.limit);
    const parsed = alphaCandidatesInput.safeParse(query);
    if (!parsed.success || searchParams.size > 1) return Response.json({ error: "Invalid Alpha query" }, { status: 400 });
    return alphaRead(env, "candidates", parsed.data).then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  if (pathname === "/api/alpha/paper-history") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const query = Object.fromEntries(searchParams);
    for (const key of ["before", "limit"]) {
      if (/^\d{1,16}$/.test(query[key] ?? "")) query[key] = Number(query[key]);
    }
    const parsed = alphaPaperHistoryInput.safeParse(query);
    if (!parsed.success || searchParams.size !== Object.keys(query).length) {
      return Response.json({ error: "Invalid Alpha query" }, { status: 400 });
    }
    return alphaRead(env, "paper-history", parsed.data).then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  if (pathname === "/api/alpha/wallet-leaders") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    if (searchParams.size) return Response.json({ error: "Invalid Alpha query" }, { status: 400 });
    return alphaRead(env, "wallet-leaders").then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  if (pathname === "/api/alpha/wallets") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const parsed = alphaWalletsInput.safeParse(Object.fromEntries(searchParams));
    if (!parsed.success || searchParams.size !== Object.keys(parsed.data).length) {
      return Response.json({ error: "Invalid Alpha query" }, { status: 400 });
    }
    return alphaRead(env, "wallets", parsed.data).then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  if (pathname === "/api/alpha/token" || pathname === "/api/alpha/tape") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const parsed = alphaTokenInput.safeParse(Object.fromEntries(searchParams));
    if (!parsed.success || searchParams.size !== 1) return Response.json({ error: "Invalid Alpha query" }, { status: 400 });
    const path = pathname.endsWith("/tape") ? "tape" : "token";
    return alphaRead(env, path, parsed.data).then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  if (pathname === "/api/alpha/pool-tape" || pathname === "/api/alpha/pool-tape-live") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const parsed = poolTapeInput.safeParse(Object.fromEntries(searchParams));
    if (searchParams.size !== 1 || !parsed.success) return Response.json({ error: "Invalid Alpha query" }, { status: 400 });
    const path = pathname.endsWith("-live") ? "pool-tape-live" : "pool-tape";
    return alphaRead(env, path, parsed.data).then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  if (pathname === "/api/alpha/markets" || pathname === "/api/alpha/market-live") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const parsed = curatedMarketsInput.safeParse(Object.fromEntries(searchParams));
    const path = pathname.endsWith("market-live") ? "market-live" : "markets";
    if (!parsed.success || searchParams.size > 1 || (path === "market-live" && !parsed.data.id)) {
      return Response.json({ error: "Invalid Alpha query" }, { status: 400 });
    }
    return alphaRead(env, path, parsed.data).then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  if (pathname === "/api/alpha/launches" || pathname === "/api/alpha/events") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const path = pathname.endsWith("/events") ? "events" : "launches";
    const query = Object.fromEntries(searchParams);
    for (const key of ["after", "limit", "since", "until"]) {
      if (/^\d{1,16}$/.test(query[key] ?? "")) query[key] = Number(query[key]);
    }
    if (path === "events") {
      for (const key of ["includeSignals", "includeTraders"]) {
        if (["true", "false"].includes(query[key])) query[key] = query[key] === "true";
      }
    }
    if (path === "launches" && ["true", "false"].includes(query.includeMarketSnapshots)) {
      query.includeMarketSnapshots = query.includeMarketSnapshots === "true";
    }
    const parsed = (path === "events" ? alphaEventsInput : launchInput).safeParse(query);
    if (!parsed.success || Object.keys(query).length !== searchParams.size) {
      return Response.json({ error: "Invalid Alpha query" }, { status: 400 });
    }
    return alphaRead(env, path, parsed.data).then(data => Response.json(data, { headers: { "Cache-Control": "no-store" } }));
  }
  const marketRoute = /^\/markets(?:\/([\w-]{1,40}))?\/?$/.exec(pathname);
  const marketId = marketRoute?.[1];
  const tradeRoute = /^\/trade(?:\/([\w-]{1,40}))?\/?$/.exec(pathname);
  const alphaRoute = /^\/alpha(?:\/(4663:0x[0-9a-f]{40}))?\/?$/.test(pathname);
  const shell = pathname === "/" || (tradeRoute && (!tradeRoute[1] || stockTokenPair(tradeRoute[1]))) ||
    alphaRoute || pathname === "/portfolio" || pathname === "/portfolio/" ||
    (marketRoute && (!marketId || instrumentUnits.has(marketId) || privateInstrumentIds.has(marketId)));
  if (!shell && !["/health", "/api/overview", "/api/market-data", "/api/history", "/api/company-valuations", "/api/company-news", "/api/news-discovery"].includes(pathname)) {
    return new Response("Not found", { status: 404 });
  }
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  if (shell) {
    return env.ASSETS.fetch(new Request(new URL("/", url), request)).then(asset => {
      const headers = new Headers(asset.headers);
      headers.set("Cache-Control", "no-store");
      headers.set("Cloudflare-CDN-Cache-Control", "no-store");
      return new Response(asset.body, { status: asset.status, headers });
    });
  }

  if (["/api/market-data", "/api/history", "/api/company-news", "/api/news-discovery", "/api/company-valuations"].includes(pathname)) {
    const result = pathname === "/api/history"
      ? marketHistory(request, context, searchParams, env)
      : pathname === "/api/company-news" ? companyNews(request, context, searchParams.get("id"), env)
        : pathname === "/api/news-discovery" ? articleDiscovery(env, true).then(data => Response.json(data))
        : pathname === "/api/company-valuations" ? companyValuations(request, context, searchParams.get("company") ?? undefined, env)
        : marketData(request, context, env);
    return result.then(response => {
      const noStore = pathname === "/api/market-data" || (alpacaConfigured(env) &&
        (pathname === "/api/history" || pathname === "/api/company-news"));
      if (!noStore && request.method !== "HEAD") return response;
      const headers = new Headers(response.headers);
      if (noStore) {
        headers.set("Cache-Control", "private, no-store");
        headers.set("Cloudflare-CDN-Cache-Control", "no-store");
        headers.delete("X-Market-Cache-Until");
      }
      return new Response(request.method === "HEAD" ? null : response.body, { status: response.status, headers });
    });
  }

  let response;
  if (pathname === "/health") {
    response = Response.json({ status: "ok" });
  } else {
    const cursor = searchParams.get("cursor") ?? "0";
    response = /^[0-3]$/.test(cursor)
      ? Response.json(queryOverview(Number(cursor)))
      : Response.json({ error: "cursor must be an integer from 0 through 3" }, { status: 400 });
  }

  return request.method === "HEAD"
    ? new Response(null, { status: response.status, headers: response.headers })
    : response;
}
