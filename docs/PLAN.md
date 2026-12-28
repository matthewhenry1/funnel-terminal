# Market overview MVP

**What is happening in financial markets, and what have the sources published?**

## Intent and scope

The [project objective](../README.md) is continuous watchlist intelligence through MCP. The [agent readiness review](AGENT-READINESS.md) compares that objective with production and proposes a first durable filing alert. Prioritize a verifiable event-to-research path in the next planning review. Start direct Reuters and AP sourcing work in parallel. The [Trade workspace plan](TRADE-PLAN.md) defines the first paper-trading tab and the separate Robinhood Chain executor.

Status — The deployed Overview displays source-backed observations. The deterministic fixture API remains available for testing. The U.S. Treasury supplies the daily Treasury curve, and EIA via FRED supplies WTI and Brent spot. Wire shows scheduled U.S. releases and the latest reported readings. The browser prefers DEX Screener for Tendies and falls back to the Robinhood Chain pool. MCP uses the pool. Chainlink reference feeds on HyperEVM supply BTC, ETH, SOL and HYPE. The Wire combines Federal Reserve monetary-policy releases, Bureau of Economic Analysis releases, White House statements, and Global Voices reporting. Chainlink reference feeds on BNB Chain cover the seven tracked equities and spot gold. SPX, NDX, DJI, DXY and VIX have no connected official source. The Wire adds source-backed reporting with publisher attribution. The remaining source candidates below are proposals for review.

Prioritize an owner-operated, read-only app with the same provider configuration locally and on the hosted URL. Someone opening the page should be able to scan market observations and the latest reporting from selected publishers within five seconds. An MCP client should be able to query the same source records and subscribe to changes without opening a browser.

