# funnel-terminal

**Terminal is an MCP-first market data service for people and durable agents.** Its job is to tell a watchlist owner what changed, when it became known, which sources confirm it and where the instrument can actually trade.

The goal is continuous coverage across listed equities, tokenized exposure, crypto, rates and global news. A reader should be able to understand a move in five seconds. An agent should be able to reconstruct the same evidence after being offline. Both need source timestamps, market sessions, liquidity, corrections and explicit gaps. A nearby headline alone never explains a move.

## The workflow we are building

1. A filing, wire alert, market move or liquidity change reaches the service even when no dashboard is open.
2. A durable agent receives a watchlist event and uses MCP to inspect the original evidence, related news, price history, macro context and venue depth.
3. The agent checks the exact security or token, market status, data age and cost for the intended size. Missing evidence must be visible enough to support abstaining.
4. Any trade happens in a separately authorized execution system. Terminal remains read-only and holds no trading keys.

**Today** the [production MCP endpoint](https://terminal.matthewhenry.dev/mcp) serves read-only research tools and short-lived change notifications. The browser is a client of the same underlying services. Durable replay starts with SEC filings for NVIDIA and Apple. Comprehensive company reporting, order books and cross-chain stock coverage are still open.

Browse the [project documentation](docs/). Start with the [agent readiness review](docs/AGENT-READINESS.md) for verified gaps and the first end-to-end test. See [SOURCES.md](docs/SOURCES.md) for feed decisions, [PLAN.md](docs/PLAN.md) for MVP scope, [DESIGN.md](docs/DESIGN.md) for presentation and [AGENTS.md](AGENTS.md) for engineering conventions.

## Setup

Terminal uses the same Alpaca configuration on the local and hosted URLs. The dashboard and MCP share delayed consolidated equity bars and optional ticker-specific headlines. See [Terminal setup](docs/PERSONAL-SETUP.md) for credentials and feed verification.

## Local development

Run `npm ci`, then `npm run dev` to start the Cloudflare Worker with cf and Vite.
Open the root route for source-backed observations. Instruments without a connected
provider show no quote. `GET /api/market-data` returns the observations used by the browser.
`GET /api/overview?cursor=0` still serves deterministic test fixtures at cursors 0 through 3.
`GET /health` checks the Worker.

The market-data route identifies upstream failures and unavailable values per instrument.
Source attribution is visible in the instrument detail. The browser checks for updates
every minute.

- U.S. Treasury and EIA WTI daily data use their published observation dates. WTI uses FRED
  with an attributed public-domain DataHub fallback.
- Tendies price, liquidity and volume come from the most liquid DEX Screener pool with
  Tendies as the base token on Robinhood Chain. If the indexer is unavailable, the app
  derives the USD estimate from a verified Uniswap pool and the Chainlink ETH/USD reference
  read at the same Robinhood Chain block. Each source has its own timestamp and metrics.
- Chainlink USD reference feeds on HyperEVM cover BTC, ETH, SOL and HYPE. Changes are measured
  against the previous oracle update. Chart points are available oracle rounds.
- Chainlink reference feeds on BNB Chain cover the seven tracked U.S. equities and spot
  gold. Equity values are oracle references, with the oracle update timestamp.
- Markets includes Fed, BEA, BLS and EIA releases. World includes White House and Global Voices
  items and attempts AP and Reuters discovery through GDELT. Tech includes Hacker News.
  Supported company queries surface SEC 8-K filings and amendments.
- `GET /api/history?id=TSLA&range=1M` returns timestamped points and requested versus
  observed coverage. The allowed ranges are `1D`, `1W`, `1M`, and `ALL`. Treasury and WTI charts
  use daily releases, and their 1D view selects the last published day. Tendies charts use actual Uniswap swap observations in WETH per token.
  Configured Alpaca stock and ETF series include OHLC bars for candlesticks. Reference history
  for gold, Anthropic and short-range crypto uses sampled oracle observations.
  All covers the published Treasury and WTI archives and the Coin Metrics Community daily USD
  archives for BTC, ETH, SOL and HYPE. See [source coverage and license](docs/SOURCES.md#daily-crypto-archives).
  Other All ranges report the available sampled coverage. Tendies can show timestamped last-known
  swaps during a provider outage.

Use Command or Ctrl + K to open ticker search. Arrow keys select a result, Enter opens
the instrument and Escape closes search. Command or Ctrl + B expands or collapses the left navigation.
Reorder the watchlist with its grips, Alt + Up/Down, or the move menu. Custom order is
stored in the browser.

Run `npm test`, `npm run typecheck` and `npm run build` before deployment.
Use the [Cloudflare deployment command](AGENTS.md#run-and-deploy-terminal) to bind
the same provider settings as Worker secrets.

## MCP

Connect a Streamable HTTP client to `/mcp` on the Terminal host. See [Market data MCP](docs/MCP.md) for tool coverage, read-only resources, and supported protocol versions.

## Filing event pilot

The nine tracked SEC issuers use scheduled submissions polling and a SQLite-backed Durable Object. MCP can recover retained filing events and read the filing snapshot at an ingestion cursor. One optional NVIDIA webhook can wake a durable agent. See the [delivery contract](docs/MCP.md#filing-event-pilot) and [Wire source review](docs/WIRE-SOURCES.md). Market-wide replay and point-in-time price and news histories remain roadmap items.
