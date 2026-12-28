# Hyperliquid market-data pilot

28 December 2026 · Market and Trade baseline from main `7053247` · [Market data implementation plan](MARKET-DATA-IMPLEMENTATION.md)

**Decision.** Evaluate Hyperliquid as a single venue for recent crypto candles and order-book research. It matched Kraken for BTC and ETH candle coverage in this sample and supplies anonymous depth and trade streams. Keep Kraken available for direct USD pairs and compare SOL again before changing its default. Keep Alpaca for listed shares. Hyperliquid xStocks are separate instruments with useful order-book data and sparser trading.

## Hosted META investigation

On December 28, the hosted `META` 1D series returned `pending_collection`, zero candles and `lastAttemptAt: null`. The 1W and 1M ranges had 53 and 19 candles respectively, and NVDA, AAPL and SPY served 1D history. Two direct SIP requests on the configured Alpaca account returned HTTP 200 and reported 199 then 198 of 200 requests remaining. The comparison identifies a cold series in the scheduled collector. The retained Cloudflare query returned zero events for the checked window, so the earlier screenshot's precise history state remains unverified. Collector warnings log sanitized rate-limit fields when Alpaca responds with 429. [Alpaca historical bars](https://docs.alpaca.markets/us/reference/stockbars)

A follow-up on December 28 matched all 54 completed regular-session candles each for MSFT and GOOGL against a direct Alpaca SIP read, including OHLCV. The GOOGL gap was between the **292.99** close on the shortened December 24 session and **289.34** on the December 28 open. A perpetual has a different price basis and can continue trading through the listed market closure. [Nasdaq holiday schedule](https://www.nasdaq.com/market-activity/stock-market-holiday-schedule)

The listed chart retains same-series bars on failure. When the selected range lacks bars, it shows an available Alpaca range for the same instrument with its interval and the selected range's status. A cold chart gets priority for up to two of the four collection slots per cron tick. The other slots serve the regular queue.

## Observed results

The probes used anonymous `POST /info`, resolved spot pair indexes with `spotMetaAndAssetCtxs`, and read top-20 book levels on each side with `l2Book`. A WebSocket client received both a HYPE spot book and a `pong` on the initial connection and after closing and reconnecting. The comparison filtered the open bucket and buckets without trades. Requests ran at 18:05–18:08 UTC. Candle windows ended at the last completed bucket for each interval.

| Terminal instrument | HyperCore spot | 1D at 5m · Hyperliquid / Kraken | 1W at 30m · Hyperliquid / Kraken | 1M at 1d · Hyperliquid / Kraken |
| --- | --- | ---: | ---: | ---: |
| BTC | UBTC/USDC `@142` | 288 / 288 | 336 / 336 | 30 / 30 |
| ETH | UETH/USDC `@151` | 288 / 288 | 336 / 336 | 30 / 30 |
| SOL | USOL/USDC `@156` | 283 / 288 | 336 / 336 | 30 / 30 |
| HYPE | HYPE/USDC `@107` | 288 / — | 336 / — | 30 / — |

At matched five-minute closes, the median absolute numerical difference versus Kraken USD was 1.57 bp for BTC, 2.84 bp for ETH and 3.73 bp for SOL. The comparison uses the quoted numbers directly. It includes the USD/USDC difference, the wrapped product basis and venue price differences. It measures neither execution costs nor accuracy against a benchmark. The current Chainlink USD references were approximately 69, 142, 64 and 9 minutes old respectively at the same evaluation. The venue books had timestamps within seconds of retrieval. Keep observed trade, book and oracle times distinct.

| xStock spot book | 1D at 5m | 1W at 30m | 1M at 1d | Sample best bid/ask spread |
| --- | ---: | ---: | ---: | ---: |
| NVDAx/USDC `@702` | 65 / 288 | 226 / 336 | 30 / 30 | 6.41 bp |
| SPYx/USDC `@703` | 17 / 288 | 55 / 336 | 30 / 30 | 4.03 bp |
| QQQx/USDC `@704` | 18 / 288 | 70 / 336 | 30 / 30 | 4.28 bp |

The issuer identifies these as spot xStocks. For NVIDIA, Terminal's hosted delayed Alpaca SIP series delivered 40 of 40 five-minute bars from 14:30 to 17:50 UTC, with the end exclusive. Hyperliquid NVDAx delivered 14 of 40 in the same regular-session window. NVDAx, SPYx and QQQx offer their own prices and depth when the underlying market is closed. Compare each token with its underlying using the issuer's conversion basis. Treat HIP-3 markets as perpetuals with their own quote, funding and market identity. HyperCore books also describe a different product and venue from the Robinhood Chain stock tokens in Trade. [xStocks launch](https://xstocks.com/news/xstocks-goes-live-on-hyperliquid-bringing-the-markets-deepest-tokenized-equities-framework-to-traders) · [HIP-3](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals)

The ANT and NVIDIA perpetuals each returned 168 of 168 completed hourly candles across a seven-day sample. At the catalog check, trade[XYZ] listed an active perpetual for each of the 10 tracked equities. These use the same Markets chart and collector with separate venue identifiers. The [Trade walkthrough](TRADE-PLAN.md#observed-ant-paper-route) uses Robinhood Chain direct USDG pools for all 10 tracked stock tokens plus SPY and QQQ tokenized ETFs.

## What the pilot changes

- **Recent crypto candles.** Run `HYPERLIQUID_SPOT_DATA=1 npm run dev` from the worktree. This selects HyperCore spot for BTC, ETH and SOL, alongside existing HYPE candles, and uses the native charts in place of browser embeds for those enabled series. The dashboard and MCP use the same collector and return the actual pair, USDC, coverage and series ID. The flag takes precedence over `KRAKEN_MARKET_DATA` and can be disabled to restore prior venue selection.
- **What becomes optional.** A deployment that chooses HyperCore spot exclusively can drop its Kraken OHLC integration and its Kraken TradingView embeds for recent crypto history. Keep both paths during evaluation. Kraken already supports anonymous OHLC requests. The main improvement is one venue covering four pairs together with order-book data. [Kraken OHLC](https://docs.kraken.com/api/docs/rest-api/get-ohlc-data/)
- **What to keep.** The All chart uses the Coin Metrics daily USD archive. Chainlink remains the USD reference series, and Alpaca remains the listed-share and ETF candle source. Keep the SEC and news pipelines, macro releases, Robinhood Chain collectors, and the separate Trade executor. A Hyperliquid account snapshot or fill history replaces custom account indexing only for covered HyperCore accounts and within the endpoint's history limits. Use `spotClearinghouseState` for spot balances and `clearinghouseState` for perpetual positions. [Hyperliquid Info endpoints](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) · [Spot account data](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot)

## Promotion criteria

Run this alongside Kraken for the intended symbols during the existing research review window. Compare candle coverage, time from close to usable bar, retained timestamps on failure and venue price differences. Revalidate the exact pairs against the upstream spot catalog. Establish the permitted uses for public dashboard display, retention and onward MCP delivery before publishing the pilot. Anonymous reads demonstrate API access. Redistribution rights remain unverified. [Hyperliquid interface terms](https://app.hyperliquid.xyz/terms) · [Terminal research MVP](RESEARCH-MVP.md)

Keep REST for completed candles in this pilot. The public API returns at most 5,000 recent candles per requestable series. Keep deeper archives and retained evidence for reconstruction. For a follow-up depth feed, start with one shared upstream socket for the tracked pairs, use heartbeats when idle, and resnapshot on reconnect before marking the book current. Apply weighted budgets and coalesce subscriber requests. Cloudflare Durable Object outbound sockets do not hibernate, so measure the cost and recovery behavior before leaving one open. The pilot verified WebSocket data and reconnection locally and uses REST in the app. [Candle limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot) · [API limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits) · [WebSocket recovery](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket) · [Cloudflare WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)

To reproduce the spot catalog and one book check, run:

```sh
curl --fail --silent --show-error --json '{"type":"spotMetaAndAssetCtxs"}' https://api.hyperliquid.xyz/info
curl --fail --silent --show-error --json '{"type":"l2Book","coin":"@107"}' https://api.hyperliquid.xyz/info
```