See the [Overview redesign plan](OVERVIEW-REDESIGN.md) for visual changes and review criteria. The [desktop header and watchlist design](DESIGN.md#interaction-and-review) defines the Movers ribbon and optional type filter.

The [Market data implementation plan](MARKET-DATA-IMPLEMENTATION.md) defines source selection by instrument type, shared collection and the work needed to meet the [Research MVP](RESEARCH-MVP.md) replay and coverage targets.

The [Alpha plan](../ALPHA-PLAN.md) adds Robinhood Chain wallet and accumulation research to the discovery milestone. Listed-market research tests whether an agent can recover a filing and compare the equity's subsequent move with SPY. Alpha tests whether historical wallet outcomes improve candidate selection over ordinary accumulation, volume acceleration and new launches. Both require retained evidence as it was known at the time. See the [Alpha research question and source review](ALPHA-RESEARCH.md).

## Configured data feeds

Use the account's Alpaca entitlement for historical SIP bars for listed U.S. equities, SPY and QQQ. Request data at least 15 minutes behind the market and use completed daily bars for session comparisons. Keep the ETF identities separate from their benchmarks. Leave Massive out of the default setup. Its free end-of-day tier is worth revisiting if an entitlement test exposes a specific symbol or history gap that Alpaca cannot cover.

Use Alpaca News for the selected symbol in Company news and MCP instrument queries. Keep SEC records in Company filings. Share Alpaca bars and headlines through the hosted dashboard and MCP only while the account's redistribution entitlement covers both. Poll the GDELT Article List RSS every two minutes and share preferred publishers' headlines and original links through the dashboard and MCP. Label GDELT's discovery time and Terminal's first retrieval time separately from publication. Deduplicate repeated deliveries and canonical URLs while keeping separate reports. Use GDELT DOC only for the existing discovery evaluation. Google News stays a browser search link. Validate Kraken spot candles separately.

Configure Alpaca once for the dashboard and MCP. The dev server reads the provider credentials from `.dev.vars` and the Cloudflare deploy command binds those same values as Worker secrets. Keep credential fields out of responses and stop serving Alpaca data when the applicable entitlement ends. Test provider failures, stale observations and fallback attribution without mixing bars across feeds. Keep configuration out of MCP write tools. See [Terminal setup](PERSONAL-SETUP.md).

## First milestone

Design one coherent market session using clearly marked synthetic data. Show the S&P 500 moving, a daily Treasury yield, NVIDIA, Bitcoin, a geopolitical headline and a newly launched Robinhood Chain token together. The header pairs the provided Tomahawk mark with the lowercase terminal wordmark. Together they refresh the current page and retain the selected instrument. External Wire links open in a new tab. Funnel is a repository codename only.

- Put a compact macro strip above one large interactive chart and a chronological wire. Give the chart and headlines the most space.
- Add a dense sortable watchlist with thin sparklines, all four core crypto assets and a short discovery list. Keep detail contextual.
- Demonstrate a quote change, a headline arriving and a new token appearing through deterministic fixture replay. Let reviewers pause and restart the sequence. Use a single simulated clock.
- Include delayed, daily, stale, missing and empty states. Show when each value was observed. Never display missing values as zero.
- Verify desktop and mobile layouts, keyboard access, reduced motion and light and dark modes. Confirm chart labels, units and timeframes stay readable at narrow widths.

**Review gate** — walk through the session and confirm that a reader can identify a move, inspect its units and freshness, and inspect a headline and its provenance. Use that feedback to finalize service contracts before connecting providers.

## Product surface

| View | What the user can do |
| --- | --- |
| Overview | Scan cross-market moves, select a chart subject and follow the wire without losing the watchlist. |
| Markets | Search instruments, add or remove supported equities and inspect any asset through one detail view with chart ranges, statistics, source, freshness and applicable chain activity. Show publisher-supplied instrument associations when available. |
| Alpha | Switch between Accumulating, New, Trending and Wallets on Robinhood Chain. Inspect launch records, activity, coverage and the evidence behind wallet or token rankings as those capabilities become available. |
| Wire | Read a chronological timeline of approved sources. Filter by publisher and by Global, Markets, Geopolitics or Crypto when source metadata supports the filter. Read permitted publisher text in-app and use the original URL for attribution. |

Use Apple Stocks, Apple Weather, macOS Control Center and Linear as references. Keep Bloomberg-like density with restrained typography, tabular figures, monochrome backgrounds, minimal borders and thin chart lines. Use Liquid Glass selectively for interactive surfaces and overlays. Use signs alongside restrained red and green. Avoid oversized cards and excessive gradients. The proposed frontend is React, TypeScript and Vite with Kumo primitives where useful.

The sticky toolbar and market ribbon share the page background. Keep the inset search field and thin ticker separators. Use glass on the selected ticker, active controls and overlays, with subtle translucency on the side panels. The Overview arranges its panels automatically at desktop, tablet and phone widths. At tablet widths both feeds sit beneath the full-width chart. On phones the chart, Watchlist and Wire stack. On desktop, drag either divider or use arrow keys to resize, and activate it to collapse or restore its panel. The Watchlist progressively drops trend, change and price as it narrows. Company names and tickers stay visible until the Watchlist snaps to a 66px logo rail. Custom order supports reordering at every width. Remember widths and visibility locally. Keep all five ribbon markets visible on phones. The watchlist uses neutral selections and sparklines so signed price changes carry the directional color. Retain source, unit and freshness labels. Keep native chart axes borderless with horizontal gridlines. Reuse the header mark as the favicon. Use brief transitions and honor reduced-motion and reduced-transparency preferences.

## Coverage

| Group | Initial universe |
| --- | --- |
| Macro benchmarks | S&P 500 (SPX), Nasdaq-100 (NDX), Dow Jones (DJI), gold (XAU or labeled GLD proxy), WTI and Brent spot, U.S. Treasury curve and spreads, US Dollar Index (DXY), VIX |
| Benchmark ETFs · 2 | SPY and QQQ have separate USD reference quotes and track SPX and NDX, respectively |
| Equities · 7 | AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA |
| Crypto · 4 | BTC, ETH, SOL, HYPE |
| Discovery | Robinhood Chain only |
| Reporting | One chronological wire with publisher names, publication times and authorized in-app content |

Allow additional supported equities through the watchlist. Keep movers scoped to tracked instruments and token rankings scoped to the chain. State comparison windows. Show yields in percent and yield changes in basis points. Keep daily observations distinct from intraday quotes and actual benchmarks distinct from ETF proxies. Exclude incomparable units from rankings.

Track SpaceX as Nasdaq-listed SPCX. The watchlist and instrument search expose it alongside other listed companies. Use the labeled TradingView chart when the Massive equity entitlement is absent. OpenAI and Stripe open to whole-company valuation charts with dated and sourced transactions. Keep per-share fund marks in a separate disclosure. Gold opens to the Chainlink spot reference series in the shared chart and links to OANDA spot candlesticks on TradingView.

## Shared data model

Start with six domain primitives. Derive view models, rankings and chart summaries from them.

| Primitive | Responsibility |
| --- | --- |
| `Instrument` | Stable identifier, symbol, class, unit and any proxy relationship |
| `Quote` | Latest observed value and comparison basis |
| `Candle` | Trade-derived open, high, low, close and optional volume with interval, venue, instrument and completion status |
| `NewsItem` | Publisher item ID, headline, original URL, published and retrieved times, optional publisher-provided excerpt, category and explicit instrument IDs |
| `ChainEvent` | Chain, transaction and log identity, token, action and observed quantities |
| `Watchlist` | User-selected instrument IDs, initially stored locally |

Every observation carries `source`, `observedAt`, optional `publishedAt`, `freshness` (live, delayed or daily) and `isStale`. Use Unix milliseconds in UTC. Track receipt time separately. Define staleness per feed, trading calendar and expected update cadence. Preserve the last known timestamp during outages.

## Event delivery

The browser and MCP use shared market, history and Wire queries. The deployed read-only MCP endpoint gives modern clients bounded snapshot-change subscriptions. Reconnect by reading a fresh snapshot. The filing pilot implements a retained log and a replay cursor for NVDA and AAPL SEC current reports. Broader event coverage and browser streaming are planned. See the [filing event contract](MCP.md#filing-event-pilot). Support polling upstream when a provider lacks streaming. Clients should be able to receive updates without repeatedly querying every instrument.

One scheduled collector refreshes the shared market snapshot. Existing readers get the stored snapshot while refresh runs in the background. First-time history and company requests coalesce by instrument and range or company, with a separate polling budget for AP and Reuters discovery. Browser and MCP read the same stored observations. Retained history includes its collection timestamp. Snapshot updates can drive MCP notifications, while retained market event replay remains a separate milestone.

1. Normalize provider responses or replayed fixtures through adapters. Validate identity, units and observation time. Mark simulated data explicitly.
2. Append accepted events with an event ID, topic, entity ID, schema version and ordered cursor. Deduplicate retries. Retain historical onchain records for future analysis and account for chain reorganizations.
3. Update shared read models before notifying subscribers. Late events can correct history without rolling the current quote backward. Recompute affected movers, candles and discovery rankings.
4. Serve snapshots and their cursor through shared queries. Stream browser changes over server-sent events. Expose subscribable MCP resources for the overview, instrument quotes, wire and chain activity. Send `notifications/resources/updated` to subscribed clients so they can reread affected resources. Keep query tools usable for clients without subscription support.
5. On reconnect, resume from a retained cursor where supported. If a gap cannot be replayed, fetch a fresh snapshot and re-establish subscriptions. Handle duplicate delivery idempotently.

**Acceptance test** — start a browser and MCP client on the same snapshot. Replay a price change, duplicate it, disconnect one client, then publish a headline and token launch. After reconnect, both clients must agree on IDs, values, timestamps and freshness with no duplicate rows. Verify that unrelated subscriptions remain quiet.

## Read-only MCP tools

| Tool | Scope |
| --- | --- |
| `get_market_overview` | Snapshot of macro and tracked markets, U.S. release schedules and readings, and an opaque revision |
| `search_instruments` | Supported symbols and names, including proxy identity |
| `get_quotes` | One or many instrument IDs with units and freshness |
| `get_history` | Source-backed observations across 1D, 1W, 1M and All |
| `get_company_valuations` | Dated whole-company valuation history with source and transaction basis, latest issuer disclosures, and fund fair-value marks by share class |
| `get_candles` | Instrument, time range and interval with venue, observed coverage, units and partial-bar status |
| `get_movers` | Tracked gainers and losers over a defined window |
| `get_news` | Chronological records filtered by publisher, time or explicit source-provided categories and instrument IDs |
| `get_token_launches` | Recent Robinhood Chain launches |
| `get_token_activity` | Token trading, liquidity, buyer activity and volume changes |
| `get_events` | Retained SEC 8-K and 8-K/A events after a cursor, filtered to requested pilot issuers |
| `get_filing_snapshot` | Filing evidence at an optional ingestion cursor, with current collection coverage |

Use shared service methods across UI and MCP. Accept explicit tracked IDs from clients instead of assuming access to browser storage. Validate inputs and return structured errors, partial availability and source metadata. Resource subscriptions complement these tools.

## Delivery sequence

| Milestone | Done when |
| --- | --- |
| 01 · Design | Reviewers can explore the mocked Overview and replay the session across both themes. |
| 02 · Contracts | Six primitives, provider interfaces and event processing pass ordering, deduplication and stale-data tests. |
| 03 · Markets | Each core instrument has a verified source mapping or explicit coverage gap. Quotes and history retain units, comparison windows and timestamps. |
| 04 · MCP | Read-only tools are discoverable. Shared queries and resource subscriptions pass parity and reconnect tests. Label fixture-backed capabilities until their feeds are connected. |
| 05 · Detail | Markets uses source-backed 1D, 1W and 1M history with clear coverage and a shared query. Details support statistics, watchlist changes and provenance. |
| 06 · Wire | Approved reporting and official releases arrive in publication order with attribution, deterministic filters, corrected versions and licensed in-app fields. |
| 07 · Alpha | Robinhood Chain launches and activity persist and replay. Show wallet qualification and convergence only with attributable, sufficiently covered evidence. Measure the held-out results against the three baselines in the Alpha plan. |

## Source-first data milestone

The macro expansion keeps the five-market ribbon and adds inline Treasury and oil selectors to the chart. The first release uses one shared daily Treasury curve for 3M, 2Y, 3Y, 5Y, 10Y, 30Y and date-matched 10Y–2Y and 10Y–3M spreads. Add EIA Brent spot alongside WTI. Show the next major official U.S. release in Wire and expose schedules and source-backed facts in the shared overview response. Preserve reference periods and revisions where verified. Keep consensus absent until an authorized feed is available. The market collector reuses stored source data across browser and MCP reads. Before activating SPX, NDX, VIX, DXY, ES or NQ, confirm symbol-level coverage, calendar, delay, history, and redistribution rights. Read-only benchmark futures are in scope for this macro milestone after a licensed feed is secured.

The Tech channel reads Hacker News RSS with its official API as a fallback. During an outage it can show the last successful headlines for up to six hours with their original timestamps.

Run source review for the Wire, benchmark coverage, chart history and Robinhood Chain in parallel. For the next Wire slice, evaluate direct Reuters and AP feeds, the two specialist publishers and an openly licensed regional publisher. Pair the approved reporting with a small set of official releases. Ship one shared, publisher-filterable news query through the browser and MCP before expanding to the rest of the tool set. Record any remaining breaking-news gap at the review gate. The [AP and Reuters licensing brief](WIRE-LICENSING.md) specifies the requested desks and delivery rights.

### Proposed Wire sources

| Source | Access, publication and cost | Browser and MCP use |
| --- | --- | --- |
| Associated Press | AP Media API is a keyed, contract-priced B2B feed with quotas. Follow its `next_page` cursor to receive updates. Feed requests can wait up to 15 seconds. AP exposes stable item and version data, editorial category metadata and a published timestamp for the version. There is no verified quote for this app. | Ask AP for the smallest world and business text package that permits public display and third-party programmatic delivery, including the precise headline, summary, retention and correction rights. AP documents standard API delivery for B2B ingestion. Confirm rights for each downstream use in the contract. [AP subscriptions](https://www.ap.org/content/subscriptions/) · [Media API and quotas](https://api.ap.org/media/v/docs/Getting_Started_API.htm) · [Feed documentation](https://api.ap.org/media/v/docs/Feed.htm) · [Metadata fields](https://api.ap.org/media/v/docs/Content_Metadata_Fields.htm) · [API usage FAQ](https://api.ap.org/media/v/docs/FrequentlyAskedQuestions.htm) |
| The Hormuz Letter | The identified publisher is `@HormuzLetter` on X. No publisher-operated RSS, syndication API, reuse terms or publication SLA verified. | Seek a direct agreement and authorized delivery. An X pilot could show compliant browser embeds, subject to X display rules. Programmatic delivery would be limited to allowed identifiers under standard X policy. [Publisher profile](https://x.com/HormuzLetter/with_replies) · [X display requirements](https://docs.x.com/developer-terms/display-requirements) · [X Developer Policy](https://docs.x.com/developer-terms/policy) |
| The Kobeissi Letter | Likely the source meant by “kibashi letter.” Confirm the identity before selecting it. The publisher lists a Sunday newsletter and private intraday X updates. Individual reader plans start at $108.33/month equivalent, billed annually. No standalone syndication feed verified. | Request publisher terms for browser and MCP distribution. Reader access does not establish syndication rights. Treat direct publisher access and compliant display of public X posts as separate options. [Publisher](https://www.kobeissiletter.com/) · [Reader plans](https://www.kobeissiletter.com/pricing) |
| Global Voices | Official regional and topic RSS includes West Asia & North Africa. The connected feeds supply independent reporting at the publisher’s cadence. No breaking-news SLA verified. | Publisher-created material is generally CC BY 3.0 unless stated otherwise. Preserve author, original link and license across browser and permitted MCP records. Exclude separately licensed materials and confirm handling of exceptions with the publisher before regular ingestion. [RSS directory](https://globalvoices.org/feeds/) · [Republication policy](https://globalvoices.org/about/global-voices-attribution-policy/) |
| Official releases | Select Fed monetary-policy RSS and BLS CPI and employment RSS. EIA publishes scheduled weekly petroleum tables in CSV and JSON, typically Wednesday at 10:30 a.m. ET with exceptions. EDGAR company and form feeds are a separate candidate for tracked-issuer disclosures. | Serve attributed agency releases and numeric facts under applicable reuse terms. Start EDGAR with factual filing metadata and the issuer's CIK. Verify rights before carrying issuer-supplied text. [Fed RSS feeds](https://www.federalreserve.gov/feeds/feeds.htm) · [BLS feeds](https://www.bls.gov/feed/) · [BLS reuse](https://www.bls.gov/bls/linksite.htm) · [EIA report](https://www.eia.gov/petroleum/supply/weekly/) · [EIA schedule](https://www.eia.gov/petroleum/supply/weekly/schedule.php) · [EIA reuse](https://www.eia.gov/about/copyrights_reuse.php) · [SEC developer resources](https://www.sec.gov/about/developer-resources) |

If using X, poll approved publisher accounts by ID with a saved `since_id`, measure cadence, and handle edits and deletions. X lists $0.005 per post read, or $5 per 1,000 billed post reads before other resources. Billing deduplication resets at midnight UTC. Confirm the API budget, approved use case and display requirements before selecting it. Use GDELT only to evaluate publisher coverage and discover original URLs. Verify underlying publisher terms independently. [X timeline endpoint](https://docs.x.com/x-api/users/get-posts) · [X API pricing](https://docs.x.com/x-api/getting-started/pricing) · [GDELT DOC API](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/)

### Global breaking-news coverage

A major cross-border event should reach the Wire even when it has no ticker attached. For example, a hypothetical U.S. invasion of Cuba belongs in a world-news feed. The Wire should deliver the publisher's headline, publication time, provenance, and any licensed excerpt as soon as the approved feed carries it. Use publisher-provided regions or desks when available. Preserve updates and corrections under the same publisher item identity.

Evaluate machine-readable Reuters coverage first for issuer and market reporting and AP World and Business for independent global coverage. Compare both against the [source review](AGENT-READINESS.md#source-priorities). Official White House statements supply the U.S. government’s announcements. Regional reporting and specialist letters add depth, while GDELT can help test coverage and find publishers. Track who first reported an item and how long ingestion took. Require separate terms for public browser display and third-party MCP delivery before promising the same article fields in both. [AP Media API](https://api.ap.org/media/v/docs/Getting_Started_API.htm) · [White House statements feed](https://www.whitehouse.gov/briefings-statements/feed/) · [White House reuse policy](https://www.whitehouse.gov/copyright/) · [Reuters Connect plans](https://www.reutersconnect.com/plans-and-pricing) · [GDELT update cadence](https://blog.gdeltproject.org/gdelt-2-0-our-global-world-in-realtime/)

### Wire acceptance

Expand the zero-cost Wire with tracked SEC current reports, official market releases, geopolitical reporting, and targeted technology coverage. The economic calendar is a separate collapsible section above the chronological Wire across channels. Use the retained filing log as the shared source for company detail, Wire and MCP. Add source-specific polling, conditional requests where supported, bounded retries and independent outage states. Public Wire, company and MCP reads use stored snapshots, including on cold starts. Keep AP and Reuters discovery for coverage evaluation and direct reader searches. Gate any publisher whose public display or programmatic delivery rights remain unresolved. The [Wire source review](WIRE-SOURCES.md) tracks endpoints, rights and live verification.

- Capture publisher ID, item ID, original URL, publication time, retrieval time and permitted publisher fields. Apply source instructions for embargoes, corrections and withdrawals across both surfaces and stored records. Keep publication time unknown if the source gives only a discovery time.
- Query the newest items by publisher, time and explicit source metadata. Use publisher-provided editorial fields, approved source channels and deterministic identifier mappings. Leave absent categories or instruments unset. No generated classification, summaries, relevance ranking or inference about market moves.
- Deduplicate repeated delivery by publisher ID and item ID, with canonical URL fallback where necessary. Handle same-item revisions and preserve separate reporting across publishers. Sort by original publication time with a stable tie-breaker.
- Show a headline and, where permitted, publisher text inline with author, source, timestamp and required attribution. Expose exactly the fields each contract permits through `get_news`. A browser-only source does not count as MCP content coverage.
- Demonstrate a live authorized item in the browser and its permitted record via MCP. Verify timestamps, a replayed duplicate, corrections or deletions when applicable, and a source outage. Record measured publication-to-ingest delay, allowed retention, required attribution, and per-source cost or budget cap before treating the feed as complete.

### Remaining market and chain data

| Coverage gap | Source decision |
| --- | --- |
| SPX, NDX, DJI, DXY, VIX | Obtain terms for exact series, beginning with delayed or end-of-day options if available. S&P DJI requires written permission to reproduce its series, Nasdaq requires approval even for GIDS redistribution of historical and end-of-day data, and ICE and Cboe offer proprietary index data. Keep the five gaps explicit until rights, symbol identity and timestamps are verified. [S&P 500 notes](https://fred.stlouisfed.org/series/SP500) · [DJIA notes](https://fred.stlouisfed.org/series/DJIA) · [Nasdaq GIDS policy](https://www.nasdaqtrader.com/TraderNews.aspx?id=DN2024-5) · [ICE Index Platform](https://indices.ice.com/termsAndDisclaimers) · [Cboe index feed](https://www.cboe.com/data/global-indices-feed/) |
| Robinhood Chain activity | Measure RPC and indexer coverage for pool creation, swaps and liquidity events. Preserve transaction and log identity, blocks and reorg handling. A Tendies price snapshot alone does not supply discoverable launches or historical trading activity. |

### Historical charts are core MVP

Native plots render in TradingView Lightweight Charts. Native and embedded charts share Terminal's chart layout, source disclosure and range controls where the feed supports them. See the [market data source catalog](SOURCES.md) for preferred feeds and activation status.

Chart cards share a Line and Candles selector. Line uses bar closes when the selected range has trade bars. Candles is disabled for ranges with only individual observations. Cards with multiple venues place the source selector beside the price.

Show market cap on instrument cards and existing MCP quote results when supported. Estimate company capitalization from issuer-reported common shares and the listed share price, using that price for other common classes. Estimate ETF capitalization from reported units outstanding and the traded ETF price. Use Coin Metrics Community daily network values for Bitcoin and Ethereum, finalized Solana circulating supply, Hyperliquid-reported HYPE circulating supply, and verified Robinhood Chain supply for Tendies while the reported circulating count matches its onchain total. Value circulating tokens with the corresponding USD quote. Keep dated company valuations for private issuers. A stock perpetual shows the underlying company's capitalization when a valid listed quote is available. Preserve source, calculation basis, observation dates, and data gaps. Collect capitalization inputs on a separate schedule and serve stored observations to both interfaces. [SEC EDGAR APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) · [Coin Metrics coverage](https://coverage.coinmetrics.io/asset-metrics/CapMrktCurUSD) · [Solana supply](https://solana.com/developers/docs/rpc/http/getsupply) · [Hyperliquid spot API](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot) · [Tendies supply](https://opensea.io/token/robinhood/0x45242320dbb855eea8fd36804c6487e10e97fcf9/stats)

The [candle source review](SOURCES.md#candle-source-review) records the verified Kraken, Hyperliquid, Tendies and ANT samples, plus the gold and macro feed options.

The candle release adds ANT to delayed Alpaca SIP, Hyperliquid spot HYPE/USDC, Tendies OHLCV from finalized swaps and the Chainlink spot gold series with a link to OANDA XAU/USD candlesticks. A configured Kraken entitlement enables native USD spot candles for BTC, ETH and SOL. Retain separately attributed reference and daily series. MCP reads stored Terminal data and registers cold requests for scheduled ingestion. A foreground chart can prioritize a first collection within the existing budget. If the requested equity range is empty, show verified stored bars from another available range for the same listing with its actual range and collection status, then refresh the requested series on its regular schedule.

The [Hyperliquid pilot](HYPERLIQUID-EVALUATION.md) enables keyless venue data for recent crypto candles and catalogued trade[XYZ] perpetuals. It keeps Alpaca SIP for listed prices and the existing news entitlement. Markets uses instrument URLs such as `/markets/ETH`, and links qualified instruments to a matching paper route such as `/trade/ANT`. A shared venue catalog maps each underlying to available perpetual research and Robinhood Chain spot pairs. All listed charts use the existing equity history path. On eligible instruments, Markets defaults to the Hyperliquid perpetual when the pilot is enabled. Alpaca SIP remains selectable and supplies visibly labeled listed-share history if the default perpetual has no usable chart. The chart labels the active feed and session basis. The separate Trade action opens the simulation. Market details share one title, price, range and source layout. The source disclosure carries exact quote and history timestamps and contract-specific details. Watchlist trends use stored weekly history, and the Wire scrolls within its panel while its header and filters stay visible. Stock-token paper trades use one chain adapter, ticket and ledger format across catalogued pairs.

See the [charting engine backlog](BACKLOG.md#charting-engine) for the remaining chart work.

The Overview reads timestamped oracle rounds, published Treasury and WTI observations, and sampled Tendies swap prices through `GET /api/history`. The All range uses daily archives for Treasury, WTI, Brent, BTC, ETH, SOL and HYPE. The crypto archives use Coin Metrics Community under its noncommercial license. Other All ranges may have sampled coverage from the active oracle phase or a bounded Tendies pool backfill. Tendies can show timestamped last-known swaps during upstream outages. The Tendies chart uses WETH per token. The quote above it uses USD. Configured Alpaca supplies trade-derived OHLCV for supported equities and ETFs. Verify broader coverage for other instruments.

The chart should answer “How did this instrument change over the selected period?” Make **1D, 1W and 1M** usable at launch for supported trading feeds. Proposed resolutions are 5 minutes for 1D, 30 minutes for 1W and one day for 1M. Use the active or latest completed session for 1D equities and a rolling 24 hours for continuously traded assets. Use trailing seven days and one calendar month for the longer ranges. Record the market calendar, session and adjustment basis. Daily series such as US10Y and WTI use their published observations in the historical chart. Display the latest release date on 1D and available daily observations on 1W and 1M.

| Series | Source and decision |
| --- | --- |
| U.S. equities and exact benchmarks | Evaluate licensed trade-derived equity bars and official benchmark history. Alpaca Stock Bars documents venue feeds, intervals and adjustment modes, but its standard API terms bar redistribution. A business data vendor such as Twelve Data merits a quote for the exact symbols and chart ranges. Its published policy distinguishes external display from passing prices to third-party systems, which requires Enterprise+ or a separate agreement. [Alpaca Stock Bars](https://docs.alpaca.markets/us/reference/stockbars) · [Alpaca redistribution policy](https://alpaca.markets/support/redistribute-alpaca-api) · [Twelve Data usage rights](https://support.twelvedata.com/en/articles/18932660-how-you-can-use-the-data) |
| BTC, ETH, SOL and HYPE | Evaluate named spot pairs. Kraken's OHLC endpoint covers its listed spot pairs and has a rolling 720 completed-bar limit plus an open bar. Verify market listings, quote currency and redistribution rights before selection. Hyperliquid's `candleSnapshot` documents a 5,000-bar window and identifies the HYPE spot market as `@107`. Confirm quote identity and public browser and MCP rights before integration. [Kraken history](https://docs.kraken.com/exchange/guides/general/historical-data) · [Kraken terms](https://www.kraken.com/legal/global-terms) · [Hyperliquid Info API](https://hyperliquid.gitbook.io/Hyperliquid-docs/for-developers/api/info-endpoint) |
| Tendies on Robinhood Chain | Pilot a bounded backfill of `Swap` logs from the verified Uniswap v3 pool, followed by incremental ingestion. Build candles in the pool's actual quote asset. A USD series needs a verified time-aligned conversion and its own series identity. Validate archive depth, RPC cost and terms. CoinGecko's onchain pool OHLCV is a backup candidate if the exact Robinhood pool is covered and the agreement authorizes browser and MCP use. [Uniswap pool events](https://github.com/Uniswap/v3-core/blob/main/contracts/interfaces/pool/IUniswapV3PoolEvents.sol) · [Robinhood Chain log limits](https://docs.infura.io/reference/robinhood-chain/json-rpc-methods/eth_getlogs/) · [CoinGecko endpoints](https://docs.coingecko.com/reference/endpoint-overview) · [CoinGecko display and redistribution terms](https://support.coingecko.com/articles/1043089972-what-are-the-differences-between-commercial-and-custom-licenses) |
| Treasury, WTI and other reference series | Use Treasury's daily 10-year par yield and EIA's daily WTI spot series directly. Keep spot gold and other sparse oracle updates available as timestamped reference observations while identifying a source authorized for trade-derived history. [Treasury daily data](https://home.treasury.gov/treasury-daily-interest-rate-xml-feed) · [EIA WTI series and attribution](https://fred.stlouisfed.org/series/DCOILWTICO) |

- Backfill once from the verified provider, then update incrementally. Record requested and actual coverage, units, venue, series type, interval and timestamps. Handle missing buckets, market closures, revisions and incomplete bars explicitly. Historical oracle points and daily observations use their own series types. Only trade-derived bars enter the candle query.
- Use one shared query for web and MCP with instrument, time range and interval. Verify selected 1D, 1W and 1M bars against source fixtures or live samples, including open bars, missing sessions and unavailable intervals. Return explicit partial or missing coverage.
- Show the range and resolution on the chart. Place venue and latest observation time in a compact line in instrument details, with exact per-point times on inspection. Keep provenance out of a dedicated watchlist column.

## Provider and cost constraints

Prefer **$0 per month** for feeds and hosting. Treat **$20 per month** as the ceiling for any future paid setup. Treat pricing and availability as assumptions until verified. Record paid publisher and benchmark terms separately from infrastructure estimates. Before integrating a source, check symbol coverage, delay, rate limits, attribution, public display and MCP redistribution rights. Keep upstream credentials server-side. Bound RPC calls, retention costs and request rates without requiring end-user accounts.

| Candidate | Role |
| --- | --- |
| FRED | Macro series, indexes and daily rates |
| Alpaca | Equities and explicitly labeled ETF proxies |
| Kraken | Crypto prices and candles |
| Approved publisher feeds | Direct syndication and releases per the source review above |
| Alchemy | Robinhood Chain RPC and historical collection |
| DEX Screener | Supplemental discovery and liquidity context |
| Cloudflare | Worker hosting, event distribution and persistence using the cf CLI |

## Outside the MVP

Defer market-wide screening, cross-chain wallet intelligence, liquidation tracking, derivatives, prediction markets, social sentiment, fundamental analysis, advanced indicators, wallet creation, trading, custom authentication, generated news classification and summaries, AI agents and additional chains.

### Post-MVP trading sequence

- **Trade workspace.** Add a Trade tab beside Markets and Alpha after reviewing the [Trade workspace plan](TRADE-PLAN.md). Start with a fixture-backed paper ticket and ledger, then connect observed quotes and the owner-only paper service. Keep live trading behind a separate pilot decision.
- **V1 — Robinhood Chain.** Prioritize spot execution research for Robinhood Stock Tokens on the Ethereum L2, chain ID `4663`. Start with one issuer-verified token and a paper round trip at the intended order size. Capture buy and sell routes, fees, price impact and quote expiry during the underlying market session and while it is closed. Confirm product and venue eligibility before any live pilot. Terminal provides research through read-only MCP. A separate executor owns trade submission and works with a user-controlled wallet. [Robinhood network configuration](https://docs.robinhood.com/chain/connecting/) · [Trading review](TRADING-REVIEW.md)
- **V2 — Solana.** Evaluate Solana stock-token issuers and venues after the Robinhood Chain pilot. Key products by issuer, network and contract or mint, and reuse the quote and settlement contract across networks. Keep signing and transaction construction chain-specific.
