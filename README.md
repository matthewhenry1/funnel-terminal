# funnel-terminal

**What is happening in financial markets right now, and what information might explain it?**

Terminal is a market overview for people and agents. The browser and MCP use shared market queries, source timestamps, and explicit coverage states.

The MVP covers 19 core instruments, Robinhood Chain and one chronological newswire. The repository name is provisional.

## First milestone

Design a working Overview with representative mock data. Put the interactive chart and wire first. A reader should be able to identify the main market moves, see potentially relevant headlines and tell how fresh the observations are within five seconds.

See [PLAN.md](./PLAN.md) for milestones, [DESIGN.md](./DESIGN.md) for the visual system, and [AGENTS.md](./AGENTS.md) for engineering conventions.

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
- The Wire combines Federal Reserve monetary-policy releases, BEA releases, White House
  statements, and licensed Global Voices excerpts with per-publisher attribution and filtering.
- `GET /api/history?id=TSLA&range=1M` returns timestamped points and requested versus
  observed coverage. The allowed ranges are `1D`, `1W`, `1M`, and `ALL`. Treasury and WTI charts
  use daily releases, and their 1D view selects the last published day. Tendies charts use actual Uniswap swap observations in WETH per token.
  Equity, gold, and major crypto history uses sampled oracle observations. All covers
  the published Treasury and WTI archives. Other All ranges report the available sampled
  coverage. Tendies can show timestamped last-known swaps during a provider outage.

Use Command or Ctrl + K to open ticker search. Arrow keys select a result, Enter opens
the instrument and Escape closes search. Command or Ctrl + B expands or collapses the left navigation.
Reorder the watchlist with its grips, Alt + Up/Down, or the move menu. Manual order is
stored in the browser.

Run `npm test`, `npm run typecheck` and `npm run build` before deployment.
After confirming authentication with `npx cf auth whoami`, set `OVERVIEW_HOSTNAME` to
the intended Cloudflare custom hostname when running `npx cf deploy`.

## MCP

Connect a Streamable HTTP client to `/mcp` on the Terminal host. See [Market data MCP](src/mcp/README.md) for tool coverage, read-only resources, and supported protocol versions.

## Planned event delivery

Start with deterministic replay. When ingestion begins, use Cron Triggers for polling
and Queues for retries. A Durable Object can serialize updates, retain a replay cursor
in SQLite and notify browser and MCP subscribers after committing each change.
Use D1 for historical queries if needed. No resources are provisioned by this scaffold.
