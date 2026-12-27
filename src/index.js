import { queryOverview } from "./overview/fixtures.js";
import { queryMarketData } from "./market/sources.js";

async function marketData(request, context) {
  const cache = globalThis.caches?.default;
  const key = new Request(new URL("/api/market-data?schema=2", request.url));
  const cached = await cache?.match(key);
  if (cached) return cached;

  const data = await queryMarketData();
  const upstreamFailure = data.wire.state === "unavailable" ||
    data.quotes.some(quote => quote.state === "unavailable");
  const response = Response.json(data, { headers: {
    "Cache-Control": upstreamFailure ? "no-store" : "public, max-age=60",
  } });
  if (cache && context && !upstreamFailure) context.waitUntil(cache.put(key, response.clone()));
  return response;
}

export default {
  fetch(request, env, context) {
    const { pathname, searchParams } = new URL(request.url);
    if (!["/", "/health", "/api/overview", "/api/market-data"].includes(pathname)) {
      return new Response("Not found", { status: 404 });
    }
    if (!["GET", "HEAD"].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    if (pathname === "/") return env.ASSETS.fetch(request);

    if (pathname === "/api/market-data") {
      return marketData(request, context).then(response => request.method === "HEAD"
        ? new Response(null, { status: response.status, headers: response.headers }) : response);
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
