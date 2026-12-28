import { alpacaEquityIds, alpacaSource, isAlpacaArticle, isAlpacaNewsFilter, isAlpacaPublisher } from "../market/alpaca.js";
import { publishedCloseSource } from "../market/published-equity-close.js";
import { massiveSource } from "../market/massive-equities.js";
import { cryptoArchiveIds, cryptoArchiveSource } from "../market/crypto-archive.js";
import { tendiesPoolSource } from "../market/tendies.js";
import { isSpotCandleSource } from "../market/spot-candles.js";
import { discoveryPublisherId, discoverySourceUrl, gdeltSource, isGdeltArticle, isGdeltPublisher } from "../market/news-discovery.js";
import { hasCompanyNews } from "../market/company-news.js";
import { compareWireItems, wireChannel, wireItemChannel } from "../market/wire-channels.js";
import { wirePublisherOrigins } from "../market/wire.js";
import { instruments, liveSources, tendies, treasuryIds } from "../market/instruments.js";

const encoder = new TextEncoder();
const catalogs = [...instruments, tendies].map(item => ({ ...item, connected: Object.hasOwn(liveSources, item.id) }));
const byId = new Map(catalogs.map(item => [item.id, item]));
const watchlist = catalogs.filter(item => item.group !== "macro").map(item => item.id);
const macros = instruments.filter(item => item.group === "macro").map(item => item.id);
const sourceDirectory = {
  4663: "https://reference-data-directory.vercel.app/feeds-robinhood-mainnet.json",
  56: "https://reference-data-directory.vercel.app/feeds-bsc-mainnet.json",
  999: "https://reference-data-directory.vercel.app/feeds-hyperliquid-mainnet.json",
};
const governmentRateSources = {
  ...Object.fromEntries(treasuryIds.map(id => [id, ["U.S. Treasury"]])),
  WTI: ["U.S. Energy Information Administration via FRED", "U.S. Energy Information Administration via DataHub"],
  BRENT: ["U.S. Energy Information Administration via FRED", "U.S. Energy Information Administration via DataHub"],
};
const wireOrigins = new Map([
  ...Object.entries(wirePublisherOrigins),
  ["sec", "https://www.sec.gov"],
  ["ap", "https://apnews.com"],
  ["reuters", "https://www.reuters.com"],
]);

export const resourceUris = {
  overview: "market://overview",
  quotes: "market://quotes",
  news: "market://wire",
  newsTech: "market://wire/tech",
  newsWorld: "market://wire/world",
  activity: "market://robinhood/tokens/TENDIES",
  launches: "market://robinhood/launches",
  quote: id => `market://quotes/${id}`,
  history: (id, range) => `market://history/${id}/${range}`,
};

export function findInstrument(id, equityProviderEnabled = false, alpacaConfigured = false) {
  const instrument = byId.get(id);
  if (!instrument) throw new Error("Unknown instrument: " + id);
  return (equityProviderEnabled && instrument.group === "equity") || (alpacaConfigured && alpacaEquityIds.includes(id)) ? { ...instrument, connected: true } : instrument;
}

function missingQuote(id, reason, source = null) {
  return {
    id, state: "unavailable", unit: findInstrument(id).unit, source, sourceUrl: null,
    value: null, change: null, changeUnit: null, comparison: null,
    points: [], observation: null, reference: null, market: null, reason,
  };
}

function permittedQuote(candidate, alpacaConfigured) {
  if (candidate.source === alpacaSource) return alpacaConfigured && alpacaEquityIds.includes(candidate.id);
  if (candidate.id === tendies.id) {
    return candidate.source === tendiesPoolSource && candidate.reference?.chainId === 4663;
  }
  if (candidate.id === "NET" && candidate.source === publishedCloseSource) return true;
  if (candidate.source === massiveSource) return byId.get(candidate.id)?.group === "equity";
  if (governmentRateSources[candidate.id]) return governmentRateSources[candidate.id].includes(candidate.source);
  return candidate.source?.startsWith("Chainlink") && Object.hasOwn(sourceDirectory, candidate.reference?.chainId);
}

