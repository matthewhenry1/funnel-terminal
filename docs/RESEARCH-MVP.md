# Can an agent reconstruct a market move?

Draft for review · 28 December 2026 · [Project plan](PLAN.md) · [Recurring trading review](TRADING-REVIEW.md)

**Release test** — An agent goes offline for an hour around an NVIDIA or Apple announcement. On return it can show what was published, when Terminal first knew, how the stock moved relative to SPY, and which facts were missing at the time. The same query in the browser shows the same evidence. A nearby report remains a possible explanation.

Green means reliable **delayed research** for a named universe and sources. Report four separate results. A pass for two equities says nothing about general breaking news, target-chain discovery or profitable execution.

## Starting point

Production MCP sample on 28 December 2026. Repeat with default intervals and record the UTC run time. These are response states from one sampling period. A cold read can request collection. Measure the next scheduled refresh before diagnosing a provider failure.

| get_candles | 1D | 1W | 1M |
| --- | --- | --- | --- |
| NVDA | Unavailable | Available | Unavailable |
| AAPL | Unavailable | Partial | Partial |
| BTC and SOL, each | Disconnected | Disconnected | Disconnected |
| TENDIES | Available | Partial | Partial |

Two of 15 responses reported available, four partial and nine unavailable. A second immediate equity pass returned the same states. TENDIES bars were denominated in WETH. Check actual bucket coverage even for an available response.

Default get_news instrument queries returned 23 NVDA and 8 AAPL records from SEC EDGAR and Fiscal.ai. Markets was partial with one Treasury source unavailable. World was available. This sample cannot establish completeness, first delivery latency or recovery after disconnection.

## Build in this order

Use the [Market data implementation plan](MARKET-DATA-IMPLEMENTATION.md) for provider selection, scheduled collection, shared reads and market observations as of first receipt.

1. **Measure before expanding feeds.** Run a scheduled read-only probe for NVDA, AAPL and SPY with no dashboard open. Record each response state, age, observed bounds, source, expected next update and last successful collection. Separate queued, delayed, empty, stale, disconnected and failed reads. Check feed permissions for retention and MCP delivery within the project budget.
2. **Make history dependable.** Preload the nine equity and ETF series below, then refresh incrementally and repair gaps. Compare with the entitled source. Preserve bar close, receipt, revision, adjustment basis and session. Never substitute an oracle point for a trade. Make failures visible from both clients.
3. **Make reporting recoverable.** Extend the existing filing replay pattern to permitted company headlines and selected official releases. Start with SEC current reports, entitled Alpaca company news, Fed policy statements and BLS CPI. Keep World and additional publishers separately scored. Preserve publisher ID, URL, version, explicit instrument links, publication, discovery and first receipt. Use discovery time only as discovery time. Treat scheduled releases and published results separately.
4. **Prove the combined workflow.** Use the existing queries and proposed replay extensions to reproduce the case below. Publish the measured results and failed cases alongside the next trading review. Change one failing condition at a time and rerun the same tests.

## Proposed acceptance criteria

Run for ten consecutive US trading sessions including the intervening weekend. Keep denominators and failures in the report. Insufficient evidence stays unverified. These are proposed targets, not measured service levels.

| Capability | Green for this pilot when |
| --- | --- |
| Cross-market intelligence | At the open, midday and after the delayed close each session, both clients agree on NVDA, AAPL, SPY, BTC and US10Y identity, units, values, timestamps and freshness. All 30 checks distinguish SPY from SPX, daily yields from intraday prices and closed sessions from outages. Stale or missing data never enters a comparison. |
| Filings and replay | Reconcile every NVDA and AAPL 8-K and 8-K/A against EDGAR in the window. Recover all IDs and amendments after an hour offline, with zero duplicates after deduplication. Test an expired cursor and an outage. Replay a known historical amendment if none occurs live and label that result separately. |
| News and possible catalysts | Compare retained events with independent snapshots of each named upstream feed over the same window. Account for every eligible item and correction. For at least 20 live items with precise publication timestamps, report median and p95 publication-to-first-receipt delay, targeting p95 at or below five minutes. Report per-source counts, unknown timestamps and gaps separately. Require a live observation per source before declaring that source green. Test duplicate delivery, withdrawal, outage and recovery. |
| Historical prices | For NVDA, AAPL and SPY, check 1D at 5m, 1W at 30m and 1M at 1d after each delayed close. All 90 reads must cover every expected completed regular-session bucket or carry a verified exception such as a halt. Match source OHLCV at source precision. Flag open bars and exclude them from returns. Test a holiday, early close, split and missing bar. |

A source outage should fail the affected coverage check even if the application displays it correctly. Keep failure handling and actual availability separate. Longer observation windows may be needed for infrequent releases.

## One end-to-end demonstration

- Pick a real filing and retain the original evidence. Record publication time, first receipt and the agent's last cursor. Disconnect before receipt and reconnect an hour later.
- Reconstruct what was available at receipt using only versions received by then. Show the age of the last completed, available bar. If none qualifies, state that explicitly.
- In a separate retrospective view, compare the last completed regular-session 5-minute bar close before publication with the close 30 trading minutes after publication, using identical timestamps for SPY. For an after-hours event use the next session's first 30 minutes. Report both percentage returns and their difference in percentage points. Wait for delayed bars and suppress the comparison if either leg is incomplete.
- Replay with a duplicate headline, a later correction and an unavailable feed. The original view must remain reproducible. Show the correction in the later view, identify the gap and leave cause unknown.

## Handoff to token discovery

Apply the same replay and history checks to finalized TENDIES/WETH swaps on Robinhood Chain. Distinguish verified no-trade intervals from collector gaps and test rollback of an orphaned block. Score BTC and SOL spot coverage separately once authorized. None of these series measures the price of a tokenized stock.

Before assessing purchases, require a separate scope review for one target chain, verified token identity, launch and liquidity events, size-specific two-way quotes and external execution reconciliation. For memecoins, prioritize pool and sellability evidence over company news. Keep signing outside Terminal. Use the [trading review](TRADING-REVIEW.md) to evaluate the remaining blockers.
