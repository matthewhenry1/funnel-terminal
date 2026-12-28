import { massiveEnabled, massiveEquityIds, queryMassiveCandles } from "./market/massive-equities.js";
import { discoverySnapshot, queryDiscoveryNews } from "./market/news-discovery.js";
import { filingWire, hasCompanyNews, queryCompanyNews } from "./market/company-news.js";
import { compareWireItems } from "./market/wire-channels.js";
import { queryOverview } from "./overview/fixtures.js";
import { queryMarketData } from "./market/sources.js";
import { historyRanges } from "./market/history.js";
import { liveSources } from "./market/instruments.js";
import { handleMcpRequest } from "./mcp/server.js";
import { queryCompanyValuationHistory, queryCompanyValuations, queryFreshCompanyValuations } from "./market/company-valuations.js";
import { collectHistory, shouldRetainHistory } from "./events/market-collector.js";
export { MarketCollector } from "./events/market-collector.js";
export { NewsDiscoveryLog } from "./events/news-discovery-log.js";
export { FilingLog } from "./events/filing-log.js";

async function filingLog(env, path, body) {
  const log = env.FILING_LOG.getByName("sec-filings-v1");
  const response = await log.fetch("https://filing-log/" + path, {
    method: "POST", body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Filing log unavailable");
  return response.json();
}

function collector(env, name, path) {
  return env.MARKET_COLLECTOR.getByName(name).fetch("https://market-collector/" + path);
}

function marketDataKey(request, env) {
  return new Request(new URL("/internal-cache/market-v21/" + massiveEnabled(env), request.url));
}

async function readMarketCache(cache, key) {
  const cached = await cache?.match(key).catch(() => undefined);
  return cached && Number(cached.headers.get("X-Market-Cache-Until")) > Date.now() ? cached : undefined;
}

async function marketData(request, context, env) {
  if (env?.MARKET_COLLECTOR) {
    const [response, filings] = await Promise.all([
      collector(env, "market:" + massiveEnabled(env), "market"),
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
  const cache = globalThis.caches?.default;
  const key = marketDataKey(request, env);
  const cached = await readMarketCache(cache, key);
  if (cached) return cached;

  const data = { ...await queryMarketData(env?.MASSIVE_API_KEY), equityHistoryEnabled: massiveEnabled(env) };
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

async function marketHistory(request, context, params, env) {
  const id = params.get("id") ?? "";
  const range = params.get("range") ?? "";
  const providerEquity = massiveEnabled(env) && massiveEquityIds.includes(id);
  if ((!Object.hasOwn(liveSources, id) && !providerEquity) || !Object.hasOwn(historyRanges, range)) {
    return Response.json({ error: "A supported instrument and a range of 1D, 1W, 1M, or ALL are required" }, { status: 400 });
  }

  if (env?.MARKET_COLLECTOR) {
    const interval = providerEquity && ["1m", "5m", "30m", "1h", "1d", "1mo"].includes(params.get("interval"))
      ? params.get("interval") : null;
    const group = [id, range, interval ?? "default", providerEquity].join(":");
    const query = new URLSearchParams({ id, range });
    if (interval) query.set("interval", interval);
    return collector(env, "history:" + group, "history?" + query);
  }

  const cache = globalThis.caches?.default;
  const key = new Request(new URL(`/api/history?id=${id}&range=${range}&schema=8&equities=${providerEquity}`, request.url));
  const cached = await cache?.match(key).catch(() => undefined);
  const saved = cached ? await cached.json() : null;

  async function refresh() {
    const history = await collectHistory(id, range, env, async () =>
      (await readMarketCache(cache, marketDataKey(request, env)))?.json());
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

async function companyNews(request, context, id, env) {
  if (!hasCompanyNews(id)) return Response.json({ error: "Unsupported company" }, { status: 400 });
  if (env?.FILING_LOG) {
    try {
      const result = await filingLog(env, "read", { mode: "snapshot", ids: [id], limit: 30 });
      return Response.json(filingWire(result));
    } catch {
      return Response.json({ source: "SEC EDGAR", state: "unavailable", retrievedAt: null, sources: [], items: [] });
    }
  }
  const cache = globalThis.caches?.default;
  if (env?.MARKET_COLLECTOR) {
    return Response.json({ source: "SEC EDGAR", state: "unavailable", retrievedAt: null, sources: [], items: [] });
  }
  const key = new Request(new URL("/api/company-news?id=" + id, request.url));
  const cached = await cache?.match(key).catch(() => undefined);
  if (cached) return cached;
  const data = await queryCompanyNews(id);
  const response = Response.json(data, { headers: {
    "Cache-Control": data.state === "available" ? "public, max-age=300" : "no-store",
  } });
  if (cache && context && data.state === "available") context.waitUntil(cache.put(key, response.clone()));
  return response;
}

async function discoveryNews(env, collect = false) {
  let data;
  try {
    if (env?.NEWS_DISCOVERY) {
      if (!collect) return Response.json(discoverySnapshot([], null, false));
      const response = await env.NEWS_DISCOVERY.getByName("ap-reuters").fetch("https://news-discovery/collect");
      if (!response.ok) throw new Error("Discovery snapshot unavailable");
      data = await response.json();
    } else {
      data = await queryDiscoveryNews();
    }
  } catch {
    data = discoverySnapshot([], null, false);
  }
  return Response.json(data, { headers: { "Cache-Control": "public, max-age=60" } });
}

async function companyValuations(request, context, companyId, env) {
  const filter = companyId ?? "";
  if (filter && !["anthropic", "openai", "stripe"].includes(filter)) {
    return Response.json({ valuations: [], valuationHistory: [], sharePrices: [], sharePriceHistory: [] });
  }
  if (env?.MARKET_COLLECTOR) {
    const response = await collector(env, "company-valuations", "company-valuations").catch(() => null);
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
  const cache = globalThis.caches?.default;
  const saved = await cache?.match(key).catch(() => undefined);
  if (saved) return saved;
  const data = await queryFreshCompanyValuations(companyId);
  const response = Response.json(data, { headers: { "Cache-Control": "public, max-age=3600" } });
  if (cache && context) context.waitUntil(cache.put(key, response.clone()));
  return response;
}

export default {
  async scheduled(_controller, env) {
    const [filings, ...other] = await Promise.allSettled([
      env.FILING_LOG ? filingLog(env, "collect") : null,
      env.NEWS_DISCOVERY ? discoveryNews(env, true) : null,
      ...(!env.MARKET_COLLECTOR ? [] : [
        collector(env, "market:" + massiveEnabled(env), "market?collect=1"),
        collector(env, "official-wire", "wire?collect=1"),
        collector(env, "macro-quotes-v2", "macro-quotes?collect=1"),
        collector(env, "macro-releases-v2", "macro-releases?collect=1"),
        collector(env, "company-valuations", "company-valuations?collect=1"),
      ]),
    ]);
    if (filings.status === "rejected" || filings.value?.coverage.some(source => source.state === "unavailable")) {
      throw new Error("An SEC issuer submissions request failed. See MCP filing coverage.");
    }
    if (other.some(result => result.status === "rejected" || (result.value && !result.value.ok))) {
      throw new Error("A scheduled market collector failed.");
    }
  },
  fetch(request, env, context) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/mcp") {
      return handleMcpRequest(request, {
        filingLog: env.FILING_LOG ? args => filingLog(env, "read", args) : undefined,
        marketData: async () => (await marketData(request, context, env)).json(),
        marketHistory: async (id, range) => (await marketHistory(request, context,
          new URLSearchParams({ id, range }), env)).json(),
        companyValuations: async id => (await companyValuations(request, context, id, env)).json(),
        equityProviderEnabled: massiveEnabled(env),
        equityCandles: (id, range, interval) => {
          if (!["1m", "5m", "30m", "1h", "1d", "1mo"].includes(interval)) return {};
          if (env?.MARKET_COLLECTOR) return marketHistory(request, context, new URLSearchParams({ id, range, interval }), env)
            .then(response => response.json()).catch(() => ({}));
          return queryMassiveCandles(id, range, env.MASSIVE_API_KEY, Date.now(), interval).catch(() => ({}));
        },
        discoveryNews: env.NEWS_DISCOVERY ? undefined : async () => (await discoveryNews(env)).json(),
        companyNews: async id => (await companyNews(request, context, id, env)).json(),
      });
    }
    if (!["/", "/health", "/api/overview", "/api/market-data", "/api/history", "/api/company-valuations", "/api/company-news", "/api/news-discovery"].includes(pathname)) {
      return new Response("Not found", { status: 404 });
    }
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    if (pathname === "/") {
      return env.ASSETS.fetch(request).then(asset => {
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
          : pathname === "/api/news-discovery" ? discoveryNews(env)
          : pathname === "/api/company-valuations" ? companyValuations(request, context, searchParams.get("company") ?? undefined, env)
          : marketData(request, context, env);
      return result.then(response => {
        if (pathname !== "/api/market-data" && request.method !== "HEAD") return response;
        const headers = new Headers(response.headers);
        if (pathname === "/api/market-data") {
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
  },
};
