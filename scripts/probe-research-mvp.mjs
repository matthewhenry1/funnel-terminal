import { isDeepStrictEqual } from "node:util";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:8791");
const ids = ["NVDA", "AAPL", "SPY", "BTC", "US10Y"];
const ranges = ["1D", "1W", "1M"];
const client = new Client({ name: "research-mvp-probe", version: "1.0.0" });

async function read(path) {
  const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  return response.json();
}

async function call(name, args) {
  const response = await client.callTool({ name, arguments: args });
  if (response.isError || !response.structuredContent) throw new Error(`${name} returned no structured result`);
  return response.structuredContent;
}

async function probeHistory(id, range) {
  const path = "/api/history?" + new URLSearchParams({ id, range });
  const [api, mcp] = await Promise.all([read(path), call("get_candles", { id, range })]);
  const matches = Boolean(api.seriesId && api.seriesId === mcp.seriesId &&
    api.state === mcp.state && api.source === mcp.source && api.unit === mcp.unit &&
    api.interval === mcp.interval && isDeepStrictEqual(api.candles, mcp.candles) &&
    isDeepStrictEqual(api.coverage, mcp.coverage));
  const { requestedFrom, requestedTo, observedFrom, observedTo, expectedBars, missingBars, lastSuccessAt, nextUpdateAt } = mcp.coverage ?? {};
  return { id, range, matches, state: mcp.state, source: mcp.source, unit: mcp.unit,
    interval: mcp.interval, count: mcp.candles?.length, reason: mcp.emptyReason ?? mcp.reason,
    requestedFrom, requestedTo, observedFrom, observedTo, expectedBars, missingBars, lastSuccessAt, nextUpdateAt };
}

try {
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin)));
  const [api, mcp, ...history] = await Promise.all([
    read("/api/market-data"), call("get_quotes", { ids }),
    ...ids.slice(0, 3).flatMap(id => ranges.map(range => probeHistory(id, range))),
  ]);
  const quotes = ids.map(id => {
    const web = api.quotes.find(quote => quote.id === id);
    const quote = mcp.quotes.find(quote => quote.id === id);
    const fields = ["state", "unit", "source", "value", "change", "comparison", "comparisonWindow", "observation"];
    const matches = Boolean(web && quote && fields.every(field => isDeepStrictEqual(web[field] ?? null, quote[field] ?? null)));
    return { id, matches, state: quote?.state, source: quote?.source, observation: quote?.observation,
      comparison: quote?.comparison, comparisonWindow: quote?.comparisonWindow };
  });
  const pass = quotes.every(quote => quote.matches && quote.state === "available" && quote.observation && !quote.observation.isStale) &&
    history.every(series => series.matches && series.state === "available" && series.missingBars === 0);
  console.log(JSON.stringify({ origin: origin.origin, recordedAt: new Date().toISOString(), pass, quotes, history }, null, 2));
  process.exitCode = pass ? 0 : 1;
} finally {
  await client.close();
}
