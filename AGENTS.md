# Project instructions

Read [PLAN.md](docs/PLAN.md) before starting work. It defines MVP scope, delivery order and acceptance criteria. Update the plan when scope changes. Supporting references live in [docs/](docs/).

We are rapid prototyping. Run the same application and expose the same prototype features locally and on the hosted domain. Do not hide prototype features behind build-mode checks, production-only flags or a separate hosted approval step. Label simulated data and behavior in the interface. When deployment is requested, run the applicable checks, deploy to the configured Cloudflare Worker and verify the hosted result.

**What is happening in financial markets right now, and what information might explain it?**

Every MVP feature should help answer that question through the UI, MCP or both. Distinguish reported facts from possible explanations. A headline near a price move does not establish causation.

Funnel is a working codename. Keep `funnel-terminal` as the repository slug. Use Terminal only if a scaffold requires a placeholder. Keep the interface unbranded.

## Start with the presentation

The first milestone is a working, mocked Overview. Design the browser experience before ingestion infrastructure. Treat MCP as an equal consumer from the first mock. Model data that can be queried without a browser and keep formatting out of the service layer.

Use representative, clearly labeled fixtures. Show a daily Treasury yield, an equity such as NVIDIA, Bitcoin, a geopolitical headline and a newly launched Robinhood Chain token together. Include delayed, stale and unavailable values. Within five seconds the reader should see what moved, what was reported and how current the data is.

### Visual direction

Combine Bloomberg’s information density with Apple’s restraint. Draw from Apple Stocks, Apple Weather, macOS Control Center and Linear.

- Use Liquid Glass for navigation and overlays. Keep data surfaces legible in native light and dark modes.
- Use an SF Pro–inspired system font stack, tabular numbers, subtle monochrome backgrounds, thin sparklines, minimal borders and restrained red and green. Pair color with signs or labels.
- Avoid oversized dashboard cards, heavy gradients and crypto-specific styling. Preserve visible keyboard focus, reduced-motion preferences and usable layouts on narrow screens.
- Proposed frontend stack is React, TypeScript and Vite with Cloudflare Kumo primitives where helpful. Keep styling independent of provider and MCP code.

### Research views

1. **Overview** is the always-open page. Prioritize one large interactive chart and chronological newswire. Include a compact horizontal macro strip, dense sortable watchlist with sparklines, all four crypto assets and a short onchain discovery list.
2. **Markets** uses one reusable instrument detail component across asset classes. Show the latest value and change, chart, timeframe controls, relevant statistics, related news, optional onchain activity, source and freshness.
3. **Alpha** covers Robinhood Chain only and incorporates Discover. Provide Accumulating, New, Trending and Wallets views. Use the [Alpha plan](ALPHA-PLAN.md) for index coverage, wallet qualification, candidate rules and evaluation.
4. **Wire** continuously presents headlines chronologically. Filter by Global, Markets, Geopolitics or Crypto. Link each headline to its original publication and related instruments to Markets. No generated summaries.

Keep other research interactions contextual. Trade is a prototype workspace. Its first walkthrough uses simulated trading for one Robinhood Chain stock-token pair with a browser-local ledger. See the [Trade plan](docs/TRADE-PLAN.md).

## Market universe

Start with 19 core instruments, one chain and one wire.

| Group | Instruments |
| --- | --- |
| Macro (8) | S&P 500 (SPX), Nasdaq-100 (NDX), Dow Jones Industrial Average (DJI), gold (XAU or GLD proxy), WTI crude, US 10-year Treasury yield (US10Y), US Dollar Index, VIX |
| Equities (7) | Apple (AAPL), Microsoft (MSFT), NVIDIA (NVDA), Amazon (AMZN), Alphabet (GOOGL), Meta (META), Tesla (TSLA) |
| Crypto (4) | Bitcoin (BTC), Ethereum (ETH), Solana (SOL), Hyperliquid (HYPE) |

Allow any supported equity on the watchlist. Rank gainers and losers within the tracked universe only. Keep onchain rankings scoped to Robinhood Chain. Label comparison periods and units.

Preserve instrument identity across UI and MCP. Explicitly label ETF proxies and distinguish them from index or spot values. Identify daily observations separately from intraday prices. Display yields as percentages and yield changes in basis points. Never silently substitute a proxy or present missing values as zero.

## Shared data contract

Start with six primitives. Derive other views and metrics from them.

| Primitive | Responsibility |
| --- | --- |
| `Instrument` | Stable identity, asset class and measurement unit |
| `Quote` | Latest observed value |
| `Candle` | Historical values over an interval |
| `NewsItem` | Reported headline, original URL and related instruments |
| `ChainEvent` | Observed onchain activity |
| `Watchlist` | User-selected instruments |