function projectQuote(id, candidate, reason = "source_unavailable", equityProviderEnabled, alpacaConfigured) {
  const instrument = findInstrument(id, equityProviderEnabled, alpacaConfigured);
  if (!instrument.connected) return missingQuote(id, "source_not_connected");
  if (!candidate || candidate.state !== "available") {
    return { ...missingQuote(id, reason, liveSources[id]),
      ...(candidate?.marketCap?.basis === "reported" && { marketCap: candidate.marketCap }) };
  }
  if (!permittedQuote(candidate, alpacaConfigured)) return missingQuote(id, "source_not_available_for_programmatic_delivery");
  return {
    id, state: "available", source: candidate.source, unit: candidate.unit ?? instrument.unit,
    sourceUrl: candidate.sourceUrl ?? sourceDirectory[candidate.reference?.chainId] ?? null,
    value: candidate.value, change: candidate.change ?? null, changeUnit: candidate.changeUnit ?? null,
    comparison: candidate.comparison ?? null, points: candidate.points ?? [],
    ...(candidate.comparisonWindow !== undefined && { comparisonWindow: candidate.comparisonWindow }),
    ...(candidate.referenceChange && { referenceChange: candidate.referenceChange }),
    ...(candidate.intradayChange && { intradayChange: candidate.intradayChange }),
    ...(candidate.sessionDate && { sessionDate: candidate.sessionDate }),
    ...(candidate.marketCap && { marketCap: candidate.marketCap }),
    observation: candidate.observation, reference: candidate.reference ?? null, market: candidate.market ?? null,
  };
}

function projectWire(wire, filter = {}, { alpacaNewsEnabled, articleDiscovery } = {}) {
  const { publisher, category, instrumentId, since, until, timeBasis = "published", limit = 30 } = filter;
  const publisherFilter = publisher?.toLowerCase();
  const gdeltFilter = [gdeltSource.id, gdeltSource.name.toLowerCase()].includes(publisherFilter);
  const time = item => timeBasis === "observed" ? item.observedAt :
    timeBasis === "retrieved" ? item.retrievedAt : item.publishedAt;
  const channel = filter.channel ?? (publisher ? undefined : "markets");
  const inChannel = id => !channel || wireChannel(id) === channel;
  const sources = (wire.sources ?? []).filter(item => (wireOrigins.has(item.id) || (alpacaNewsEnabled && isAlpacaPublisher(item.id)) || (articleDiscovery && item.id === gdeltSource.id)) && (inChannel(item.id) || item.id === gdeltSource.id || (channel === "markets" && item.id === "reuters")));
  const eligible = wire.items.filter(item => {
    const publisherId = item.id.split(":")[0];
    const origin = URL.parse(item.sourceUrl)?.origin;
    const discovered = publisherId === gdeltSource.id;
    const publisherSelected = discovered && publisherFilter && !gdeltFilter && isGdeltPublisher(publisherFilter);
    if (channel && !publisherSelected && wireItemChannel(item) !== channel) return false;
    const alpaca = isAlpacaPublisher(publisherId);
    const permitted = discovered ? articleDiscovery && isGdeltArticle(item) :
      alpaca ? alpacaNewsEnabled && isAlpacaArticle(publisherId, item.sourceUrl, item.source) :
        origin && wireOrigins.get(publisherId) === origin;
    if (!permitted) return false;
    if (discoveryPublisherId(publisherId) && item.discoverySourceUrl !== discoverySourceUrl) return false;
    if (publisherId === "gv" && (item.license?.url !== "https://creativecommons.org/licenses/by/3.0/" || !item.author)) return false;
    const matchesPublisher = !publisherFilter || (discovered && gdeltFilter) || (alpaca && publisherFilter === "alpaca") ||
      [publisherId, item.source.toLowerCase(), ...(discovered ? [item.id.split(":")[1]] : [])].includes(publisherFilter);
    const at = time(item);
    return matchesPublisher &&
      (!category || [item.category, item.sourceCategory, ...(item.sourceCategories ?? [])]
        .some(label => label?.toLowerCase() === category.toLowerCase())) &&
      (!instrumentId || item.instruments.includes(instrumentId)) &&
      (since === undefined || (at != null && at >= since)) &&
      (until === undefined || (at != null && at <= until));
  }).sort(timeBasis === "published" ? compareWireItems :
    (a, b) => (time(b) ?? 0) - (time(a) ?? 0) || compareWireItems(a, b)).slice(0, limit)
    .map(item => ({
      id: item.id, source: item.source, sourceUrl: item.sourceUrl, publishedAt: item.publishedAt,
      observedAt: item.observedAt ?? null, title: item.title, summary: item.summary ?? null,
      ...(item.publishedOn && { publishedOn: item.publishedOn }),
      ...(item.effectiveOn && { effectiveOn: item.effectiveOn }),
      ...(item.retrievedAt != null && { retrievedAt: item.retrievedAt }),
      ...(item.updatedAt != null && { updatedAt: item.updatedAt }),
      ...(item.feedUrl && { feedUrl: item.feedUrl }),
      ...(item.referencePeriod && { referencePeriod: item.referencePeriod }),
      category: item.category ?? null, sourceCategory: item.sourceCategory ?? "",
      instruments: item.instruments,
      ...(item.discoverySourceUrl && { discoverySourceUrl: item.discoverySourceUrl }),
      ...(item.originalUrl && { originalUrl: item.originalUrl }),
      ...(item.sourceCategories && { sourceCategories: item.sourceCategories }),
      ...(item.author && { author: item.author }),
      ...(item.license && { license: item.license }),
      ...(item.attributionNote && { attributionNote: item.attributionNote }),
    }));
  const relevant = publisher ? sources.filter(source => [source.id, source.name.toLowerCase()].includes(publisherFilter) ||
    (source.id === gdeltSource.id && isGdeltPublisher(publisherFilter)) ||
    (isAlpacaPublisher(source.id) && publisherFilter === "alpaca")) : sources;
  // Distinguish a temporarily unavailable requested publisher from an empty matching topic.
  const status = relevant.length === 0 ? wire.state :
    relevant.every(source => source.state === "unavailable") ? (eligible.length ? "partial" : "unavailable") :
      relevant.some(source => source.state === "unavailable" || source.hasMore) ? "partial" : "available";
  return { source: wire.source, state: status, retrievedAt: wire.retrievedAt ?? null, sources, items: eligible };
}

