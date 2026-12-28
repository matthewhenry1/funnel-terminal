# Market data and Wire reconciliation

## Implementation

- A scheduled Cloudflare Durable Object maintains one market snapshot across browser and MCP readers. Warm reads serve storage. The scheduler refreshes in the background, and simultaneous cold requests share one load. The official Wire has its own five-minute refresh budget.
- History refreshes coalesce by instrument, range and interval. Available series refresh after three minutes on demand. Partial results retry after one minute. A failed or older result retains the last stronger series with `retainedAt`. Company filings and valuations also share stored results.
- AP and Reuters discovery share a Durable Object. It polls GDELT DOC at most every 30 minutes after success, backs off after failures, honors `Retry-After`, and reads the public article-list RSS every ten minutes. Discovery links are retained for up to 72 hours. A GDELT date remains a seen time. Reuters Markets and Business links appear in Markets. Other discovered AP and Reuters stories appear in World.
- The World tab also includes English-language EU Council releases about sanctions, trade, energy, and foreign policy. The Council supplies update timestamps for some releases. Those rows display an update timestamp and leave publication time unknown.
- The Massive adapter uses the published 2026–2028 US exchange schedules, independent of which symbols return bars. It requires both sessions for a close comparison and retains the original basis of fallback moves. Candle pagination is bounded to three pages and keeps partial results on interruption. NET can request independent history when the licensed adapter is enabled even if its quote falls back to a published close.
- Existing MCP subscriptions can read the same stored snapshots through their current polling path. Durable market and news replay, event IDs and delivery cursors remain follow-up work under PLAN.md.

## Outstanding feed access

Production had no Worker secret bindings at the start of reconciliation. An entitled Massive key is required for shared session closes and trade-derived NET history. Direct AP and Reuters coverage needs authorized text feeds and terms for public display and MCP delivery. The GDELT discovery index returned HTTP 429 in direct probes. Its article-list mirror responded, but the sampled holiday-window feed contained no matching publisher links. Check per-source status before treating discovery as a breaking-news feed.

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

## Production verification after deployment

28 Dec 2026, around 02:48 UTC. The scheduled snapshot advanced, and six concurrent reads returned the same collection timestamp. MCP get_quotes agreed with HTTP on source, value, change and observation time across all eleven instruments below. MCP get_history matched the NET fallback. World returned eight EU Council releases. AP and Reuters discovery each returned unavailable with zero links. Hacker News was unavailable in this sample.

All timestamps are UTC. The earlier baseline above records the available pre-deployment evidence. Individual weekly counts are sampling results and may change between reads.

| Instrument | Quote source | Observed | Change basis and window | 1W count | First → last | Status |
| --- | --- | --- | --- | ---: | --- | --- |
| AAPL | Chainlink reference | 27 Dec 17:56 | Unavailable, session closes needed | 11 | 21 Dec 14:30 → 27 Dec 17:56 | Available |
| MSFT | Chainlink reference | 27 Dec 17:51 | Unavailable, session closes needed | 15 | 21 Dec 14:40 → 27 Dec 17:51 | Available |
| NVDA | Chainlink reference | 27 Dec 17:41 | Unavailable, session closes needed | 19 | 21 Dec 14:06 → 27 Dec 17:41 | Available |
| AMZN | Chainlink reference | 27 Dec 17:17 | Unavailable, session closes needed | 13 | 21 Dec 14:00 → 27 Dec 17:17 | Available |
| GOOGL | Chainlink reference | 27 Dec 17:52 | Unavailable, session closes needed | 16 | 21 Dec 15:58 → 27 Dec 17:52 | Available |
| META | Chainlink reference | 27 Dec 17:17 | Unavailable, session closes needed | 19 | 21 Dec 14:35 → 27 Dec 17:17 | Available |
| TSLA | Chainlink reference | 27 Dec 15:58 | Unavailable, session closes needed | 18 | 21 Dec 15:08 → 27 Dec 15:58 | Available |
| ANT | Chainlink reference | 28 Dec 02:20 | Unavailable, session closes needed | 27 | 21 Dec 12:04 → 28 Dec 02:20 | Available |
| NET | Published close | 24 Dec 18:00 | Unavailable, session closes needed | 1 | 24 Dec 18:00 → 24 Dec 18:00 | Stale quote, partial history |
| SPY | Chainlink reference | 27 Dec 14:39 | Oracle move, 24 Dec 14:38 → 25 Dec 14:38 | 10 | 21 Dec 15:10 → 27 Dec 14:39 | Available |
| QQQ | Chainlink reference | 27 Dec 15:06 | Oracle move, 24 Dec 15:05 → 25 Dec 15:06 | 13 | 21 Dec 16:44 → 27 Dec 15:06 | Available |

## Equity verification checklist

**Dependency.** The existing Massive adapter needs an authorized MASSIVE_API_KEY covering the tracked stocks, split-adjusted bars, browser display and API/MCP delivery. Confirm coverage and rights with the owner before enabling it. Never print a secret or include it in a fixture. Without access, finish the fixture and fallback tests and report live verification as blocked. Do not buy data or change production bindings as part of this ticket.

