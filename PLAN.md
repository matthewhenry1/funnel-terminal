# Market overview MVP

**What is happening in financial markets right now, and what information might explain it?**

Status — The deployed Overview displays source-backed observations. The deterministic fixture API remains available for testing. The U.S. Treasury supplies the daily 10-year yield, and EIA via FRED supplies the daily WTI spot price. DEX Screener supplies the Tendies pool snapshot on Robinhood Chain. Chainlink reference feeds on HyperEVM supply BTC, ETH, SOL and HYPE. The Federal Reserve Board supplies official wire items. Chainlink reference feeds on BNB Chain cover the seven tracked equities and spot gold. Additional benchmarks and news need sources with public-display rights.

Build a permissionless, read-only experience for people and MCP clients. Someone opening the page should be able to identify the main moves, inspect their timing and find relevant reporting within five seconds. An MCP client should be able to obtain the same evidence and subscribe to changes without opening a browser. Present possible context without implying causation.

## First milestone

Design one coherent market session using clearly marked synthetic data. Show the S&P 500 moving, a daily Treasury yield, NVIDIA, Bitcoin, a geopolitical headline and a newly launched Robinhood Chain token together. Keep every surface unbranded. Funnel is a repository codename only.

- Put a compact macro strip above one large interactive chart and a chronological wire. Give the chart and headlines the most space.
- Add a dense sortable watchlist with thin sparklines, all four crypto assets and a short discovery list. Keep detail contextual.
- Demonstrate a quote change, a headline arriving and a new token appearing through deterministic fixture replay. Let reviewers pause and restart the sequence. Use a single simulated clock.
- Include delayed, daily, stale, missing and empty states. Show when each value was observed. Never display missing values as zero.
- Verify desktop and mobile layouts, keyboard access, reduced motion and light and dark modes. Confirm chart labels, units and timeframes stay readable at narrow widths.

**Review gate** — walk through the session and confirm that a reader can identify a move, inspect its units and freshness, and open relevant context. Use that feedback to finalize service contracts before connecting providers.

## Product surface

| View | What the user can do |
| --- | --- |
| Overview | Scan cross-market moves, select a chart subject and follow the wire without losing the watchlist. |
| Markets | Search instruments, add or remove supported equities and inspect any asset through one detail view with chart ranges, statistics, related headlines, source, freshness and applicable chain activity. |
| Discover | Switch between New, Trending and Accumulating on Robinhood Chain. Sort by age, market cap, liquidity, volume, price change and unique buyers. Inspect launches, winners, losers and volume acceleration. |
| Wire | Follow a continuously updated timeline filtered by Global, Markets, Geopolitics or Crypto. Open the original publication or a related instrument. |

Use Apple Stocks, Apple Weather, macOS Control Center and Linear as references. Keep Bloomberg-like density with restrained typography, tabular figures, monochrome backgrounds, minimal borders and thin chart lines. Reserve Liquid Glass for navigation and overlays. Use signs alongside restrained red and green. Avoid oversized cards and excessive gradients. The proposed frontend is React, TypeScript and Vite with Kumo primitives where useful.

## Coverage

| Group | Initial universe |
| --- | --- |
| Macro · 8 | S&P 500 (SPX), Nasdaq-100 (NDX), Dow Jones (DJI), gold (XAU or labeled GLD proxy), WTI crude, US 10-year Treasury yield (US10Y), US Dollar Index (DXY), VIX |
| Equities · 7 | AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA |
| Crypto · 4 | BTC, ETH, SOL, HYPE |
| Discovery | Robinhood Chain only |
| Reporting | One combined wire with attribution and original links |

Allow additional supported equities through the watchlist. Keep movers scoped to tracked instruments and token rankings scoped to the chain. State comparison windows. Show yields in percent and yield changes in basis points. Keep daily observations distinct from intraday quotes and actual benchmarks distinct from ETF proxies. Exclude incomparable units from rankings.

## Shared data model

Start with six domain primitives. Derive view models, rankings and chart summaries from them.

| Primitive | Responsibility |
| --- | --- |
| `Instrument` | Stable identifier, symbol, class, unit and any proxy relationship |
| `Quote` | Latest observed value and comparison basis |
| `Candle` | Time-bucketed open, high, low, close and optional volume |
| `NewsItem` | Headline, original link, publication, category and related instrument IDs |
| `ChainEvent` | Chain, transaction and log identity, token, action and observed quantities |
| `Watchlist` | User-selected instrument IDs, initially stored locally |