Every observation carries this metadata. Document timestamp units and source-specific staleness rules before connecting providers.

```typescript
interface ObservationMetadata {
  source: string;
  observedAt: number;
  publishedAt?: number;
  freshness: "live" | "delayed" | "daily";
  isStale: boolean;
}
```

Preserve historical chain events and their collection timestamps for Alpha wallet analysis. Start with attributable trades and reproducible evidence for covered Robinhood Chain tokens.

## MCP contract

Follow the [event delivery contract](docs/PLAN.md#event-delivery). Browser updates, MCP resource subscriptions and the eight query tools must agree on the same version of each observation. Test replay, reconnects and duplicate delivery.

Use the same service methods for browser and MCP queries. Define structured inputs and outputs, stable identifiers, clear error behavior and source metadata. Keep these eight tools independent of AI and the frontend.

MCP clients call Terminal's `/mcp` endpoint for stored observations. Worker collectors own provider credentials, polling and backfill. A cache miss can queue ingestion while the current tool call returns the coverage already stored.

| Tool | Purpose |
| --- | --- |
| `get_market_overview` | Macro and market snapshot |
| `search_instruments` | Search supported instruments |
| `get_quotes` | Latest observations for one or many instruments |
| `get_candles` | Historical values by interval and timeframe |
| `get_movers` | Tracked gainers and losers over a stated window |
| `get_news` | Filter the chronological wire |
| `get_token_launches` | Recent Robinhood Chain launches |
| `get_token_activity` | Token trading and liquidity activity |

Test tool discovery and calls independently of the UI. For equivalent queries compare identifiers, values, timestamps and freshness across both interfaces. Cover empty results, partial data and provider errors. Avoid separate tools for individual indicators.

## Provider plan

Target $5–15 per month, subject to RPC volume and storage. These are integration candidates and budget assumptions. Verify coverage, licensing, latency, limits and cost before connecting each source.

| Provider | Intended role |
| --- | --- |
| FRED | Macro observations, indexes and rates |
| Alpaca | Equities and clearly marked ETF proxies |
| Kraken | Crypto prices |
| GDELT | Global news discovery |
| RSS | Primary-source headlines for the same wire |
| Alchemy | Robinhood Chain RPC |
| DEX Screener | Supplemental token discovery |
| Cloudflare | Application infrastructure |

## Delivery order

1. Design system, navigation and mocked market Overview.
2. Shared financial primitives and provider interfaces.
3. Live macro, equities and crypto integrations.
4. MCP server exposing those same services.
5. Interactive charts and reusable instrument detail.
6. Wire ingestion and presentation.
7. Robinhood Chain collection, discovery and Alpha wallet research.

Defer market-wide screening, cross-chain wallet intelligence, liquidation tracking, derivatives, prediction markets, social sentiment, fundamental analysis, advanced indicators, wallet creation, trading, custom authentication, AI agents and multichain discovery.

## Engineering workflow

- Respect the requested scope. A discussion of product direction or a documentation change does not authorize starting the next milestone.
- Use repository-relative paths. Keep device-specific details out of tracked files and commit messages.
- Use native Git operations. Inspect branch, status, remotes and diff before changes. Preserve unrelated work, stage explicit paths, check the staged diff and make focused commits. Rewrite shared history only on explicit instruction and check the remote head first.
- Use Cloudflare `cf` exclusively with `cloudflare.config.ts`. No Wrangler. Verify the account with `cf auth whoami` before account operations. Keep credentials, local environment files and generated output out of Git.
- Run applicable checks for each change. For UI work test desktop, mobile, keyboard interaction and both color schemes. Report local tests, GitHub publication and Cloudflare deployment separately.

### Run and deploy Terminal

Local development and Cloudflare run the same app, with the same provider configuration for the dashboard and MCP. Keep provider selection independent of the request hostname. For [Alpaca setup and verification](docs/PERSONAL-SETUP.md), use one ignored `.dev.vars` file. `npm run dev` reads it locally, and `cf deploy --secrets-file .dev.vars` binds its values as Worker secrets.

Run the following from the repository root. Confirm that `cf auth whoami` shows the intended Cloudflare account before deploying.

```sh
npx cf auth whoami
OVERVIEW_HOSTNAME=terminal.matthewhenry.dev \
  OVERVIEW_WORKER_NAME=funnel-terminal \
  npx cf deploy --secrets-file .dev.vars
```

Keep `.dev.vars` out of Git. The Alpaca entitlement must cover distribution through the hosted dashboard and MCP for as long as those feeds are served.
