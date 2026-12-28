# Market data sources

These are Terminal's preferred sources by instrument type. Deployment status is listed independently of provider selection.

| Coverage | Preferred source | Terminal status |
| --- | --- | --- |
| U.S. equities and ETFs | Massive Stocks with the trade-data entitlement. Use the latest qualifying trade, prior session close and split-adjusted trade bars. | The Worker supports the tracked equities, including NET, with an entitled Massive binding. While the binding is absent, the browser defaults to TradingView’s delayed exchange-history widgets for tracked listed equities. Chainlink supplies reference quotes and programmatic observations for covered symbols. NET has a dated published close. [TradingView widget market coverage](https://www.tradingview.com/widget-docs/markets/north-america/) [Massive trade-data entitlements](https://massive.com/knowledge-base/article/does-the-business-plan-include-real-time-trades-and-quotes-or-only-fair-market-value) · [Trade bars](https://massive.com/docs/rest/stocks/aggregates/custom-bars) |
| Major spot crypto | CoinGecko for a cross-venue reference. Use a named, authorized venue for candles, trades and order book. | Terminal has on-chain reference-price coverage. The CoinGecko feed and venue market feeds require approved terms. [CoinGecko licensing](https://support.coingecko.com/articles/1043089972-what-are-the-differences-between-commercial-and-custom-licenses) |
| HYPE | Hyperliquid spot for trades, candles and order book. | Reference prices are connected. Venue bars and depth are outstanding. [Hyperliquid market data](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) |
| Tendies and other DEX tokens | Canonical pool swap logs and token balances. Use Chainlink for unit conversions. | Tendies has on-chain quote, sampled swap history, estimated pool value and rolling volume. Pool depth and backfill for trade bars are outstanding. [Uniswap pool events](https://github.com/Uniswap/v3-core/blob/main/contracts/interfaces/pool/IUniswapV3PoolEvents.sol) |
| Rates and macro | U.S. Treasury daily par yields and original BLS and BEA releases. | Treasury yields and official releases are connected. Intraday yield data needs a separate source. [Treasury rates](https://home.treasury.gov/resource-center/data-chart-center/interest-rates) · [BLS calendar](https://www.bls.gov/schedule/news_release/) · [BEA releases](https://www.bea.gov/news/schedule) |
| Commodities | EIA for daily Cushing WTI spot. LBMA for the gold benchmark. CME for intraday oil and gold futures, labeled by contract. | EIA WTI and a Chainlink gold reference are connected. Benchmark gold and contract-level futures need licensed feeds. [EIA WTI via FRED](https://fred.stlouisfed.org/series/DCOILWTICO) · [LBMA Gold Price](https://www.lbma.org.uk/prices-and-data/lbma-gold-price) · [CME market data](https://www.cmegroup.com/market-data/distributor.html) |
| Indices | Exact benchmark feeds from S&P DJI for SPX and DJI, Nasdaq for NDX, ICE for DXY and Cboe for VIX. | Benchmark coverage is outstanding. [S&P DJI](https://www.spglobal.com/spdji/en/about-us/data-index-licensing/) · [Nasdaq](https://www.nasdaq.com/solutions/nasdaq-global-index-data-service) · [ICE](https://developer.ice.com/fixed-income-data-services/catalog/ice-data-indices-currency-indices) · [Cboe](https://www.cboe.com/tradable_products/vix/) |
| Private equity | Nasdaq Private Market Tape D reported secondary trades, with Forge Data as a second source. | OpenAI and Stripe have issuer valuations and dated fund fair-value marks by share class. OpenAI comes from ARKK daily holdings. Stripe comes from a Fidelity fund disclosure filed with the SEC. A licensed trade feed is outstanding. [Tape D API](https://www.nasdaqprivatemarket.com/news/press-releases/nasdaq-tape-d-data-partnership-press-release/) · [Forge Price methodology](https://forgeglobal.com/forge-price/) |
| Breaking news | Evaluate [Reuters via LSEG](https://www.lseg.com/en/data-catalogue/news/reuters-news/reuters) for machine-readable financial news and AP World and Business for global reporting. | Official releases are connected. AP and Reuters headlines are configured through GDELT discovery, and both returned unavailable in the [27 December 2026 MCP check](AGENT-READINESS.md#production-evidence-before-the-filing-pilot). Licensed direct feeds are outstanding. [Reuters Connect](https://reutersagency.com/content-delivery-platforms/reuters-connect/) · [AP Media API](https://api.ap.org/media/v/docs/Getting_Started_API.htm) |

## Latest available data and coverage gaps

The browser presents the most recent observation successfully obtained from the selected source. That may be an exchange trade, an oracle update, a daily release, a pool snapshot or a fund mark. Each timestamp refers to that observation. If a provider supplies only retrieval time, label it as such. The Overview refreshes quotes about once per minute while open. Source publication cadence, market hours, polling and upstream availability limit how current a displayed value can be.

| Feed | What the timestamp represents | Gap to close |
| --- | --- | --- |
| Chainlink equity and crypto references, including gold | Latest oracle round used for the quote. The chart can contain an independently refreshed sample with an earlier last point. | Obtain authorized timestamped exchange trades and historical bars where applicable. Reference updates are driven by feed rules and can be less frequent than trades. |
| Listed-equity history | On the TradingView chart, times refer to the widget's exchange history. The quote header uses its own source and timestamp. When Massive is configured, its entitlement determines the freshness of trade and bar data. | Confirm real-time coverage and display rights per venue. TradingView widget latency varies by exchange. NET can fall back to a dated published close. |
| Treasury 10Y and EIA WTI | Date of the latest daily observation returned by Treasury or EIA via FRED. | Intraday rate and oil prices require separate, explicitly identified instruments or feeds. |
| Tendies | Robinhood Chain block time for the canonical pool quote. The DEX Screener fallback can supply retrieval time only. | Monitor indexer lag and the age of the ETH/USD conversion input. Historical swap samples and estimated USD quotes use different bases. |
| OpenAI and Stripe | As-of date of the disclosed fund mark, by share class. | Obtain licensed secondary trade data with trade time, venue and share class. |

Keep provider freshness and stale flags in the browser API and MCP. The interface leads with dates and times. If the displayed result is outside its source's expected cadence or retained after a failed refresh, keep its original timestamp and identify it as last known. Keep missing coverage explicit.

### Current age thresholds

These thresholds flag gaps for review. They describe the implementation, with calendar-aware checks still open.

| Observation | Flagged when older than |
| --- | --- |
| Chainlink equity and major crypto references | 24 hours and 10 minutes |
| Chainlink gold reference | 20 minutes |
| Massive equity snapshot / daily fallback | 1 day / 4 days |
| Treasury 10Y / EIA WTI | 5 days / 12 days |
| Tendies pool block / ETH conversion reference | 5 minutes / 24 hours and 10 minutes |

## Equities activation

Production currently has no Massive binding. Bind an authorized `MASSIVE_API_KEY` as a Cloudflare Worker secret when the agreement covers public browser display and programmatic delivery through the API and MCP. Massive's standard terms distinguish these uses. [Massive redistribution terms](https://massive.com/knowledge-base/article/how-can-i-redistribute-massives-market-data)

A timestamped trade or minute close can supply the latest price. Listed-stock Change uses split-adjusted closes for the same two completed regular sessions across the watchlist. If either session is missing for a ticker, Change is unavailable. Reference prices and fallback moves remain available with their original provenance. The API and MCP expose fallback moves in `referenceChange`. The instrument detail still labels their original comparison. History uses the entitled Massive bars when available and carries its source on every response. [Massive daily bars](https://massive.com/docs/rest/stocks/aggregates/custom-bars)

Anthropic's Class A common stock trades as NASDAQ:ANT. It uses Massive when entitled and falls back to its dedicated Robinhood Chain reference. [Anthropic IPO closing announcement](https://www.anthropic.com/news/ipo-close)

## Private per-share prices

Prefer the most recent verified secondary trade with a timestamp, venue and share class. Keep bids, asks, tender prices and modeled daily estimates identifiable by their basis. An indicative price can be useful when trades are sparse. Pair it with the latest trade when both are available. Show company valuation independently of per-share observations and use the marketplace's data agreement for ongoing distribution.

The browser and `get_company_valuations.sharePriceHistory` use dated fund marks. OpenAI uses the same ARK Innovation ETF Series C preferred position across its filings and latest holdings file. Stripe uses Fidelity Series Blue Chip Growth Fund common-stock marks. Chart markers indicate disclosed observations, with dashed guides between them.

### Weekend equity comparisons

TradingView supplies the embedded chart. Its displayed values do not enter the watchlist or MCP. Without entitled exchange data, the listed Chainlink feeds can provide a reference move between adjacent oracle rounds within seven days. The watchlist Change column stays blank for these reference-only observations. Repeated values can be heartbeat updates and do not establish that a trading session was flat. The API carries the comparison interval separately from the latest quote timestamp. The instrument detail identifies fallback moves and NET's dated published close. NET has no connected Chainlink reference. Its dated close is a historical fallback. [Chainlink round history](https://docs.chain.link/data-feeds/historical-data) · [Massive daily bars](https://massive.com/docs/rest/stocks/aggregates/custom-bars)
