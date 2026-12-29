import { isDeepStrictEqual } from "node:util";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const origin = new URL(process.argv[2] ?? "https://terminal.matthewhenry.dev");
const tokenId = process.argv[3];
const client = new Client({ name: "terminal-alpha-review", version: "1.0.0" });
const metrics = ["priceUsd", "change24hPercent", "volume24hUsd", "liquidityUsd", "fdvUsd"];

async function read(path) {
  const response = await fetch(new URL("/api/alpha/" + path, origin), { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  return response.json();
}

async function compare(path, tool, args, pick = value => value) {
  const before = await read(path);
  const result = await client.callTool({ name: tool, arguments: args });
  if (result.isError || !result.structuredContent) throw new Error(`${tool} returned no structured result`);
  const current = pick(result.structuredContent);
  const matches = isDeepStrictEqual(pick(before), current) || isDeepStrictEqual(pick(await read(path)), current);
  return { matches, data: result.structuredContent };
}

try {
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin)));
  const markets = await compare("markets", "get_alpha_markets", {}, value =>
    value.markets.map(({ id, pool, snapshot, snapshotCoverage, researchVenue }) => ({ id, pool, snapshot, snapshotCoverage, researchVenue })));
  const sentiment = await compare("sentiment", "get_alpha_sentiment", {});
  const launches = await compare("launches?limit=10", "get_token_launches", { limit: 10 }, value =>
    value.launches.map(launch => launch.evidenceId));
  const paper = tokenId ? await compare("token?" + new URLSearchParams({ id: tokenId }), "get_alpha_token", { id: tokenId },
    token => ({ id: token.id, paperOutcome: token.paperOutcome ?? null })) : null;
  const { tools } = await client.listTools();
  const paperHistory = tools.some(tool => tool.name === "get_alpha_paper_history")
    ? await compare("paper-history?limit=25", "get_alpha_paper_history", { limit: 25 }) : null;
  const firstHour = (paperHistory?.data.rows ?? []).map(row => row.exits.find(exit => exit.minutes === 60));
  const measured = firstHour.filter(exit => exit?.profitable != null);
  const candidates = await read("candidates");
  const wallets = await read("wallets");
  const { head } = await read("events?includeSignals=true&limit=1");
  const journal = await read(`events?includeSignals=true&after=${Math.max(0, head - 100)}&limit=100`);
  const pools = markets.data.markets.map(({ id, pool, snapshot, snapshotCoverage }) => ({
    id, pool, coverage: snapshotCoverage, state: snapshot?.state ?? "unavailable", source: snapshot?.sourceUrl ?? null,
    retrievedAt: snapshot?.retrievedAt ?? null,
    missing: metrics.filter(field => snapshot?.[field] == null),
    expectedMissing: id === "tendies-robinhood" && snapshot?.source === "CoinMarketCap" ? ["change24hPercent", "fdvUsd"] : [],
    liquidityUsd: snapshot?.liquidityUsd ?? null,
    volume24hUsd: snapshot?.volume24hUsd ?? null,
  }));
  const researchVenues = markets.data.markets.flatMap(market => market.researchVenue ?
    [{ id: market.id, venue: market.researchVenue }] : []);
  const pass = markets.matches && sentiment.matches && launches.matches && (paper?.matches ?? true) &&
    (!paperHistory || (paperHistory.matches && paperHistory.data.state === "available")) && pools.length > 0 &&
    pools.every(pool => pool.state === "available" && pool.missing.every(field => pool.expectedMissing.includes(field))) &&
    researchVenues.every(({ venue }) => venue.snapshot?.state === "available" &&
      venue.snapshot.liquidityUsd !== null && venue.snapshot.volume24hUsd !== null);
  console.log(JSON.stringify({ at: new Date().toISOString(), origin: origin.origin, pass, pools,
    parity: { markets: markets.matches, sentiment: sentiment.matches, launches: launches.matches,
      ...(paper && { paper: paper.matches }) },
    ...(paper && { paper: { id: paper.data.id, outcome: paper.data.paperOutcome ?? null } }),
    ...(paperHistory && { paperHistory: { parity: paperHistory.matches, state: paperHistory.data.state,
      publications: firstHour.length, measured1h: measured.length, profitable1h: measured.filter(exit => exit.profitable).length,
      nextBefore: paperHistory.data.nextBefore } }),
    researchVenues,
    indicators: Object.fromEntries(["coinMarketCap", "usStockOutlook", "usFinancialStress"].map(key =>
      [key, { value: sentiment.data[key]?.value, state: sentiment.data[key]?.state }])),
    scan: { status: candidates.status, count: candidates.candidates.length, throughAt: candidates.currentWindow?.throughAt },
    wallets: { state: wallets.state, totals: wallets.totals },
    publishedSignals: journal.events.filter(event => event.kind === "signal.published").length,
  }, null, 2));
  process.exitCode = pass ? 0 : 1;
} finally {
  await client.close();
}