1. Trace src/index.js marketData → src/market/sources.js queryMarketData and equityQuotesFor → src/market/massive-equities.js queryMassiveQuotes. Check the actual returned source per symbol. A configured key alone does not prove success. The adapter catches errors and can fall back per symbol. Add sanitized diagnostics for timeout, denial, rate limit, invalid payload and empty data. Verify one symbol failing leaves the others intact.
2. In src/market/equity-comparison.js preserve withSessionComparison. The watchlist change is 100 × (later adjusted close / earlier adjusted close − 1) across the same two completed US sessions. A current trade can supply the displayed price but cannot replace a close. Keep referenceChange separate, even if the detail view displays it. Keep missing change null and a genuine unchanged pair at zero.
3. Review the 20:15 New York cutoff and the union of returned daily dates in queryMassiveQuotes. Test a holiday weekend, an early close, a split, a missing bar for one stock, and a missing latest session across all stocks. Verify the chosen pair against a known completed-session fixture. Do not silently shift a single ticker to older dates or label a stale pair as current.
4. Trace src/index.js marketHistory → queryMassiveCandles (1W defaults to 30m). On failure, src/market/sources.js queryHistoryAnchor returns src/market/published-equity-close.js for NET. This is a fixed 24 Dec 2026 observation, not a polling feed. Preserve its date and stale flag until superseded. The two prices used for its fallback calculation are not a verified time series.
5. Test the case where the snapshot fails but bars succeed. In src/overview/main.tsx Sparkline currently skips a published-close quote before requesting history. If the backend can return valid independent history, expose that capability and allow the client to request it. Keep the gate in trendPoints. It requires at least three finite in-window points spanning at least 3.5 days, latest at most four days old. Test sparse, stale and out-of-window samples. Never synthesize points or read data out of TradingView.

**Pass condition.** With entitled fixtures, all nine stocks have the same comparison dates and valid values where supported. NET renders a trend from qualifying bars. Check in a visible trend column with the watchlist at least 324 CSS pixels wide. Without coverage, show honest gaps. Compare the same snapshot through /api/market-data and MCP get_quotes, then /api/history and get_history. Use get_candles for actual OHLCV only. Match IDs, units, source, timestamps in Unix milliseconds, freshness, comparison windows and coverage. Inspect src/mcp/queries.js and contracts.js if fields differ.

## History verification checklist

- In src/index.js verify cache separation with and without equity entitlement, cold start, stale refresh and provider recovery. Ensure an older fallback never replaces newer verified bars. Reproduce a one-point fallback followed by full provider recovery. Inspect retainedAt and observedTo independently. Change cache versions only if payload semantics change.
- In queryMassiveCandles a next_url currently yields partial history. Test pagination with deduplication, ordering, a bounded request budget and a failed second page. Only request approved provider origins. Keep partial coverage explicit when incomplete.
- Regression checks only unless reproduced. Keep SPY/QQQ distinct from SPX/NDX, and oracle moves distinct from close comparisons. Preserve the crypto ALL daily archive in src/market/history.js, WETH swap units versus TENDIES USD quotes, daily WTI and Treasury observation dates, and private marks by share class. Verify archive outages remain partial or unavailable. Do not join different series to fill a gap.

## Wire verification checklist

Exercise HTTP 429 with and without Retry-After, transport timeout, invalid JSON, empty valid results, and a populated article list. Verify browser and MCP share per-source states and preserve original URLs, attribution, and the distinction between update, first-seen and publication time. Direct publisher activation follows verified access and distribution terms.

## Verification and report

Run test/reconciliation.test.js for shared collection, early closes, missing bars and paginated candles. The existing Worker, MCP and Wire tests cover response shape and provenance.

```sh
node --test test/reconciliation.test.js test/worker.test.js test/mcp.test.js test/equities.test.js test/history.test.js test/wire.test.js
npm test
npm run typecheck
npm run build
```

Return a before/after table by instrument showing source, observation date, change basis, comparison dates, weekly count, first and last point, and stale or retained state. Separate fixture results from live observations. List unresolved access requirements. Update SOURCES.md only for verified changes.

## Listed research pilot local sample

Run `node scripts/probe-research-mvp.mjs http://127.0.0.1:8791` after scheduled collection. The probe compares the same observations across HTTP and MCP and reports mismatches and freshness. Record the output for each acceptance window. For the cold-to-warm drill, run the probe before and after a scheduled tick.

At 17:47 UTC on 28 December 2026, the local Worker returned 36 completed 5m, 52 completed 30m and 19 daily bars for each of NVDA, AAPL and SPY. All nine responses matched through HTTP and MCP, with zero missing expected bars. The probe identified a missing HTTP unit on retained Treasury quotes. After normalizing the unit, all five monitored quotes agreed and reported fresh data at the time of the sample. Independent source reconciliation and the ten-session acceptance window remain open.
