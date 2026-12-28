# Backlog

## Charting engine

The Markets detail view uses TradingView Lightweight Charts for source-backed line charts. It preserves saved history, observation times, units, and partial coverage. The chart includes TradingView attribution. [Lightweight Charts](https://github.com/tradingview/lightweight-charts#license)

Add candlesticks when verified OHLC bars are available.

Revisit TradingView Advanced Charts if the project qualifies for free access and needs built-in drawing tools, comparisons, or indicators. [TradingView licensing and eligibility](https://www.tradingview.com/free-charting-libraries/)

## Below the chart

- **Venue depth.** Show timestamped bid and ask levels when a venue exposes an order book with suitable display and MCP rights. Start with a supported crypto pair. Evaluate pool liquidity by price band for Tendies, which trades through a Uniswap pool. [Uniswap pool mechanics](https://developers.uniswap.org/docs/get-started/concepts/how-uniswap-works)
- **Instrument news.** The company panel and MCP expose SEC 8-K filings for tracked equities using verified issuer CIKs. Extend the panel with issuer press releases and licensed publisher records carrying instrument identifiers.

## Wire coverage

- Verify consistent AP and Reuters coverage from the GDELT article index. World shows indexed headlines and original links with GDELT attribution and a discovery timestamp. Track upstream availability and time to discovery before relying on it for breaking coverage. [GDELT DOC API](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/)
- Compare Reuters and AP breaking-news packages for World and Business coverage, delivery and correction timing, and rights for browser display and MCP. [Reuters Connect](https://reutersagency.com/content-delivery-platforms/reuters-connect/) · [AP Media API](https://api.ap.org/media/v/docs/Getting_Started_API.htm)
- Verify a stable release source for Treasury quarterly refunding and weekly EIA petroleum inventories. Use actual publication or report data alongside the release schedule. [Treasury refunding](https://home.treasury.gov/policy-issues/financing-the-government/quarterly-refunding) · [EIA weekly petroleum report](https://www.eia.gov/petroleum/supply/weekly/)
