# Backlog

## Charting engine

The Markets detail view uses TradingView Lightweight Charts for source-backed line charts. It preserves saved history, observation times, units, and partial coverage. The chart includes TradingView attribution. [Lightweight Charts](https://github.com/tradingview/lightweight-charts#license)

Add candlesticks when verified OHLC bars are available.

Revisit TradingView Advanced Charts if the project qualifies for free access and needs built-in drawing tools, comparisons, or indicators. [TradingView licensing and eligibility](https://www.tradingview.com/free-charting-libraries/)

## Below the chart

- **Venue depth.** Show timestamped bid and ask levels when a venue exposes an order book with suitable display and MCP rights. Start with a supported crypto pair. Evaluate pool liquidity by price band for Tendies, which trades through a Uniswap pool. [Uniswap pool mechanics](https://developers.uniswap.org/docs/get-started/concepts/how-uniswap-works)
- **Instrument news.** Add a short list below the chart using publisher-supplied instrument tags or exact company identifiers from first-party releases and filings. Keep those mappings available to the same Wire and MCP query. Validate ambiguous matches before displaying an article.
