# Market data sources

These are Terminal's preferred sources by instrument type. Deployment status is listed independently of provider selection.

| Coverage | Preferred source | Terminal status |
| --- | --- | --- |
| U.S. equities and ETFs | Alpaca SIP with a 16-minute cutoff. Use completed, split-adjusted bars and the previous regular-session close. | The dashboard and MCP use the same Alpaca bars when configured. The existing Massive adapter supports entitled feeds. When exchange bars are unavailable, the browser can use TradingView widgets, while Chainlink supplies reference observations for covered symbols. NET also has a dated published close. [TradingView widget market coverage](https://www.tradingview.com/widget-docs/markets/north-america/) [Massive trade-data entitlements](https://massive.com/knowledge-base/article/does-the-business-plan-include-real-time-trades-and-quotes-or-only-fair-market-value) · [Trade bars](https://massive.com/docs/rest/stocks/aggregates/custom-bars) |
| Major spot crypto | Kraken spot USD pairs for directly traded candles, subject to hosted dashboard and MCP terms. | Chainlink supplies reference quotes, Coin Metrics supplies daily reference history, and Hyperliquid supplies default recent USDC spot candles for supported pairs. Kraken returned recent USD trade bars for BTC/USD, ETH/USD and SOL/USD in the [candle source review](#candle-source-review). |
| HYPE | Hyperliquid spot for trades, candles and order book. | Chainlink supplies reference quotes. Hyperliquid spot supplies recent HYPE/USDC candles. Verify independent depth coverage for any execution study. [Hyperliquid market data](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) |
| Tendies and other DEX tokens | Canonical pool swap logs and token balances. Use Chainlink for unit conversions. | Tendies has on-chain quote, sampled swap history, estimated pool value and rolling volume. Pool depth and backfill for trade bars are outstanding. [Uniswap pool events](https://github.com/Uniswap/v3-core/blob/main/contracts/interfaces/pool/IUniswapV3PoolEvents.sol) |
| Sentiment and stress | Alternative.me, CoinMarketCap’s authenticated API, and the U.S. contribution to Treasury OFR’s Financial Stress Index. | Preserve each publisher’s reading and native units. [Sentiment and positioning](#sentiment-and-positioning) |
| Rates and macro | U.S. Treasury daily par yields, economic series from BLS and FRED, and official release calendars from BLS, BEA and the Federal Reserve. | Treasury tenors and date-matched curve spreads are connected. BLS calendar outages use the published 2027 dates with partial coverage. When numeric feeds fail, use only readings explicitly reported by the official release or its publisher headline, with the original comparison basis. Intraday yields need a separate source. [Treasury rates](https://home.treasury.gov/resource-center/data-chart-center/interest-rates) · [BLS calendar](https://www.bls.gov/schedule/news_release/) · [BEA releases](https://www.bea.gov/news/schedule) |
| Commodities | EIA for daily Cushing WTI and Europe Brent spot. LBMA for the gold benchmark. CME for intraday oil and gold futures, labeled by contract. | EIA WTI and Brent spot and a Chainlink gold reference are connected. The collector can use the matching EIA spot mirror from DataHub when FRED is unavailable. Benchmark gold and contract-level futures need licensed feeds. [EIA WTI via FRED](https://fred.stlouisfed.org/series/DCOILWTICO) · [LBMA Gold Price](https://www.lbma.org.uk/prices-and-data/lbma-gold-price) · [CME market data](https://www.cmegroup.com/market-data/distributor.html) |
| Indices | Exact benchmark feeds from S&P DJI for SPX and DJI, Nasdaq for NDX, ICE for DXY and Cboe for VIX. | Benchmark coverage is outstanding. [S&P DJI](https://www.spglobal.com/spdji/en/about-us/data-index-licensing/) · [Nasdaq](https://www.nasdaq.com/solutions/nasdaq-global-index-data-service) · [ICE](https://developer.ice.com/fixed-income-data-services/catalog/ice-data-indices-currency-indices) · [Cboe](https://www.cboe.com/tradable_products/vix/) |
| Private equity | Nasdaq Private Market Tape D reported secondary trades, with Forge Data as a second source. | OpenAI and Stripe have issuer valuations and dated fund fair-value marks by share class. OpenAI comes from ARKK daily holdings. Stripe comes from a Fidelity fund disclosure filed with the SEC. A licensed trade feed is outstanding. [Tape D API](https://www.nasdaqprivatemarket.com/news/press-releases/nasdaq-tape-d-data-partnership-press-release/) · [Forge Price methodology](https://forgeglobal.com/forge-price/) |
| Breaking news | Evaluate [Reuters via LSEG](https://www.lseg.com/en/data-catalogue/news/reuters-news/reuters) for machine-readable financial news and AP World and Business for global reporting. | Official releases are connected. AP and Reuters links can enter through GDELT discovery. Direct feeds and their usage rights are outstanding. [Wire sources](WIRE-SOURCES.md) [Reuters Connect](https://reutersagency.com/content-delivery-platforms/reuters-connect/) · [AP Media API](https://api.ap.org/media/v/docs/Getting_Started_API.htm) |

## Alpaca charts and company news

The same Alpaca configuration supplies tracked, supported U.S. equities and the SPY and QQQ ETF series in local development and on Cloudflare. Hosted dashboard and MCP redistribution require the appropriate Alpaca entitlement. The shared chart uses split-adjusted SIP history with a 16-minute cutoff and the quote uses completed bars. The optional news feed uses Fiscal.ai and Benzinga headlines via the Alpaca news API. No Google News RSS records are ingested under its personal feed-reader restriction. Massive remains available through the existing adapter for a deployment with a suitable entitlement. See [Terminal setup](PERSONAL-SETUP.md).


## Candle source review

The 28 December 2026 spot checks evaluated new sources at a $0 starting budget. Coverage counts reflect the requested sample. Check each provider's terms for hosted display and MCP delivery.

| Series | Verified and recommended |
| --- | --- |
| BTC, ETH, SOL | Kraken's direct USD spot markets each returned 336 half-hour rows with trades over the preceding week, including the open candle. Use REST for recent data and the same-venue archive for deeper history. Confirm Kraken's hosted and MCP terms before serving the feed. Alpaca's Kraken US route returned BTC/USD alone in the four-symbol check with our account. [Kraken REST history](https://docs.kraken.com/exchange/guides/general/historical-data) · [Kraken downloads](https://support.kraken.com/articles/360047124832-downloadable-historical-ohlcvt-open-high-low-close-volume-trades-data) · [Kraken terms](https://www.kraken.com/legal/global-terms) · [Alpaca crypto bars](https://docs.alpaca.markets/us/reference/cryptobars-1) |
| HYPE | Prefer Hyperliquid's own spot market `@107`, verified as HYPE/USDC, for onchain venue context. Its sample returned 337 half-hour rows with trades. Kraken HYPE/USD returned 336 and represents a separate USD market. Confirm the hosted and MCP terms for the chosen feed. [Hyperliquid Info API](https://hyperliquid.gitbook.io/Hyperliquid-docs/for-developers/api/info-endpoint) · [Kraken history](https://docs.kraken.com/exchange/guides/general/historical-data) |
| Tendies | Build TENDIES/WETH candles from the existing Uniswap v3 pool's trade events. Both tested RPC hosts returned two swaps in the same recent 8,000-block window. GeckoTerminal returned 168 hourly bars for the exact pool and can cross-check backfill coverage. Preserve gaps between trades and label any estimated USD series. [Robinhood Chain RPC](https://docs.robinhood.com/chain/connecting/) · [Uniswap pool events](https://github.com/Uniswap/v3-core/blob/main/contracts/interfaces/pool/IUniswapV3PoolEvents.sol) · [GeckoTerminal pool OHLCV](https://docs.coingecko.com/demo/reference/pool-ohlcv-contract-address) |
| Spot gold | The free TradingView Advanced Chart widget can display OANDA XAU/USD candlesticks in the browser. For shared programmatic bars, Gold API is a test candidate. Its free quote responded, and its documented OHLC endpoint returns one bar per time window, with ten history/OHLC calls per hour on the free tier. Verify granularity, source consistency and raw MCP delivery before paying for Premium. [TradingView widget](https://www.tradingview.com/widget-docs/widgets/charts/advanced-chart/) · [Gold API endpoint details](https://gold-api.com/llms.txt) · [Gold API terms](https://gold-api.com/terms) |
| Anthropic | ANT uses the current Alpaca SIP adapter. A read-only check with the existing credentials returned 178 half-hour ANT bars over seven days. [Anthropic Nasdaq listing](https://www.anthropic.com/news/ipo-close) · [Alpaca Stock Bars](https://docs.alpaca.markets/us/reference/stockbars) |
| WTI, Brent and Treasury yields | Keep the daily spot and par-yield observations for their named series. If added, intraday oil or Treasury futures should have their own instrument IDs and contract labels. [EIA WTI](https://fred.stlouisfed.org/series/DCOILWTICO) · [EIA Brent](https://fred.stlouisfed.org/series/DCOILBRENTEU) · [Treasury yield methodology](https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics/treasury-yield-curve-methodology/) |

Store bars by venue, pair and interval. Share each stored bar set across the browser and MCP. Backfill once, update incrementally and honor provider-wide request limits when readers ask for several chart ranges.

## Hyperliquid venue context

The keyless Hyperliquid adapter supplies recent spot candles, catalogued trade[XYZ] perpetuals and the selectable BTC perpetual. The BTC chart opens on spot by default. The browser uses public L2 WebSockets for selected perpetuals, including incremental depth updates on BTC, and labels retained HTTP snapshots by observation time. These are venue observations. Keep funding, open interest, mark price and session basis tied to the perpetual contract. Listed Alpaca SIP history remains a separate selectable series. Robinhood Chain paper routes use the issuer token and its own pool quotes. [Hyperliquid Info API](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) · [Hyperliquid WebSocket](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)

## Benchmark ETFs

The macro ribbon uses SPY and QQQ ETF observations. Configured Alpaca supplies completed regular-session close comparisons. A Chainlink fallback carries its USD reference value and adjacent-oracle comparison explicitly. SPX and NDX keep separate index records and coverage gaps. [Chainlink BNB Chain feed directory](https://reference-data-directory.vercel.app/feeds-bsc-mainnet.json)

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

The optional Massive adapter uses an authorized `MASSIVE_API_KEY` Worker secret when the agreement covers public browser display and programmatic delivery through the API and MCP. Massive's standard terms distinguish these uses. [Massive redistribution terms](https://massive.com/knowledge-base/article/how-can-i-redistribute-massives-market-data)

A timestamped trade or minute close can supply the latest price. Listed-stock Change uses split-adjusted closes for the same two completed regular sessions across the watchlist. If either session is missing for a ticker, Change is unavailable. Reference prices and fallback moves remain available with their original provenance. The API and MCP expose fallback moves in `referenceChange`. The instrument detail still labels their original comparison. History uses the entitled Massive bars when available and carries its source on every response. [Massive daily bars](https://massive.com/docs/rest/stocks/aggregates/custom-bars)

Anthropic's Class A common stock trades as NASDAQ:ANT. It uses configured Alpaca SIP or Massive trade bars and falls back to its dedicated Robinhood Chain reference. [Anthropic IPO closing announcement](https://www.anthropic.com/news/ipo-close)

## Private per-share prices

Prefer the most recent verified secondary trade with a timestamp, venue and share class. Keep bids, asks, tender prices and modeled daily estimates identifiable by their basis. An indicative price can be useful when trades are sparse. Pair it with the latest trade when both are available. Show company valuation independently of per-share observations and use the marketplace's data agreement for ongoing distribution.

The browser and `get_company_valuations.sharePriceHistory` use dated fund marks. OpenAI's headline uses the ARK Innovation ETF Series C position. ARK Venture Fund filings extend historical coverage to 31 July 2024 for OpenAI Global LLC units and report separate Series A-2 and A-3 preferred share marks from 31 January 2026. The API identifies LLC values as USD per unit. The chart selects one share class or ownership unit at a time. Stripe uses Fidelity Series Blue Chip Growth Fund common-stock marks. Chart markers indicate disclosed observations, with dashed guides between them. [ARK Venture Fund July 2024 filing](https://www.sec.gov/Archives/edgar/data/1905088/000121390024086293/ea0212303-01_ncsr.htm) · [ARK Innovation ETF April 2026 portfolio](https://www.sec.gov/Archives/edgar/data/1579982/000094040026025084/538546ARK043026.htm)

Market snapshots and official Wire releases are shared across readers. See [verification](VERIFICATION.md). The Massive adapter uses the published NYSE and Nasdaq regular-session calendars for 2026–2028, with a 15-minute publication buffer after each close. Extend the verified exchange calendar before relying on session comparisons in later years. [NYSE hours and holidays](https://www.nyse.com/trade/hours-calendars) · [Nasdaq market schedule](https://www.nasdaq.com/market-activity/stock-market-holiday-schedule)

The Wire includes relevant EU Council press-release links with Council attribution. GDELT DOC and its published article-list RSS are link-discovery sources for AP and Reuters. The mirror has a rolling 15-minute window and coverage varies. The publisher agreements for direct wire feeds remain outstanding. [EU Council feeds](https://www.consilium.europa.eu/en/about-site/rss/) · [Council reuse terms](https://www.consilium.europa.eu/about-site/copyright/) · [GDELT article-list documentation](https://blog.gdeltproject.org/announcing-the-gdelt-article-list-rss-feed/)

## Weekend equity comparisons

TradingView supplies the embedded chart. Its displayed values do not enter the watchlist or MCP. Without entitled exchange data, the listed Chainlink feeds can provide a reference move between adjacent oracle rounds within seven days. The watchlist Change column stays blank for these reference-only observations. Repeated values can be heartbeat updates and do not establish that a trading session was flat. The API carries the comparison interval separately from the latest quote timestamp. The instrument detail identifies fallback moves and NET's dated published close. NET has no connected Chainlink reference. Its dated close is a historical fallback. [Chainlink round history](https://docs.chain.link/data-feeds/historical-data) · [Massive daily bars](https://massive.com/docs/rest/stocks/aggregates/custom-bars)

NET was checked against the published Chainlink BNB and Robinhood feed inventories. Neither lists Cloudflare. Pyth lists `Equity.US.NET/USD` but requires credentials with symbol access for historical prices. ChartExchange publishes the exact NYSE issue and requires a separate redistribution agreement. The existing Massive adapter supports NET and the rest of the listed watchlist when an entitled key is configured. [Pyth historical API](https://docs.pyth.network/api-reference/historical-prices/history) · [ChartExchange API terms](https://chartexchange.com/products/api/) · [Massive redistribution terms](https://massive.com/knowledge-base/article/how-can-i-redistribute-massives-market-data)

### Daily crypto archives

Coin Metrics Community `PriceUSD` supplies the All range for BTC, ETH, SOL and HYPE in the browser and MCP. Coverage begins on 18 July 2010, 8 August 2015, 10 April 2020 and 13 December 2024 respectively. Values are UTC daily reference prices. The chart samples the series while retaining observed highs and lows, and reports its actual coverage. Shorter ranges prefer the selected trade venue when bar coverage is available and can show separately labeled Chainlink reference observations. Coin Metrics Community data is licensed under CC BY-NC 4.0 for the current personal, noncommercial deployment. Obtain commercial rights or switch archives before using this feed commercially. [Coin Metrics Community archive and attribution](https://github.com/coinmetrics/data) · [CC BY-NC 4.0 license](https://creativecommons.org/licenses/by-nc/4.0/)

## Full-range chart coverage sampled December 28, 2026

| Instruments | Earliest published observations returned by All |
| --- | --- |
| Treasury yields and spreads | 2 January 1990, from the U.S. Treasury. The All view samples published daily observations. |
| WTI and Brent | 2 January 1986 and 20 May 1987 respectively, from the EIA via FRED or DataHub. |
| Gold | The native Chainlink reference returned 38 irregular samples from 12 August 2024 through the check date. Browser All displays the longer OANDA XAU/USD TradingView chart, with 1940 through 2026 visible during verification. The Chainlink reference remains the basis for the quote and programmatic history. [Chainlink phase history](https://docs.chain.link/data-feeds/historical-data) · [OANDA XAU/USD](https://www.tradingview.com/symbols/XAUUSD/?exchange=OANDA) |
| BTC, ETH, SOL and HYPE | Daily Coin Metrics reference prices from 2010, 2015, 2020 and 2024 respectively. |
| SPY, QQQ and listed equities | The browser uses native candlesticks when Alpaca or Massive supplies bars, and TradingView widgets for supported fallback symbols. The native Chainlink reference commonly starts in 2024. ANT started in December 2026. NET returned one dated close. SPCX starts with its Nasdaq listing and uses configured entitled trade bars when available. [Nasdaq listing](https://www.nasdaq.com/newsroom/spacex-ipo-rocket-company-launches-historic-ipo) |
| SPX, NDX, DJI, DXY and VIX | No connected programmatic series. SPX and NDX provide separately labeled ETF charts and link to the index. |
| Tendies | 20 sampled verified swaps in WETH since 22 August 2026. The estimated USD quote is a separate observation. |
| OpenAI and Stripe | Whole-company points start in February 2024 and March 2021 respectively. The browser and MCP expose the same publication dates, source links and transaction basis. Fund marks remain separate by share class. |


## Sentiment and positioning

| Family | Published sources | Connection |
| --- | --- | --- |
| Crypto fear and greed | [CoinMarketCap](https://coinmarketcap.com/api/documentation/pro-api-reference/global-metrics/) and [Alternative.me](https://alternative.me/crypto/fear-and-greed-index/) and [CoinGecko global data](https://docs.coingecko.com/reference/crypto-global) | Alternative.me is Bitcoin-only, daily, with adjacent credit. CoinMarketCap covers a broader crypto universe and uses the configured Basic or entitled API key. The official CoinMarketCap keyless latest and historical routes returned 429. CoinGecko’s global endpoint exposed its fear-and-greed reading in a one-off check. It remains a reference. |
| U.S. equities fear and greed | [CNN Fear & Greed](https://www.cnn.com/markets/fear-and-greed) | Direct publisher link. CNN’s terms restrict automated extraction, and no supported data license is configured. |
| U.S. financial conditions and stress | [Treasury OFR Financial Stress Index](https://www.financialresearch.gov/financial-stress-index/) and [Chicago Fed NFCI](https://www.chicagofed.org/research/data/nfci/current-data) | OFR publishes native daily country contributions. NFCI is a separate weekly reference. |
| Investor surveys and exposure | [AAII Investor Sentiment Survey](https://www.aaii.com/sentimentsurvey), [Investors Intelligence](https://www.investorsintelligence.com/) and [NAAIM Exposure Index](https://naaim.org/programs/naaim-exposure-index/) | Direct references for individual investor, newsletter editor and manager observations. |
| Futures positioning | [CFTC Traders in Financial Futures](https://www.cftc.gov/MarketReports/CommitmentsOfTraders/index.htm) and [Hyperliquid derivatives data](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals) | CFTC publishes weekly positions by contract and trader category. Hyperliquid publishes venue-specific funding and open interest. |
| Volatility, options and breadth | [Cboe VIX](https://www.cboe.com/tradable_products/vix/vix_historical_data/), [Cboe put/call statistics](https://www.cboe.com/data/mktstat.aspx), [Deribit DVOL](https://docs.deribit.com/articles/options-data-collection-best-practices) and [CNN’s breadth and strength components](https://www.cnn.com/markets/fear-and-greed) | Distinct exchange measures and methodology references. Check display and distribution entitlements before connecting additional series. |
