# Backend handoff for market data and Wire

Read AGENTS.md, PLAN.md and SOURCES.md first. Work one numbered ticket at a time. Start with ticket 1. Keep the current layout, instrument IDs and comparison semantics. Use deterministic provider fixtures in tests. Report entitlement blockers separately from code defects.

## Reproduce before editing

Production snapshot on 28 Dec 2026 at 02:31 UTC. All four requests returned HTTP 200. Inspect the payload, since HTTP success includes partial and unavailable results. The counts below describe one sample, not fixed test expectations.

| Request | Observed result |
| --- | --- |
| /api/market-data | All nine equities had null change. Eight had Chainlink references. NET had a stale published close. SPY and QQQ had reference moves. |
| /api/history?id=NET&range=1W | Partial, one published close |
| /api/history?id=AAPL&range=1W | Available, 11 Chainlink observations |
| /api/news-discovery | GDELT unavailable, zero items. Cause unknown. |

Run against the local Worker or set BASE to the deployed origin for read-only comparison. Use the live routes below. The overview fixture route is simulated.

```sh
BASE=${BASE:-http://127.0.0.1:8791}
curl -fsS "$BASE/api/market-data" | jq '.quotes[] | {id,source,state,change,comparison,comparisonWindow,referenceChange,observation}'
for id in AAPL MSFT NVDA AMZN GOOGL META TSLA ANT NET SPY QQQ; do
  curl -fsS "$BASE/api/history?id=$id&range=1W" | jq '{id,source,unit,state,kind,coverage,retainedAt,count:(.points|length)}'
done
curl -fsS "$BASE/api/news-discovery" | jq '{state,source,sources,retrievedAt,count:(.items|length)}'
```

## 1. Restore comparable equity changes and NET history

**Dependency.** The existing Massive adapter needs an authorized MASSIVE_API_KEY covering the tracked stocks, split-adjusted bars, browser display and API/MCP delivery. Confirm coverage and rights with the owner before enabling it. Never print a secret or include it in a fixture. Without access, finish the fixture and fallback tests and report live verification as blocked. Do not buy data or change production bindings as part of this ticket.

1. Trace src/index.js marketData → src/market/sources.js queryMarketData and equityQuotesFor → src/market/massive-equities.js queryMassiveQuotes. Check the actual returned source per symbol. A configured key alone does not prove success. The adapter catches errors and can fall back per symbol. Add sanitized diagnostics for timeout, denial, rate limit, invalid payload and empty data. Verify one symbol failing leaves the others intact.
2. In src/market/equity-comparison.js preserve withSessionComparison. The watchlist change is 100 × (later adjusted close / earlier adjusted close − 1) across the same two completed US sessions. A current trade can supply the displayed price but cannot replace a close. Keep referenceChange separate, even if the detail view displays it. Keep missing change null and a genuine unchanged pair at zero.
3. Review the 20:15 New York cutoff and the union of returned daily dates in queryMassiveQuotes. Test a holiday weekend, an early close, a split, a missing bar for one stock, and a missing latest session across all stocks. Verify the chosen pair against a known completed-session fixture. Do not silently shift a single ticker to older dates or label a stale pair as current.
4. Trace src/index.js marketHistory → queryMassiveCandles (1W defaults to 30m). On failure, src/market/sources.js queryHistoryAnchor returns src/market/published-equity-close.js for NET. This is a fixed 24 Dec 2026 observation, not a polling feed. Preserve its date and stale flag until superseded. The two prices used for its fallback calculation are not a verified time series.
5. Test the case where the snapshot fails but bars succeed. In src/overview/main.tsx Sparkline currently skips a published-close quote before requesting history. If the backend can return valid independent history, expose that capability and allow the client to request it. Keep the gate in trendPoints. It requires at least three finite in-window points spanning at least 3.5 days, latest at most four days old. Test sparse, stale and out-of-window samples. Never synthesize points or read data out of TradingView.

**Pass condition.** With entitled fixtures, all nine stocks have the same comparison dates and valid values where supported. NET renders a trend from qualifying bars. Check in a visible trend column with the watchlist at least 324 CSS pixels wide. Without coverage, show honest gaps. Compare the same snapshot through /api/market-data and MCP get_quotes, then /api/history and get_history. Use get_candles for actual OHLCV only. Match IDs, units, source, timestamps in Unix milliseconds, freshness, comparison windows and coverage. Inspect src/mcp/queries.js and contracts.js if fields differ.

## 2. Prevent stale or partial history from looking complete

- In src/index.js verify cache separation with and without equity entitlement, cold start, stale refresh and provider recovery. Ensure an older fallback never replaces newer verified bars. Reproduce a one-point fallback followed by full provider recovery. Inspect retainedAt and observedTo independently. Change cache versions only if payload semantics change.
- In queryMassiveCandles a next_url currently yields partial history. Test pagination with deduplication, ordering, a bounded request budget and a failed second page. Only request approved provider origins. Keep partial coverage explicit when incomplete.
- Regression checks only unless reproduced. Keep SPY/QQQ distinct from SPX/NDX, and oracle moves distinct from close comparisons. Preserve the crypto ALL daily archive in src/market/history.js, WETH swap units versus TENDIES USD quotes, daily WTI and Treasury observation dates, and private marks by share class. Verify archive outages remain partial or unavailable. Do not join different series to fill a gap.

## 3. Diagnose World feed outages independently

Trace src/index.js discoveryNews → src/market/news-discovery.js queryDiscoveryNews. One GDELT query covers both AP and Reuters. The catch currently loses the reason. Record sanitized status, duration and failure category. Test 429, timeout, non-JSON, malformed JSON shape, successful empty articles and valid articles. Missing articles currently defaults to an empty array. Confirm the provider contract before classifying that case. Respect retry guidance and cache successful responses. Keep official feeds available during discovery failure. Preserve original URLs, attribution, and the distinction between first seen and publication time. Compare /api/news-discovery with the discovery subset of MCP get_news and World. Direct publisher ingestion is a separate rights decision.

## Verification and report

Extend test/worker.test.js and test/mcp.test.js first. Use test/equities.test.js, test/history.test.js and test/wire.test.js for provider-specific cases.

```sh
node --test test/worker.test.js test/mcp.test.js test/equities.test.js test/history.test.js test/wire.test.js
npm test
npm run typecheck
npm run build
```

Return a before/after table by instrument showing source, observation date, change basis, comparison dates, weekly count, first and last point, and stale or retained state. Separate fixture results from live observations. List unresolved access requirements. Update SOURCES.md only for verified changes.
