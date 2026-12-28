# Market data sources

These are Terminal's preferred sources by instrument type. Deployment status is listed independently of provider selection.

| Coverage | Preferred source | Terminal status |
| --- | --- | --- |
| U.S. equities and ETFs | Massive Stocks with the trade-data entitlement. Use the latest qualifying trade, prior session close and split-adjusted trade bars. | The Worker supports the tracked equities, including NET, with an entitled Massive binding. While the binding is absent, the browser defaults to TradingView’s delayed exchange-history widgets for tracked listed equities. Chainlink supplies reference quotes and programmatic observations for covered symbols. NET has a dated published close. [TradingView widget market coverage](https://www.tradingview.com/widget-docs/markets/north-america/) [Massive trade-data entitlements](https://massive.com/knowledge-base/article/does-the-business-plan-include-real-time-trades-and-quotes-or-only-fair-market-value) · [Trade bars](https://massive.com/docs/rest/stocks/aggregates/custom-bars) |
| Major spot crypto | CoinGecko for a cross-venue reference. Use a named, authorized venue for candles, trades and order book. | Terminal has on-chain reference-price coverage. The CoinGecko feed and venue market feeds require approved terms. [CoinGecko licensing](https://support.coingecko.com/articles/1043089972-what-are-the-differences-between-commercial-and-custom-licenses) |
| HYPE | Hyperliquid spot for trades, candles and order book. | Reference prices are connected. Venue bars and depth are outstanding. [Hyperliquid market data](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) |
| Tendies and other DEX tokens | Canonical pool swap logs and token balances. Use Chainlink for unit conversions. | Tendies has on-chain quote, sampled swap history, estimated pool value and rolling volume. Pool depth and backfill for trade bars are outstanding. [Uniswap pool events](https://github.com/Uniswap/v3-core/blob/main/contracts/interfaces/pool/IUniswapV3PoolEvents.sol) |
| Rates and macro | U.S. Treasury daily par yields, economic series from BLS and FRED, and official release calendars from BLS, BEA and the Federal Reserve. | Treasury tenors and date-matched curve spreads are connected. BLS calendar outages use the published 2027 dates with partial coverage. When numeric feeds fail, use only readings explicitly reported by the official release or its publisher headline, with the original comparison basis. Intraday yields need a separate source. [Treasury rates](https://home.treasury.gov/resource-center/data-chart-center/interest-rates) · [BLS calendar](https://www.bls.gov/schedule/news_release/) · [BEA releases](https://www.bea.gov/news/schedule) |
| Commodities | EIA for daily Cushing WTI and Europe Brent spot. LBMA for the gold benchmark. CME for intraday oil and gold futures, labeled by contract. | EIA WTI and Brent spot and a Chainlink gold reference are connected. The collector can use the matching EIA spot mirror from DataHub when FRED is unavailable. Benchmark gold and contract-level futures need licensed feeds. [EIA WTI via FRED](https://fred.stlouisfed.org/series/DCOILWTICO) · [LBMA Gold Price](https://www.lbma.org.uk/prices-and-data/lbma-gold-price) · [CME market data](https://www.cmegroup.com/market-data/distributor.html) |
| Indices | Exact benchmark feeds from S&P DJI for SPX and DJI, Nasdaq for NDX, ICE for DXY and Cboe for VIX. | Benchmark coverage is outstanding. [S&P DJI](https://www.spglobal.com/spdji/en/about-us/data-index-licensing/) · [Nasdaq](https://www.nasdaq.com/solutions/nasdaq-global-index-data-service) · [ICE](https://developer.ice.com/fixed-income-data-services/catalog/ice-data-indices-currency-indices) · [Cboe](https://www.cboe.com/tradable_products/vix/) |
| Private equity | Nasdaq Private Market Tape D reported secondary trades, with Forge Data as a second source. | OpenAI and Stripe have issuer valuations and dated fund fair-value marks by share class. OpenAI comes from ARKK daily holdings. Stripe comes from a Fidelity fund disclosure filed with the SEC. A licensed trade feed is outstanding. [Tape D API](https://www.nasdaqprivatemarket.com/news/press-releases/nasdaq-tape-d-data-partnership-press-release/) · [Forge Price methodology](https://forgeglobal.com/forge-price/) |
| Breaking news | Evaluate [Reuters via LSEG](https://www.lseg.com/en/data-catalogue/news/reuters-news/reuters) for machine-readable financial news and AP World and Business for global reporting. | Official releases are connected. AP and Reuters headlines are configured through GDELT discovery, and both returned unavailable in the [27 December 2026 MCP check](AGENT-READINESS.md#production-evidence-before-the-filing-pilot). Licensed direct feeds are outstanding. [Reuters Connect](https://reutersagency.com/content-delivery-platforms/reuters-connect/) · [AP Media API](https://api.ap.org/media/v/docs/Getting_Started_API.htm) |

## Benchmark ETFs

The macro ribbon includes the SPY and QQQ ETF feeds from Chainlink on BNB Chain. Use USD values and the last verified movement between adjacent oracle rounds. The move date is the timestamp of that movement. SPX and NDX keep separate index records and coverage gaps. [Chainlink BNB Chain feed directory](https://reference-data-directory.vercel.app/feeds-bsc-mainnet.json)

## Latest available data and coverage gaps

The browser presents the most recent observation successfully obtained from the selected source. That may be an exchange trade, an oracle update, a daily release, a pool snapshot or a fund mark. Each timestamp refers to that observation. If a provider supplies only retrieval time, label it as such. The Overview refreshes quotes about once per minute while open. Source publication cadence, market hours, polling and upstream availability limit how current a displayed value can be.

| Feed | What the timestamp represents | Gap to close |
| --- | --- | --- |
| Chainlink equity and crypto references, including gold | Latest oracle round used for the quote. The chart can contain an independently refreshed sample with an earlier last point. | Obtain authorized timestamped exchange trades and historical bars where applicable. Reference updates are driven by feed rules and can be less frequent than trades. |
| Listed-equity history | On the TradingView chart, times refer to the widget's exchange history. The quote header uses its own source and timestamp. When Massive is configured, its entitlement determines the freshness of trade and bar data. | Confirm real-time coverage and display rights per venue. TradingView widget latency varies by exchange. NET can fall back to a dated published close. |
| Treasury curve and EIA WTI / Brent | Date of the latest daily observation returned by Treasury or EIA via FRED. | Intraday rate and oil prices require separate, explicitly identified instruments or feeds. |
| Tendies | Robinhood Chain block time for the canonical pool quote used by both the browser and MCP. | Monitor the age of the ETH/USD conversion input. Historical swap samples are in WETH and the quote is an estimated USD value. The 24-hour comparison discloses whether it was measured in USD or WETH. |
| OpenAI and Stripe | As-of date of the disclosed fund mark, by share class. | Obtain licensed secondary trade data with trade time, venue and share class. |

Keep provider freshness and stale flags in the browser API and MCP. The interface leads with dates and times. If the displayed result is outside its source's expected cadence or retained after a failed refresh, keep its original timestamp and identify it as last known. Keep missing coverage explicit.

### Current age thresholds

These thresholds flag gaps for review. They describe the implementation, with calendar-aware checks still open.

| Observation | Flagged when older than |
| --- | --- |
| Chainlink equity and major crypto references | 24 hours and 10 minutes |
| Chainlink gold reference | 20 minutes |
| Massive equity snapshot / daily fallback | 1 day / 4 days |
| Treasury curve / EIA WTI and Brent | 5 days / 12 days |
| Tendies pool block / ETH conversion reference | 5 minutes / 24 hours and 10 minutes |

## Equities activation

Production currently has no Massive binding. Bind an authorized `MASSIVE_API_KEY` as a Cloudflare Worker secret when the agreement covers public browser display and programmatic delivery through the API and MCP. Massive's standard terms distinguish these uses. [Massive redistribution terms](https://massive.com/knowledge-base/article/how-can-i-redistribute-massives-market-data)

A timestamped trade or minute close can supply the latest price. Listed-stock Change uses split-adjusted closes for the same two completed regular sessions across the watchlist. If either session is missing for a ticker, Change is unavailable. Reference prices and fallback moves remain available with their original provenance. The API and MCP expose fallback moves in `referenceChange`. The instrument detail still labels their original comparison. History uses the entitled Massive bars when available and carries its source on every response. [Massive daily bars](https://massive.com/docs/rest/stocks/aggregates/custom-bars)

Anthropic's Class A common stock trades as NASDAQ:ANT. It uses Massive when entitled and falls back to its dedicated Robinhood Chain reference. [Anthropic IPO closing announcement](https://www.anthropic.com/news/ipo-close)

## Private per-share prices

Prefer the most recent verified secondary trade with a timestamp, venue and share class. Keep bids, asks, tender prices and modeled daily estimates identifiable by their basis. An indicative price can be useful when trades are sparse. Pair it with the latest trade when both are available. Show company valuation independently of per-share observations and use the marketplace's data agreement for ongoing distribution.

The browser and `get_company_valuations.sharePriceHistory` use dated fund marks. OpenAI's headline uses the ARK Innovation ETF Series C position. ARK Venture Fund filings extend historical coverage to 31 July 2024 for OpenAI Global LLC units and report separate Series A-2 and A-3 preferred share marks from 31 January 2026. The API identifies LLC values as USD per unit. The chart selects one share class or ownership unit at a time. Stripe uses Fidelity Series Blue Chip Growth Fund common-stock marks. Chart markers indicate disclosed observations, with dashed guides between them. [ARK Venture Fund July 2024 filing](https://www.sec.gov/Archives/edgar/data/1905088/000121390024086293/ea0212303-01_ncsr.htm) · [ARK Innovation ETF April 2026 portfolio](https://www.sec.gov/Archives/edgar/data/1579982/000094040026025084/538546ARK043026.htm)

#Market snapshots and official Wire releases are shared across readers. See [collection and verification](./DATA-RECONCILIATION.md). The Massive adapter uses the published NYSE and Nasdaq regular-session calendars for 2026–2028, with a 15-minute publication buffer after each close. Extend the verified exchange calendar before relying on session comparisons in later years. [NYSE hours and holidays](https://www.nyse.com/trade/hours-calendars) · [Nasdaq market schedule](https://www.nasdaq.com/market-activity/stock-market-holiday-schedule)

The Wire includes relevant EU Council press-release links with Council attribution. GDELT DOC and its published article-list RSS are link-discovery sources for AP and Reuters. The mirror has a rolling 15-minute window and coverage varies. The publisher agreements for direct wire feeds remain outstanding. [EU Council feeds](https://www.consilium.europa.eu/en/about-site/rss/) · [Council reuse terms](https://www.consilium.europa.eu/about-site/copyright/) · [GDELT article-list documentation](https://blog.gdeltproject.org/announcing-the-gdelt-article-list-rss-feed/)

## Weekend equity comparisons

TradingView supplies the embedded chart. Its displayed values do not enter the watchlist or MCP. Without entitled exchange data, the listed Chainlink feeds can provide a reference move between adjacent oracle rounds within seven days. The watchlist Change column stays blank for these reference-only observations. Repeated values can be heartbeat updates and do not establish that a trading session was flat. The API carries the comparison interval separately from the latest quote timestamp. The instrument detail identifies fallback moves and NET's dated published close. NET has no connected Chainlink reference. Its dated close is a historical fallback. [Chainlink round history](https://docs.chain.link/data-feeds/historical-data) · [Massive daily bars](https://massive.com/docs/rest/stocks/aggregates/custom-bars)

NET was checked against the published Chainlink BNB and Robinhood feed inventories. Neither lists Cloudflare. Pyth lists `Equity.US.NET/USD` but requires credentials with symbol access for historical prices. ChartExchange publishes the exact NYSE issue and requires a separate redistribution agreement. The existing Massive adapter supports NET and the rest of the listed watchlist when an entitled key is configured. [Pyth historical API](https://docs.pyth.network/api-reference/historical-prices/history) · [ChartExchange API terms](https://chartexchange.com/products/api/) · [Massive redistribution terms](https://massive.com/knowledge-base/article/how-can-i-redistribute-massives-market-data)

### Daily crypto archives

Coin Metrics Community `PriceUSD` supplies the All range for BTC, ETH, SOL and HYPE in the browser and MCP. Coverage begins on 18 July 2010, 8 August 2015, 10 April 2020 and 13 December 2024 respectively. Values are UTC daily reference prices. The chart samples the series while retaining observed highs and lows, and reports its actual coverage. The shorter ranges continue to use the Chainlink observations. Coin Metrics Community data is licensed under CC BY-NC 4.0 for the current personal, noncommercial deployment. Obtain commercial rights or switch archives before using this feed commercially. [Coin Metrics Community archive and attribution](https://github.com/coinmetrics/data) · [CC BY-NC 4.0 license](https://creativecommons.org/licenses/by-nc/4.0/)

## Data baseline checked 28 December 2026 UTC

The live upstream check covered all 19 connected instruments and all 19 seven-day responses. All had usable quotes. Five exact benchmarks had no connected feed. API and MCP histories matched on identifiers, values, units, provider and reported endpoints for sampled cases across crypto, equities, ETFs and commodities.

| Path | Observed behavior and remaining gap |
| --- | --- |
| Listed equities | Eight Chainlink-backed stocks had 11–25 weekly observations. NET returned one dated close and no trade bars. The holiday week supplied reference moves but no shared regular-session Change values. A single entitled U.S. equity provider is needed across the entire watchlist. Massive's daily aggregate close uses qualifying regular-session trades and may differ from the listing exchange’s official auction close. [Massive daily aggregate methodology](https://massive.com/knowledge-base/article/how-can-i-get-the-daily-prices-for-all-stocks-using-massives-market-data) |
| Spot crypto | Weekly charts used 29–32 Chainlink samples per asset. Coin Metrics supplied daily USD history over its published span. The four previous-round changes had different windows, so MCP returned no comparable movers. A common time window and named-venue trade data are needed for cross-asset moves and execution context. |
| Macro and ETFs | Treasury and WTI returned three and one published observations in the holiday week respectively. SPY and QQQ returned USD ETF references and percentages. SPX, NDX, DJI, DXY and VIX had no exact numeric feed. Daily observations and oracle quotes are unsuitable for order-book or execution-price queries. |
| Tendies | The check exposed a split between a browser DEX Screener snapshot and an MCP chain quote. Both now read one pool snapshot. Recorded swap history remains in its WETH quote currency. Estimated USD, rolling volume and pool balances are reference data for that pool. Executable depth remains outstanding. |
| Private holdings | Disclosed fund marks are dated and series-specific. Published issuer valuation events have a different unit and basis. Neither represents a current secondary bid or trade. |
| Wire and events | Seven publisher feeds responded. AP and Reuters discovery was unavailable. SEC filing replay remains limited to the NVDA/AAPL pilot. Direct wire rights, news event delivery and retained market events are still gaps. |

Use numerical quote/history provenance, coverage dates and observation timestamps to validate each provider. Treat an embedded chart as display-only unless the underlying series is separately authorized. An empty window during a scheduled closure and an unavailable upstream feed should remain distinct. Preserve sparse observations without padding or forward-filling, and group comparisons only when their window and unit agree.

Production verification also found that the full BNB history batch could lose comparison rounds and the public quote route could inherit a four-hour cache TTL. Comparison calls now use small batches with retry through the alternate RPC. The public quote route prevents browser and CDN storage. Browser and MCP readers share a separate Worker snapshot with a checked expiry.

### Full-range chart coverage checked 28 December 2026 UTC

| Instruments | Earliest published observations returned by All |
| --- | --- |
| Treasury yields and spreads | 2 January 1990, from the U.S. Treasury. The All view samples published daily observations. |
| WTI and Brent | 2 January 1986 and 20 May 1987 respectively, from the EIA via FRED or DataHub. |
| Gold | The native Chainlink reference returned 38 irregular samples from 12 August 2024 through the check date. Browser All displays the longer OANDA XAU/USD TradingView chart, with 1940 through 2026 visible during verification. The Chainlink reference remains the basis for the quote and programmatic history. [Chainlink phase history](https://docs.chain.link/data-feeds/historical-data) · [OANDA XAU/USD](https://www.tradingview.com/symbols/XAUUSD/?exchange=OANDA) |
| BTC, ETH, SOL and HYPE | Daily Coin Metrics reference prices from 2010, 2015, 2020 and 2024 respectively. |
| SPY, QQQ and listed equities | Browser exchange history uses TradingView without a Massive entitlement. The native Chainlink reference commonly starts in 2024. ANT started in December 2026. NET returned one dated close. SPCX starts with its Nasdaq listing and requires the Massive entitlement for programmatic prices. [Nasdaq listing](https://www.nasdaq.com/newsroom/spacex-ipo-rocket-company-launches-historic-ipo) |
| SPX, NDX, DJI, DXY and VIX | No connected programmatic series. SPX and NDX provide separately labeled ETF charts and link to the index. |
| Tendies | 20 sampled verified swaps in WETH since 22 August 2026. The estimated USD quote is a separate observation. |
| OpenAI and Stripe | Whole-company points start in February 2024 and March 2021 respectively. The browser and MCP expose the same publication dates, source links and transaction basis. Fund marks remain separate by share class. |
