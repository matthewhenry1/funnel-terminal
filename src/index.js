import { massiveEnabled, massiveEquityIds, queryMassiveCandles } from "./market/massive-equities.js";
import { queryDiscoveryNews } from "./market/news-discovery.js";
import { hasCompanyNews, queryCompanyNews } from "./market/company-news.js";
import { queryOverview } from "./overview/fixtures.js";
import { queryMarketData } from "./market/sources.js";
import { historyRanges, queryMarketHistory } from "./market/history.js";
import { liveSources } from "./market/instruments.js";
import { handleMcpRequest } from "./mcp/server.js";
import { queryFreshCompanyValuations } from "./market/company-valuations.js";
export { FilingLog } from "./events/filing-log.js";

async function filingLog(env, path, body) {
  const log = env.FILING_LOG.getByName("sec-filings-v1");
  const response = await log.fetch("https://filing-log/" + path, {
    method: "POST", body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Filing log unavailable");
  return response.json();
}

function marketDataKey(request, env) {
  return new Request(new URL("/internal-cache/market-v20/" + massiveEnabled(env), request.url));
}

async function readMarketCache(cache, key) {
  const cached = await cache?.match(key).catch(() => undefined);
  return cached && Number(cached.headers.get("X-Market-Cache-Until")) > Date.now() ? cached : undefined;
}

async function marketData(request, context, env) {
  const cache = globalThis.caches?.default;
  const key = marketDataKey(request, env);
  const cached = await readMarketCache(cache, key);
  if (cached) return cached;

  const data = await queryMarketData(env?.MASSIVE_API_KEY);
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

  const cache = globalThis.caches?.default;
  const key = new Request(new URL(`/api/history?id=${id}&range=${range}&schema=7&equities=${providerEquity}`, request.url));
  const cached = await cache?.match(key).catch(() => undefined);
  const saved = cached ? await cached.json() : null;

  async function refresh() {
    const series = providerEquity ? await queryMassiveCandles(id, range, env.MASSIVE_API_KEY).catch(() => null) : null;
    let history;
    if (series?.candles.length) {
      history = { ...series, kind: "candles", points: series.candles.map(bar => ({ at: bar.at, value: bar.close })) };
    } else {
      const snapshot = liveSources[id]?.startsWith("Chainlink")
        ? await readMarketCache(cache, marketDataKey(request, env)).then(response => response?.json()).catch(() => undefined)
        : undefined;
      const anchor = snapshot?.quotes?.find(quote =>
        quote.id === id && quote.state === "available" && quote.reference?.roundId);
      history = await queryMarketHistory(id, range, anchor);
    }
    // Keep the saved series when the provider returns fewer observations without advancing it.
    if (saved && (history.retainedAt || !history.points.length ||
        (history.coverage.observedTo <= saved.history.coverage.observedTo &&
         history.points.length < saved.history.points.length))) return history;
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

async function companyNews(request, context, id) {
  if (!hasCompanyNews(id)) return Response.json({ error: "Unsupported company" }, { status: 400 });
  const cache = globalThis.caches?.default;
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

async function discoveryNews(request, context) {
  const cache = globalThis.caches?.default;
  const key = new Request(new URL("/api/news-discovery?schema=1", request.url));
  const cached = await cache?.match(key).catch(() => undefined);
  if (cached) return cached;
  const data = await queryDiscoveryNews();
  const response = Response.json(data, { headers: {
    "Cache-Control": `public, max-age=${data.state === "available" ? 300 : 60}`,
  } });
  if (cache && context) context.waitUntil(cache.put(key, response.clone()));
  return response;
}

async function companyValuations(request, context, companyId) {
  const filter = companyId ?? "";
  if (filter && !["anthropic", "openai", "stripe"].includes(filter)) {
    return Response.json({ valuations: [], sharePrices: [], sharePriceHistory: [] });
  }
  const key = new Request(new URL("/api/company-valuations?schema=4&company=" + filter, request.url));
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
    const snapshot = await filingLog(env, "collect");
    if (snapshot.coverage.some(source => source.state === "unavailable")) {
      throw new Error("An SEC issuer submissions request failed. See MCP filing coverage.");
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
        companyValuations: async id => (await companyValuations(request, context, id)).json(),
        equityProviderEnabled: massiveEnabled(env),
        equityCandles: (id, range, interval) => queryMassiveCandles(id, range, env.MASSIVE_API_KEY, Date.now(), interval)
          .catch(() => ({})),
        discoveryNews: async () => (await discoveryNews(request, context)).json(),
        companyNews: async id => (await companyNews(request, context, id)).json(),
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
        : pathname === "/api/company-news" ? companyNews(request, context, searchParams.get("id"))
          : pathname === "/api/news-discovery" ? discoveryNews(request, context)
          : pathname === "/api/company-valuations" ? companyValuations(request, context, searchParams.get("company") ?? undefined)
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