Every observation carries `source`, `observedAt`, optional `publishedAt`, `freshness` (live, delayed or daily) and `isStale`. Use Unix milliseconds in UTC. Track receipt time separately. Define staleness per feed, trading calendar and expected update cadence. Preserve the last known timestamp during outages.

## Event delivery

The browser and MCP share a single flow from incoming observations to queryable state. Support polling upstream when a provider lacks streaming. Clients should be able to receive updates without repeatedly querying every instrument.

1. Normalize provider responses or replayed fixtures through adapters. Validate identity, units and observation time. Mark simulated data explicitly.
2. Append accepted events with an event ID, topic, entity ID, schema version and ordered cursor. Deduplicate retries. Retain historical onchain records for future analysis and account for chain reorganizations.
3. Update shared read models before notifying subscribers. Late events can correct history without rolling the current quote backward. Recompute affected movers, candles and discovery rankings.
4. Serve snapshots and their cursor through shared queries. Stream browser changes over server-sent events. Expose subscribable MCP resources for the overview, instrument quotes, wire and chain activity. Send `notifications/resources/updated` to subscribed clients so they can reread affected resources. Keep query tools usable for clients without subscription support.
5. On reconnect, resume from a retained cursor where supported. If a gap cannot be replayed, fetch a fresh snapshot and re-establish subscriptions. Handle duplicate delivery idempotently.

**Acceptance test** — start a browser and MCP client on the same snapshot. Replay a price change, duplicate it, disconnect one client, then publish a headline and token launch. After reconnect, both clients must agree on IDs, values, timestamps and freshness with no duplicate rows. Verify that unrelated subscriptions remain quiet.

## Eight read-only MCP tools

| Tool | Scope |
| --- | --- |
| `get_market_overview` | Snapshot of macro and tracked markets with an as-of cursor |
| `search_instruments` | Supported symbols and names, including proxy identity |
| `get_quotes` | One or many instrument IDs with units and freshness |
| `get_candles` | Instrument, time range and interval |
| `get_movers` | Tracked gainers and losers over a defined window |
| `get_news` | Chronological reporting filtered by category, instrument or time |
| `get_token_launches` | Recent Robinhood Chain launches |
| `get_token_activity` | Token trading, liquidity, buyer activity and volume changes |

Use identical service methods for UI and MCP. Accept explicit tracked IDs from clients instead of assuming access to browser storage. Validate inputs and return structured errors, partial availability and source metadata. Resource subscriptions complement these eight tools.

## Delivery sequence

| Milestone | Done when |
| --- | --- |
| 01 · Design | Reviewers can explore the mocked Overview and replay the session across both themes. |
| 02 · Contracts | Six primitives, provider interfaces and event processing pass ordering, deduplication and stale-data tests. |
| 03 · Markets | Each core instrument has a verified source mapping or explicit coverage gap. Quotes and history retain units, comparison windows and timestamps. |
| 04 · MCP | Eight tools are discoverable. Shared queries and resource subscriptions pass parity and reconnect tests. Label fixture-backed capabilities until their feeds are connected. |
| 05 · Detail | One reusable Markets view supports chart ranges, statistics, watchlist changes and source inspection across asset classes. |
| 06 · Wire | Deduplicated headlines arrive in publication order with working article links, filters and instrument associations. |
| 07 · Discovery | Robinhood Chain events persist and replay. Document ranking windows, minimum liquidity, buyer counting and volume acceleration before enabling live rankings. |

## Provider and cost constraints

Target **$5–15 per month**. Treat pricing and availability as assumptions until verified. Before integrating a source, check symbol coverage, delay, rate limits, attribution, public display and MCP redistribution rights. Keep upstream credentials server-side. Bound RPC calls, retention costs and request rates without requiring end-user accounts.

| Candidate | Role |
| --- | --- |
| FRED | Macro series, indexes and daily rates |
| Alpaca | Equities and explicitly labeled ETF proxies |
| Kraken | Crypto prices and candles |
| GDELT and primary-source RSS | Global reporting and original publications |
| Alchemy | Robinhood Chain RPC and historical collection |
| DEX Screener | Supplemental discovery and liquidity context |
| Cloudflare | Worker hosting, event distribution and persistence using the cf CLI |

## Outside the MVP

Defer market-wide screening, wallet intelligence, liquidation tracking, derivatives, prediction markets, social sentiment, fundamental analysis, advanced indicators, wallet creation, trading, custom authentication, generated summaries, AI agents and additional chains. Retain the onchain history needed for later analysis.
