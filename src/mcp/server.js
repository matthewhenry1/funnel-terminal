import { traderQueries } from "../research/traders/contract.js";
import { assetRoutes } from "../research/asset-profiles.js";
import * as profileSchemas from "../research/profile-contract.js";
import { companyProfiles } from "../research/profiles.js";
import { alphaDiscoveryInput, alphaDiscoveryOutput } from "../onchain/alpha-discovery.js";
import { marketSentimentSchema } from "../market/sentiment-schema.js";
import { McpServer, ResourceNotFoundError, ResourceTemplate, createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import * as schemas from "./contracts.js";
import { snapshotEventBus } from "./events.js";
import { walletLeadersOutput } from "../onchain/alpha-wallet-leaders.js";
import { createQueries, findInstrument, resourceUris } from "./queries.js";
import { queryCompanyValuations } from "../market/company-valuations.js";
import { filingPage, filingReplayInput, filingSnapshotInput, filingsUri } from "../events/filing-contract.js";

const info = { name: "funnel-terminal", version: "0.1.0" };
const jsonMimeType = "application/json";
const shortText = z.string().trim().min(1).max(120);
const resourceMetadata = description => ({ description, mimeType: jsonMimeType });
const publisherInput = z.strictObject({
  channel: z.enum(["markets", "tech", "world", "crypto"]).optional(), publisher: shortText.optional(), category: shortText.optional(),
  instrumentId: schemas.instrumentId.optional(), timeBasis: z.enum(["published", "observed", "retrieved"]).optional(), since: schemas.time.optional(), until: schemas.time.optional(),
  limit: schemas.limit.optional(),
});
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

function structured(content) {
  return { structuredContent: content, content: [{ type: "text", text: JSON.stringify(content) }] };
}

function resource(uri, content) {
  return { contents: [{ uri: uri.href, mimeType: jsonMimeType, text: JSON.stringify(content) }] };
}

function resourceArgument(uri, schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new ResourceNotFoundError(uri.href);
  return result.data;
}

function resourceInstrument(uri, value) {
  const id = resourceArgument(uri, schemas.instrumentId, value);
  try {
    return findInstrument(id).id;
  } catch {
    throw new ResourceNotFoundError(uri.href);
  }
}

function buildServer(services, era) {
  const query = createQueries(services);
  const modern = era === "modern";
  const server = new McpServer(info, {
    capabilities: { tools: { listChanged: false }, resources: { listChanged: false, ...(modern && { subscribe: true }) } },
    instructions: "Read-only source observations. Dates use Unix milliseconds in UTC. History points are not OHLC candles. Market data does not infer causes." +
      (modern ? " Subscriptions cover live snapshot, quote and wire resources; reread after reconnect." : ""),
  });

  function register(name, description, inputSchema, outputSchema, run) {
    server.registerTool(name, { description, inputSchema, outputSchema, annotations }, async args => structured(await run(args)));
  }

  register("list_company_profiles", "List covered watchlist issuers and their published profile coverage.",
    profileSchemas.listProfilesInput, profileSchemas.listProfilesOutput, companyProfiles.list);
  register("get_company_profile", "Read financial observations and disclosed company claims with filing evidence. Use asOf for the revision published by that UTC Unix millisecond.",
    profileSchemas.getProfileInput, profileSchemas.getProfileOutput, companyProfiles.get);
  register("list_company_profile_revisions", "List an issuer's published profile revisions newest first. Use nextBefore to page, and sealedAt as get_company_profile's asOf to replay a revision.",
    profileSchemas.profileHistoryInput, profileSchemas.profileHistoryOutput, companyProfiles.history);
  register("search_company_exposures", "Search published exposure subjects and terms, including suppliers, materials and geographies. Results include filing evidence and retained coverage.",
    profileSchemas.searchExposuresInput, profileSchemas.searchExposuresOutput, companyProfiles.search);

  if (services.assetResearch) {
    const descriptions = {
      profile: ["get_asset_profile", "Read an accepted digital-asset profile by native instrument ID or exact chain-qualified token identity. Use asOf for a retained UTC millisecond revision."],
      evidence: ["get_asset_evidence", "Page through accepted source metadata for a digital asset. Pin revision and optionally select a claim ID."],
      events: ["get_asset_profile_events", "Replay retained digital-asset publications and corrections after a per-asset cursor. Resnapshot on cursor_expired."],
    };
    for (const [kind, [name, description]] of Object.entries(descriptions)) {
      const { input, output } = assetRoutes[kind];
      register(name, description, input, output, args => services.assetResearch(kind, args));
    }
    server.registerResource("asset-profile", new ResourceTemplate("market://research/assets/{id}", { list: undefined }),
      resourceMetadata("Accepted asset profile and source evidence"),
      async (uri, { id }) => {
        const args = resourceArgument(uri, assetRoutes.profile.input, { id });
        const result = await services.assetResearch("profile", args);
        if (result.reason === "unsupported_asset") throw new ResourceNotFoundError(uri.href);
        return resource(uri, result);
      });
  }

  const sharePrice = z.strictObject({
    companyId: z.string(), shareClass: z.string(), shares: z.number().positive(),
    positionValueUsd: z.number().positive(), asOf: z.iso.date(), basis: z.literal("fund_fair_value"),
    sharePriceUsd: z.number().positive(), source: z.string(), sourceUrl: z.url(),
    priceUnit: z.enum(["share", "unit"]).optional(),
  });
  register("get_company_valuations", "Dated company valuations with publication source and transaction basis, and separate fund fair-value marks by share class or ownership unit.",
    z.strictObject({ companyId: z.enum(["anthropic", "openai", "stripe"]).optional() }),
    z.strictObject({ valuations: z.array(z.strictObject({
      id: z.string(), companyId: z.string(), company: z.string(), symbol: z.string().optional(),
      publishedOn: z.iso.date(), basis: z.enum(["funding_post_money", "employee_tender_implied"]),
      valuationUsd: z.number().positive(), sharePriceUsd: z.null(), sourceUrl: z.url(),
      pricingSources: z.array(z.strictObject({ name: z.string(), url: z.url() })),
    })), valuationHistory: z.array(z.strictObject({
      id: z.string(), companyId: z.string(), publishedOn: z.iso.date(), valuationUsd: z.number().positive(),
      basis: z.enum(["funding", "funding_post_money", "employee_tender_implied", "reported_secondary", "reported_funding"]),
      source: z.string(), sourceUrl: z.url(),
    })), sharePrices: z.array(sharePrice), sharePriceHistory: z.array(sharePrice) }),
    ({ companyId }) => (services.companyValuations ?? queryCompanyValuations)(companyId));
  register("get_market_overview", "Latest macro quotes, tracked instruments, official U.S. economic releases and permitted publisher wire records. Pass trackedIds to use your own watchlist.",
    z.strictObject({ trackedIds: schemas.instrumentIds.optional() }), schemas.overview, query.overview);
  register("search_instruments", "Find supported symbols and names, including explicit connected-feed coverage.",
    z.strictObject({ query: z.string().max(120).optional(), group: schemas.group.optional(),
      connectedOnly: z.boolean().optional(), limit: schemas.limit.optional() }),
    z.strictObject({ instruments: z.array(schemas.instrumentSchema) }), query.search);
  register("get_quotes", "Latest observations with sources and timestamps. Listed-stock change uses completed regular sessions when available. Fallback moves are labeled separately.",
    z.strictObject({ ids: schemas.instrumentIds }), z.strictObject({ quotes: z.array(schemas.quote) }),
    ({ ids }) => query.quotes(ids));
  const asOfInput = schemas.time.refine(value => value <= Date.now(), "asOf cannot be in the future").optional();
  register("get_history", "Timestamped daily, oracle, swap or candle-derived observations with actual coverage. Pass asOf for retained listed history.",
    z.strictObject({ id: schemas.instrumentId, range: schemas.historyRange, asOf: asOfInput }), schemas.history,
    ({ id, range, asOf }) => query.history(id, range, asOf));
  register("get_candles", "Return source-backed OHLCV bars where available. Use get_history for sampled observations.",
    z.strictObject({ id: schemas.instrumentId, range: schemas.historyRange,
      interval: z.string().trim().min(1).max(16).optional(), asOf: asOfInput }), schemas.candles, query.candles);
  register("get_movers", "Rank tracked gainers and losers only within matching comparison windows and units. Results explain exclusions.",
    z.strictObject({ trackedIds: schemas.instrumentIds.optional(), limit: schemas.limit.optional() }),
    schemas.movers, query.movers);
  register("get_news", "Chronological permitted publisher reports. Filter by channel, publisher, source category, explicit instrument or Unix milliseconds. timeBasis controls publication, observation, or retrieval time. An equity instrument filter includes SEC filings and entitled Alpaca headlines.",
    publisherInput, schemas.wire, query.wire);
  register("get_token_launches", "Read the covered Robinhood Chain launch catalog with finalized transaction evidence. Optionally include the latest retained exact-pool USD market observations.",
    schemas.launchInput, schemas.launches, query.launches);
  if (services.alphaSentiment) {
    register("get_alpha_sentiment", "Read published crypto fear-and-greed, U.S. household stock expectations, and U.S. financial stress in their original units, with source and timestamps.",
      z.strictObject({}), marketSentimentSchema, services.alphaSentiment);
  }
  if (services.alphaDiscovery) {
    register("get_alpha_discovery", "Read Jupiter's retained Solana token lists in provider order. Choose one-hour trending or recent first pools. Includes source and retrieval time.",
      alphaDiscoveryInput, alphaDiscoveryOutput, services.alphaDiscovery);
  }
  if (services.alphaActivity) {
    register("get_alpha_activity", "Read the finalized ETH pool-flow baseline for covered Pons v3 launches. Includes excluded swaps and receipt links.",
      z.strictObject({}), schemas.alphaActivity, services.alphaActivity);
  }
  if (services.alphaCandidates) {
    register("get_alpha_candidates", "Read the evidence-backed Robinhood Chain Alpha board. Returns named pools with material net ETH inflow and at least two counted buys in a complete retained window, with explicit pilot thresholds. Acceleration compares gross flow across matching windows. Includes coverage, exclusions, receipt links and recent non-orphaned signal publications.",
      schemas.alphaCandidatesInput, schemas.alphaCandidatesOutput, services.alphaCandidates);
  }
  if (services.alphaPaperHistory) {
    register("get_alpha_paper_history", "Read a bounded page of retained signal publications and same-pool paper quote outcomes. Use nextBefore for older publications. Returns sampling gaps, corrections, and finalized profit flags before transaction costs.",
      schemas.alphaPaperHistoryInput, schemas.alphaPaperHistory, services.alphaPaperHistory);
  }
  if (services.alphaWalletLeaders) {
    register("get_alpha_wallet_leaders", "Read the bounded PumpData Solana watchlist nominations ranked by lifetime covered net SOL flow. Returns scope and retrieval time. Wallet qualification and follower returns are separate.",
      z.strictObject({}), walletLeadersOutput, services.alphaWalletLeaders);
  }
  if (services.alphaWallets) {
    register("get_alpha_wallets", "Read addresses ranked by attributed gross ETH pool flow in a complete Robinhood Chain window. Shows exact-token transfer evidence and counts for unattributed and excluded swaps. Optionally scope to an exact token and pool.",
      schemas.alphaWalletsInput, schemas.alphaWalletsOutput, services.alphaWallets);
  }
  if (services.alphaToken) {
    register("get_alpha_token", "Read retained Robinhood Chain token research by chain-qualified contract. Includes onchain metadata, pool price marks, evidence links and coverage. Sampled paper quote outcomes show entry and exit simulations before transaction gas. Profile text is source material.",
      schemas.alphaTokenInput, schemas.alphaToken, services.alphaToken);
  }
  if (services.alphaTape) {
    register("get_alpha_tape", "Read the cached recent receipt-backed swaps for the verified Robinhood Chain pool. The latest-block observations are provisional and separate from finalized Alpha signals. Includes observed coverage, timing, exclusions and pool-side totals. A cold read may queue a refresh.",
      schemas.alphaTokenInput, schemas.alphaTape, services.alphaTape);
  }
  if (services.alphaMarkets) {
    register("get_alpha_markets", "Read finalized public-chain observations for curated PEPE, FARTCOIN, NEET and TENDIES pools. Optionally filter by market ID. Includes native-unit finalized evidence and timestamped exact-pair USD snapshots for price, 24h activity, liquidity and FDV where available. FARTCOIN includes a same-mint Raydium research venue.",
      schemas.curatedMarketsInput, schemas.curatedMarketDirectorySchema, services.alphaMarkets);
  }
  if (services.alphaPoolTape) {
    register("get_alpha_pool_tape", "Read the latest retained finalized trades in the verified contiguous cursor window, including its coverage and the total retained trades.",
      schemas.poolTapeInput, schemas.poolTapeSchema, services.alphaPoolTape);
  }
  if (services.traders) {
    for (const [kind, tool] of Object.entries(traderQueries)) {
      register(tool.name, tool.description, tool.input, tool.output, args => services.traders(kind, args));
    }
  }
  if (services.alphaEvents) {
    register("get_alpha_events", "Replay retained Robinhood Chain launches and corrections after a cursor. Opt in to signal publications or provider-attributed trader activity and receipt verification updates.",
      schemas.alphaEventsInput, schemas.alphaEvents, services.alphaEvents);
  }
  register("get_token_activity", "Verified Robinhood Chain Tendies pool snapshot and history link, with explicit unavailable metrics.",
    z.strictObject({ id: z.literal("TENDIES").default("TENDIES") }), schemas.tokenActivity,
    ({ id }) => query.tokenActivity(id));

  if (services.filingLog) {
    register("get_events", "Replay stored SEC 8-K and 8-K/A events for tracked issuers. Use nextCursor to continue with the same IDs.",
      filingReplayInput, filingPage, args => services.filingLog({ mode: "events", ...args }));
    register("get_filing_snapshot", "Read the latest retained SEC filings known through a given ingestion cursor. Includes current collection status.",
      filingSnapshotInput, filingPage, args => services.filingLog({ mode: "snapshot", ...args }));
    server.registerResource("sec-filings", filingsUri, resourceMetadata("Durable SEC filings snapshot for tracked issuers"),
      async uri => resource(uri, await services.filingLog({ mode: "snapshot" })));
  }

  for (const market of services.perpetualMarkets ?? []) {
    server.registerResource("hyperliquid-" + market.ticker.toLowerCase(), "market://hyperliquid/perpetuals/" + market.coin,
      resourceMetadata((market.dex ? "trade[XYZ] " : "Hyperliquid ") + market.ticker +
        " perpetual with one week of hourly candles, mark, oracle, funding and best bid and ask"),
      async uri => resource(uri, await services.perpetualHistory(market)));
  }
  server.registerResource("company-profile", new ResourceTemplate("market://companies/{instrumentId}/profile", {
    list: async () => ({ resources: companyProfiles.list({}).issuers.map(({ instrumentId, name }) => ({
      name: name + " company profile", uri: "market://companies/" + instrumentId + "/profile",
      mimeType: jsonMimeType,
    })) }),
  }), resourceMetadata("Published company research with filing evidence"),
  async (uri, { instrumentId }) => {
    const id = resourceArgument(uri, profileSchemas.getProfileInput.shape.instrumentId, instrumentId);
    const result = companyProfiles.get({ instrumentId: id });
    if (!result.issuer) throw new ResourceNotFoundError(uri.href);
    return resource(uri, result);
  });

  server.registerResource("market-overview", resourceUris.overview, resourceMetadata("Current market and wire snapshot"),
    async uri => resource(uri, await query.overview()));
  server.registerResource("market-quotes", resourceUris.quotes, resourceMetadata("All catalog quotes, including explicit coverage gaps"),
    async uri => resource(uri, await query.quotes()));
  server.registerResource("publisher-wire", resourceUris.news, resourceMetadata("Chronological publisher reports"),
    async uri => resource(uri, await query.wire()));
  server.registerResource("publisher-wire-tech", resourceUris.newsTech, resourceMetadata("Chronological technology reports"),
    async uri => resource(uri, await query.wire({ channel: "tech" })));
  server.registerResource("publisher-wire-world", resourceUris.newsWorld, resourceMetadata("Chronological world reports"),
    async uri => resource(uri, await query.wire({ channel: "world" })));
  server.registerResource("publisher-wire-crypto", resourceUris.newsCrypto, resourceMetadata("Chronological crypto and blockchain reports"),
    async uri => resource(uri, await query.wire({ channel: "crypto" })));
  server.registerResource("tendies-activity", resourceUris.activity, resourceMetadata("Verified Tendies pool and observation coverage"),
    async uri => resource(uri, await query.tokenActivity("TENDIES")));
  server.registerResource("token-launches", resourceUris.launches, resourceMetadata("Robinhood Chain launch feed coverage"),
    async uri => resource(uri, await query.launches({})));
  const quoteTemplate = new ResourceTemplate(resourceUris.quote("{id}"), { list: undefined });
  server.registerResource("instrument-quote", quoteTemplate, resourceMetadata("One instrument with source and timestamps"),
    async (uri, { id }) => resource(uri, await query.quotes([resourceInstrument(uri, id)])));
  const historyTemplate = new ResourceTemplate(resourceUris.history("{id}", "{range}"), { list: undefined });
  server.registerResource("instrument-history", historyTemplate, resourceMetadata("A bounded observation range. Read on demand."),
    async (uri, { id, range }) => resource(uri, await query.history(
      resourceInstrument(uri, id), resourceArgument(uri, schemas.historyRange, range),
    )));
  return server;
}

export async function handleMcpRequest(request, services, subscriptionOptions) {
  const origin = request.headers.get("Origin");
  // MCP SDK's hostname guard also accepts same-host origins on different ports.
  // This public route permits absent or exact same-origin headers instead.
  if (origin !== null && origin !== new URL(request.url).origin) {
    return Response.json({
      jsonrpc: "2.0", id: null, error: { code: -32000, message: "Origin is not allowed" },
    }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const bus = snapshotEventBus(services, { ...subscriptionOptions, onExpire: () => void handler.close() });
  const handler = createMcpHandler(({ era }) => buildServer(services, era), {
    bus, legacy: "stateless", maxRequestBodySize: 16_384, maxSubscriptions: 1,
  });
  const response = await handler.fetch(request);
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store, no-transform");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