function commonAsOf(quotes, wire) {
  const times = [wire.retrievedAt, ...quotes.map(item => item.observation?.retrievedAt)].filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

// Retrieval timestamps advance when a provider is polled, even on an unchanged observation.
export function semanticSnapshot(value) {
  return JSON.stringify(value, (key, item) => ["asOf", "retrievedAt", "delivery"].includes(key) ? undefined : item);
}

async function revision(value) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(semanticSnapshot(value)));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export function createQueries(services) {
  const instrumentFor = id => findInstrument(id, services.equityProviderEnabled, services.alpacaConfigured);
  const permittedBars = (id, source) => (services.alpacaConfigured && source === alpacaSource && alpacaEquityIds.includes(id)) ||
    (source === massiveSource && byId.get(id)?.group === "equity") ||
    (services.candleFeedConnected?.(id) && (isSpotCandleSource(id, source) ||
      (id === tendies.id && source === tendiesPoolSource)));
  const wireFor = (wire, filter) => projectWire(wire, filter, services);
  const instrumentsWithCoverage = catalogs.map(item => instrumentFor(item.id));
  let snapshot;
  const readMarket = () => snapshot ??= Promise.resolve().then(services.marketData).then(data => {
    if (data?.simulated !== false || !Array.isArray(data.quotes) || !Array.isArray(data.wire?.items)) {
      throw new Error("Live market snapshot unavailable");
    }
    return data;
  });

  const readQuotes = async ids => {
    const requested = [...new Set(ids)];
    requested.forEach(id => instrumentFor(id));
    if (requested.every(id => !instrumentFor(id).connected)) return requested.map(id => missingQuote(id, "source_not_connected"));
    const data = await readMarket();
    return requested.map(id => projectQuote(id, data.quotes.find(item => item.id === id),
      id === tendies.id ? "onchain_quote_unavailable" : "source_unavailable", services.equityProviderEnabled, services.alpacaConfigured));
  };

  const readWire = async filter => {
    if (filter?.instrumentId) findInstrument(filter.instrumentId);
    if (filter?.since !== undefined && filter.until !== undefined && filter.since > filter.until) {
      throw new Error("since must be at or before until");
    }
    if (filter?.instrumentId && services.companyNews &&
        (hasCompanyNews(filter.instrumentId) || (services.alpacaNewsEnabled && alpacaEquityIds.includes(filter.instrumentId))) &&
        (!filter.channel || filter.channel === "markets") &&
        (!filter.publisher || ["sec", "sec edgar"].includes(filter.publisher.toLowerCase()) ||
          (services.alpacaNewsEnabled && isAlpacaNewsFilter(filter.publisher.toLowerCase())))) {
      return wireFor(await services.companyNews(filter.instrumentId), filter);
    }
    const publisher = filter?.publisher?.toLowerCase();
    if (services.articleDiscovery && [gdeltSource.id, gdeltSource.name.toLowerCase()].includes(publisher)) {
      return wireFor(await services.articleDiscovery(), filter);
    }
    const discoveryOnly = publisher && ["ap", "associated press", "reuters"].includes(publisher);
    if (services.discoveryNews && discoveryOnly) return wireFor(await services.discoveryNews(), filter);
    if (services.discoveryNews && filter?.channel !== "tech" && !publisher && !filter?.instrumentId) {
      const [market, discovery] = await Promise.all([readMarket(), services.discoveryNews()]);
      const wire = market.wire;
      return wireFor({ ...wire, sources: [...wire.sources, ...discovery.sources],
        items: [...wire.items, ...discovery.items] }, filter);
    }
    return wireFor((await readMarket()).wire, filter);
  };

  return {
    search: ({ query = "", group, connectedOnly = false, limit = 20 }) => {
      const match = query.trim().toLowerCase();
      const results = instrumentsWithCoverage.filter(item => (!group || item.group === group) && (!connectedOnly || item.connected) &&
        (!match || item.id.toLowerCase().includes(match) || item.name.toLowerCase().includes(match)));
      results.sort((a, b) => Number(b.id.toLowerCase() === match) - Number(a.id.toLowerCase() === match));
      return { instruments: results.slice(0, limit) };
    },
    overview: async ({ trackedIds = watchlist } = {}) => {
      const ids = [...new Set([...macros, ...trackedIds])];
      const [quotes, wire, market] = await Promise.all([readQuotes(ids), readWire(), readMarket()]);
      const snapshot = { simulated: false, asOf: commonAsOf(quotes, wire), instruments: ids.map(instrumentFor), quotes, wire,
        ...(market.releases && { releases: market.releases }) };
      return { ...snapshot, revision: await revision(snapshot) };
    },
    quotes: async (ids = catalogs.map(item => item.id)) => ({ quotes: await readQuotes(ids) }),
    wire: readWire,
    history: async (id, range, asOf) => {
      const instrument = instrumentFor(id);
      if (!instrument.connected) return {
        id, range, state: "unavailable", kind: null, unit: instrument.unit, source: null, points: [],
        coverage: { requestedFrom: null, requestedTo: Date.now(), observedFrom: null, observedTo: null },
        emptyReason: "source_not_connected",
      };
      const series = await services.marketHistory(id, range, asOf);
      const permitted = series.state === "unavailable" ||
        (series.kind === "candles" && permittedBars(id, series.source)) || (
        id === tendies.id ? series.source === tendiesPoolSource && series.kind === "swap" :
          series.kind === "daily" ? (id === "NET" && series.source === publishedCloseSource) ||
              (range === "ALL" && cryptoArchiveIds.includes(id) && series.source === cryptoArchiveSource) ||
              governmentRateSources[id]?.includes(series.source) :
            series.kind === "oracle" && series.source?.startsWith("Chainlink")
      );
      if (!permitted) return {
        ...series, state: "unavailable", kind: null, source: null, sourceUrl: undefined, points: [],
        coverage: { ...series.coverage, observedFrom: null, observedTo: null },
        emptyReason: "source_not_available_for_programmatic_delivery",
      };
      const { id: resultId, range: resultRange, kind, state, unit, source, sourceUrl,
        points, retainedAt, emptyReason, coverage, license, seriesId, session, volumeUnit } = series;
      return { id: resultId, range: resultRange, kind, state, unit, source, sourceUrl, points, retainedAt, emptyReason, coverage, license,
        seriesId, session, volumeUnit };
    },
    candles: async ({ id, range, interval, asOf }) => {
      const instrument = instrumentFor(id);
      const connected = services.candleFeedConnected?.(id) ??
        ((instrument.group === "equity" && services.equityProviderEnabled) ||
          (services.alpacaConfigured && alpacaEquityIds.includes(id)));
      if (connected) {
        const candleInterval = interval ?? (range === "ALL" ? services.defaultSpotInterval?.(id, range) : null);
        const series = candleInterval ? await services.equityCandles(id, range, candleInterval, asOf) :
          await services.marketHistory(id, range, asOf);
        if (permittedBars(id, series.source)) {
          const { state, adjustedForSplits, source, sourceUrl, unit, coverage, candles, retainedAt,
            emptyReason, seriesId, session, volumeUnit } = series;
          return { id, range, interval: series.interval, state, adjustedForSplits, source, sourceUrl, unit, coverage, candles,
            retainedAt, emptyReason, seriesId, session, volumeUnit };
        }
      }
      return { id, range, interval: interval ?? null, state: "unavailable", candles: [],
        reason: asOf !== undefined ? "as_of_not_supported" : connected ? "ohlc_feed_unavailable" : "ohlc_feed_not_connected",
        historyTool: "get_history" };
    },
    movers: async ({ trackedIds = watchlist, limit = 5 }) => {
      const quotes = await readQuotes(trackedIds);
      const groups = new Map();
      const excluded = [];
      for (const quote of quotes) {
        const from = quote.comparisonWindow?.from ?? quote.points.at(-2)?.at;
        const to = quote.comparisonWindow?.to ?? quote.observation?.observedAt;
        if (quote.state !== "available" || quote.observation.isStale || !Number.isFinite(quote.change) ||
          !Number.isFinite(from) || !Number.isFinite(to) || from >= to || !quote.comparison || !quote.changeUnit) {
          excluded.push({ id: quote.id, reason: quote.state !== "available" ? quote.reason :
            quote.observation.isStale ? "stale_observation" : "comparison_window_unavailable" });
          continue;
        }
        const key = [quote.comparison, quote.changeUnit, from, to].join("|");
        if (!groups.has(key)) groups.set(key, { comparison: quote.comparison, changeUnit: quote.changeUnit, from, to, quotes: [] });
        groups.get(key).quotes.push(quote);
      }
      const windows = [...groups.values()].sort((a, b) => b.to - a.to || b.from - a.from);
      return { asOf: commonAsOf(quotes, {}), excluded, groups: windows.flatMap(({ quotes: comparable, ...window }) => {
        if (comparable.length < 2) {
          excluded.push({ id: comparable[0].id, reason: "no_comparable_peer" });
          return [];
        }
        const gainers = comparable.filter(quote => quote.change > 0).sort((a, b) => b.change - a.change || a.id.localeCompare(b.id)).slice(0, limit);
        const losers = comparable.filter(quote => quote.change < 0).sort((a, b) => a.change - b.change || a.id.localeCompare(b.id)).slice(0, limit);
        return [{ ...window, gainers, losers }];
      }) };
    },
    launches: args => services.alphaLaunches?.(args) ??
      ({ chain: tendies.chain, state: "unavailable", launches: [], reason: "chain_launch_feed_not_connected" }),
    tokenActivity: async (id) => {
      if (id !== tendies.id) throw new Error("Unsupported Robinhood Chain token: " + id);
      const [quote] = await readQuotes([id]);
      return { chain: tendies.chain, token: findInstrument(id),
        state: quote.state === "available" ? "partial" : "unavailable", quote,
        historyUri: resourceUris.history(id, "1W"),
        unavailableMetrics: [
          ...(quote.market?.liquidity == null ? ["liquidity"] : []),
          ...(quote.market?.volume24h == null ? ["volume24h"] : []),
          "buyerCount", "volumeAcceleration", "tradeEvents",
        ],
      };
    },
  };
}
