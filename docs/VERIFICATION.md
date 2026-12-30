# Verify research and execution

Run against the local Worker first. For a requested deployment, record the Git revision and compare the hosted responses independently. Keep observations from fixtures, local live providers and production separate. HTTP success can contain stale, partial or unavailable data.

## Checks for any change

```sh
npm test
npm run typecheck
npm run build
```

For UI changes use desktop and narrow widths, keyboard focus and both themes. Test empty, partial, stale and recovered observations. Confirm labels, units, source links and explicit simulation states.

## Market and Wire parity

```sh
node scripts/probe-research-mvp.mjs http://127.0.0.1:8791
```

The probe compares quote and history payloads for NVDA, AAPL, SPY, BTC and US10Y. Run after scheduled collection. For cold reads, rerun after a scheduled tick. Check actual series identity, completion, coverage, units, freshness and source. Concurrent reads should reuse stored data and coalesce ingestion. Check holidays, early closes, splits, missing bars, adjustments, provider failure and recovery. Keep licensed Alpaca bars, ETF proxies, reference feeds, daily releases, and separately sourced archive series identifiable.

For a research reliability review, sample ten consecutive US sessions and the intervening weekend. Check snapshots at open, midday and after the delayed close. Reconcile the 1D 5m, 1W 30m and 1M 1d series for NVDA, AAPL and SPY with the entitled source. Record expected versus supplied completed bars and verified exceptions. For Wire, compare each named upstream source to retained observations, measure publication-to-first-receipt p50/p95, and report unknown publication times and outages separately. Validate corrections, duplicates, withdrawals, rate limits and successful empty results.

## Recover one filing

1. Save an NVDA or AAPL replay cursor before a known filing. Reconnect after a gap, recover the accession, publication and receipt times and acknowledge each distinct event once. Test an amendment, a duplicate and an expired cursor.
2. Reconstruct what was known at receipt using retained bars and their first-received timestamps. Mark gaps. Some market and news reads are current snapshots. Capture any such inputs at decision time for a replayable run.
3. In a separate retrospective calculation, compare the last completed regular-session 5m close before publication with the close 30 trading minutes later, using the same timestamps for SPY. Use the next session's first 30 minutes for an after-hours filing. Suppress comparisons with incomplete bars. Show the report and the price move as separate observations.

See [filing replay](MCP.md#filing-event-pilot) for the cursor contract and [Trade](TRADE-PLAN.md#durable-replay-proof) for the independent paper workflow.

With an operator paper token loaded into the environment, run the browser/API and MCP proof against an authorized Worker. The script uses the latest retained NVIDIA filing unless supplied a cursor as the third argument. It creates simulated paper records for the configured account.

```sh
node scripts/probe-paper-replay.mjs http://127.0.0.1:8791
```

The script reads the token from `TERMINAL_PAPER_TOKEN` and prints only run, filing, receipt and simulated balance data.

## Alpha parity

Open the launch list and a deep-linked token. Compare `get_alpha_token` to `/api/alpha/token` for the same chain-qualified ID and retained revision. Match profile, source block, marks, receipt evidence and explicit missing metrics. Compare the bounded activity window through browser and MCP. Confirm that launch replay preserves order and returns a correction after a reorg. Record observed head lag, gaps, rate limits and rankable pool count.

### Alpha strategy data capture, 2026-12-29

Run `node scripts/probe-alpha-strategy-data.mjs` for a bounded, keyless research snapshot. The 19:49–19:51 UTC capture made 18 successful read requests with no production writes or scheduled collectors. Use this sample to inspect discovery and input coverage. It contains no forward strategy returns. A repeat capture at 19:53 UTC used 17 successful requests. Recent and trending still shared zero mints, trending and most-traded shared ten, and all three exact pools again lacked a complete latest hour.

| Evidence | Observation |
| --- | --- |
| Coin discovery | The 30 Jupiter recent mints and 30 one-hour trending mints shared zero. Trending and most-traded shared nine of 30. The 30 Jupiter recent mints shared one base mint with GeckoTerminal’s 20 new Solana pools. Terminal’s 25 recent Pons launches shared six exact pool IDs with GeckoTerminal’s 20 new Robinhood pools. These are intersections of bounded provider lists. |
| Identity | In all 30 Jupiter recent rows, `firstPool.id` equaled the mint address. MOON appeared in both Solana sources. A finalized account read at slot 487517612 identified Jupiter’s address as a Token-2022 mint and GeckoTerminal’s separate address as a Pump-program account. The owner check verifies account roles. The verified migration and executable quote remain separate proof. [Mint](https://explorer.solana.com/address/6iPBJcr3RUgEkBQaEx7Q9F7CoJK1kkjHgc4aVG8hpump) · [Pump account](https://explorer.solana.com/address/4WcLHqiFLHMdu6YGsBJs9wyVHpygVaEvDV7AWxpRBica) |
| Price coverage | Six hours from 13:45 to 19:45 UTC had 72 possible five-minute intervals. Exact-pool native SOL candles returned 57 on FARTCOIN Raydium, 18 on FARTCOIN PumpSwap and 68 on NEET PumpSwap. All three lacked at least one bar in the latest hour. The contiguous-hour rule withheld returns. DexPaprika independently matched both mints on the Raydium pool and both contracts on the configured TENDIES pool. [Raydium pool](https://www.geckoterminal.com/solana/pools/Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw) |
| Receipt attribution | The Terminal wallet window through 19:31:05 UTC contained 29 observed swaps. Seven were attributed, 10 unresolved and 12 excluded. One of six displayed addresses showed both directions in the covered window. Full position basis and follower returns remain unknown. |
| Event and adoption inputs | Coinbase reported SOL-USD online with trading enabled and no listing timestamp field. DefiLlama returned separate Hyperliquid seven-day fees of $19,857,167 and holder revenue of $14,662,393 under its published scope. An activation event needs its own source; fee and holder series keep their own metric IDs. [Coinbase product schema](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-single-product) · [DefiLlama definitions](https://docs.llama.fi/analysts/data-definitions) |

### Alpha decision controls from retained windows, 2026-12-29

Run `node scripts/probe-alpha-strategy-controls.mjs ALPHA_SQLITE_EXPORT` against the retained incident copy. The command opened SQLite read-only and joined each immutable publication to its exact activity window by observation timestamp, with that time no later than publication. All 23 publications mapped to complete windows across 20 distinct signal pools. The control universe uses the verified, unambiguous native-ETH rows in that same window. This includes the signal pool when a simple policy would choose it.

| Policy | Same pool as signal | Different pool |
| --- | ---: | ---: |
| Newest launch in the same window | 10 | 13 |
| Highest gross ETH flow | 4 | 19 |
| Highest net ETH flow | 11 | 12 |

With argument `723` the command prices the two flow controls and the signal on the same retained finalized entry and 1h blocks, using at most ten read-only JSON-RPC methods. All three 0.01 ETH buys quoted. Every exact-size sell returned insufficient liquidity, so every return stayed null. The newest-in-window policy selected the signal itself. The earlier separate preceding-hour test matched a distinct 8MORE control, which also lacked an executable 1h exit. This demonstrates meaningful selection disagreement across the pilot and gives no matched cost-adjusted return. [Entry block](https://robinhoodchain.blockscout.com/block/149146724) · [1h block](https://robinhoodchain.blockscout.com/block/149180780) · [Gross-flow control](https://robinhoodchain.blockscout.com/tx/0xce309b50bbaca2f880dc518aade6b231c5529d65e9b448df1c70c3dae04545a8) · [Net-flow control](https://robinhoodchain.blockscout.com/tx/0x0672e842b3dae751e7b4a62f011396bda3aac29ab793eda3ebc88e2e8d5fd0df)

### Sepolia wallet execution and fork receipt 2026-12-29

The disposable agent wallet ran the production authentication, quote, prepare and receipt code on a loopback fork of Sepolia block 12,438,794. It authenticated through a Sepolia SIWE challenge, simulated and signed the exact Uniswap V2 input, and confirmed a local receipt and ERC-20 balance delta. The fork returned 32.390891 test USDC for 0.001 test ETH and charged local gas of 0.000130755713399115 test ETH. Treat these values as execution evidence for the fork. The harness broadcasts exclusively to loopback. Mainnet Ethereum and Solana quote and prepare requests are rejected before provider or intent-storage calls. Existing paper execution remains covered by the automated tests.

## Scheduled Alpha paper quality 2026-12-29

At 21:00 UTC the report read two hosted paper-history pages covering 37 publications from 31 pools. The 1h target had elapsed for 36 publications. Twenty-nine were unsampled, three missed entry, four failed the immediate 0.01 ETH sell check, and one legacy sample lacked a recorded sell check. There were zero measured 1h exits under the current entry rule. The signal breakdown was 30 launch buying, six net buying, and one volume acceleration. The launch-recency comparison had no eligible pair with retained matching anchors. Win rate, quote P&L and after-cost P&L remain unmeasured. The hosted paper-history response matched the read-only MCP result. The installed report rehearsal observed entry blocks at 116–118 seconds after publication against the 60-second target.

A separate archived size check selected the newest finalized entry screened out by the immediate sell check. Cursor 771, NOHU pool `0x4f7944fe033ecbcc8b5051a112efa849f37ae455bfe9eaf4f42bf112169040e3`, quoted a 0.001 ETH buy at its original entry block, then rejected the reverse for insufficient liquidity. The check used one retained token read and six read-only RPC methods. This measures entry depth at one smaller size, without any forecast return. [Exact entry block](https://robinhoodchain.blockscout.com/block/149252677)

The installed half-hour check completed at 21:48 UTC and found one new publication with zero measured one-hour exits. It reads the first 25-row paper-history page once each half-hour and records changes since the previous successful check. It detects a one-hour result finalizing for an older publication and marks a gap if the page cannot cover the interval. Each check may read one additional publication by cursor if a due position fell off the page. At 48 daily checks, the existing Workerd first-page measurement of 53 rows projects 2,544 SQLite rows per day for the regular reads. The targeted checks read at most one returned publication each. The check uses zero provider requests and writes zero production rows.

The daily review is bounded to four 25-row paper-history pages per run. The optional launch-recency replay consumes at most three retained journal pages, one token read, one launch page and 12 chain methods once per UTC day. It checks both pools’ immediate sell capacity at the original entry block and verifies the archived one-hour anchor when present. The local report uses retained results from the existing hosted quote collector.

## Alpha unified discovery and launch valuations 2026-12-29

One public DEX Screener token batch matched all 25 sampled Pons launches by chain, pool, base and quote. The observed payload supplied market cap, FDV and 24-hour volume for 25, change for 21 and liquidity for 11. The exact-pool adapter retained about 9 KiB for the batch. In a separate sample, Jupiter supplied market cap for 27 of 30 recent tokens and 50 of 50 trending tokens. Coverage is specific to the capture. The hosted collector has previously encountered DEX Screener throttling. [DEX Screener API](https://docs.dexscreener.com/api/reference) · [Jupiter Tokens API](https://developers.jup.ag/docs/tokens)

The initial deployment reported HTTP 429 in the hosted launch coverage while using retained CoinMarketCap tracked-pool readings. A single direct test returned both a finalized Pons pool and the tracked Robinhood pool from the same exact-pair batch. The production upstream restriction remains unverified after the local throttle change. [DEX Screener pair API](https://docs.dexscreener.com/api/reference)

The revised snapshot task reserves one DEX Screener request every five minutes across three networks. Healthy scheduling bounds requests to 288 per day, compared with 3,888 in the original healthy schedule. A continuously throttled collector with no Retry-After attempts at most five requests over its first 24 hours. The test advances through a two-hour provider cooldown after a collector restart. It records zero upstream calls in the paused slots and checks exact-pool recovery, stale observations, and matching HTTP and MCP snapshots. The indexed launch query selects at most 25 rows every fifteen minutes, for at most 2,400 scheduled row reads per day during normal operation. Workerd previously measured 25 reads for this unchanged query over 725 retained production launches and two SQLite row writes per status row replacement, including the index. A healthy DEX cycle reserves and finalizes the schedule in two status row replacements per request. The CMC fallback keeps its existing per-pool limits. The throttle change passed 173 tests, type checking, the Cloudflare build, and desktop and mobile Chrome checks in both themes for the retry timestamp and network filtering.

The original local build passed type checking and 171 tests on Node 22. Chrome checks at 320, 390 and 1440 CSS pixels in light and dark modes verified mixed-network rows, launch market cap, keyboard sorting and focus, contract search, and exact signal evidence and paper history links.

Main’s mobile Filters, sentiment strip, loading skeletons and focus behavior were exercised with the unified table at 320, 390 and 1440 CSS pixels. The browser checks covered keyboard sorting, click-to-open rows, focus on return, exact paper history, recovery after a failed discovery feed and the Markets dock’s Chart and Watchlist anchors.

## Alpha discovery and paper history, 2026-12-29

The hosted HTTP and MCP probe at 18:36 UTC matched the four curated pools, launch evidence, published indicators, and the retained outcome for cursor 723. The TENDIES CoinMarketCap snapshot still omitted change and FDV because the source orders the pair with WETH first. Cursor 723's finalized one-hour paper exit reported insufficient liquidity and has a null return. The retained archive replays and matched launch-recency control remain in [exact-pool exit depth](#exact-pool-exit-depth-2026-12-29).

The local paper-history integration test verifies two publications for the same pool stay distinct, including rows without a sample. It checks positive and flat finalized outcomes, provisional and missed samples, insufficient liquidity, corrected publications, expired quote retention, pagination, and identical HTTP and MCP records. Outage responses remain explicit. The local Chrome fixture checks cover 320, 390 and 1440 CSS pixels in both themes, including keyboard focus, cross-network search, sort, Solana rate-limit copy, paper horizon selection, evidence expansion and paging. The browser only requests a paper page when Signals opens or the user refreshes or pages. Horizon selection operates on the current page.

The read path uses the existing publication cursor index, primary-key paper samples and a partial index keyed by original publication cursor for corrections. Cloudflare Workerd counters from an 800-event fixture with 30 publications and a 16,000-event fixture with 1,200 publications showed 53 rows read on the first maximum-size page in both cases, 54 on the next full page, 10 on a final four-row page and one on an empty page. Reads wrote zero rows and requested no provider data. The larger synthetic index build read 16,162 rows and wrote 81 entries with 81 corrections. These are local counters. For an authorized rollout, verify account headroom for the index build and reader traffic against the [architecture limits](ARCHITECTURE-LIMITS.md).

### Alpha hosted interface and context, 2026-12-29 UTC

Chrome verified the same borderless GeckoTerminal chart for TENDIES in Pools and Open Weight Model in Signals. The review included 320, 390, 1440 and 1920 CSS pixels across light and dark settings. It exercised exact pool matching, mobile sort, keyboard access to finalized swap marks and the uncovered chart fallback. Portfolio decoded six real previews from 49 verified holdings for a public example account. The Trade ticket stopped on an unsupported route and the explicitly labeled recovery restored focus to Sell. The hosted Sepolia quote returned without any signed or submitted trade.

The initial Terminal score mixed relative momentum with published Bitcoin sentiment. The published-indicator view supersedes it and preserves raw source values and native units. The Wallets view matched browser and MCP coverage, showing the latest complete window as delayed while the collector hit its limit. Local fixtures verified nonempty wallet rows and receipt expansion. [Published indicators](ALPHA.md#published-indicators)

### Exact-pool recovery, 2026-12-29 14:37 UTC

The production DEX Screener collector received HTTP 429 for all four pools. Release `88862ef` deployed Worker version `a91dff00-cbf3-4433-b55f-78cf81a481b7`. The bounded CoinMarketCap fallback populated all four exact pools after the next scheduled refresh. Three pools returned all five columns. TENDIES returned price, liquidity and 24-hour turnover. CoinMarketCap reports the change and FDV for WETH on that reversed pair. Thirty hosted API requests and three MCP reads returned one shared snapshot revision and consumed zero additional CoinMarketCap credits. Headless Chrome verified the table at 320, 390 and 1440 CSS pixels in light and dark schemes, including provider attribution, keyboard sort and TENDIES navigation. [Provider limits and field definitions](SOURCES.md#coinmarketcap-api-selection-and-budget)

### Forward paper capture, 2026-12-29 UTC

The official Robinhood public RPC successfully simulated a 0.01 ETH EPOD entry pinned by canonical block hash at block 149,132,246. This was a recent-state control from an earlier signal. The collector test verified due times, missed windows, restart, finality and matching browser and MCP records. Chrome tested labeled paper fixtures at 320, 390 and 1440 CSS pixels. The production probe at 14:55 UTC found zero new signal publications after cursor 709. The 15:02 UTC scan then published cursors 718–720. All three used the ticker `gln` with distinct contract addresses, pools and deployers. Browser and MCP agreed on the three queued paper samples. The first available entry window elapsed without a captured quote, so those outcomes have no matched entry and exit. The collector now retries on the documented alternate RPC when the primary transport fails and records the reason when an attempt cannot complete. The ticker adds a contract suffix when distinct visible tokens share a symbol.

### Exact-pool exit depth, 2026-12-29

At 15:31 UTC the hosted journal reached cursor 734. After cursor 722 it recorded seven publications. Cursor 723 used the fourth rolling-day paper slot. The other six had no sample for their publication cursor. Across the four scheduled samples, cursors 718–720 missed the entry window and cursor 723 quoted an entry. Zero of four scheduled samples had a matched exit or measurable net return at the checkpoint. The entry and five-minute archive anchors for 718–720 subsequently matched finalized canonical hashes at blocks 149140973 and 149143854. The archive reads do not replace the missed live entries.

Cursor 723 published at 15:11:08.022 UTC, 18m 36s after its evidence window. It used chain 4663, token `0x421825e4776fea89f841d4793f0ce9f5247b5fbf`, pool `0x534f73fcbd59e5613ea4c9525d9a0d2e3455d17eb8a46f8ca6db28037773fc4b` and native ETH. Pinax captured the entry block at publication plus 116s, inside the 100-second window following the +60s target. The buy returned 2006017834227130029100581 raw token units for 0.01 ETH. Pinax and dRPC replayed that result at the retained hash. Both providers' matched 5m and 15m sells returned `NotEnoughLiquidity` for the same pool. The official RPC matched the 15m revert and returned historical-state errors for the two earlier quote calls. Canonical block reads matched at all three anchors. The entry and 5m blocks had finalized at 15:32 UTC, while the 15m block was still provisional. [Launch receipt](https://robinhoodchain.blockscout.com/tx/0x68109bd6d5cff2690edf3d48dd67e5ea9aaad653b359a68497e0223242ce2876) · [Entry block](https://robinhoodchain.blockscout.com/block/149146724) · [5m block](https://robinhoodchain.blockscout.com/block/149149601) · [15m block](https://robinhoodchain.blockscout.com/block/149155404)

The exact pool and the distinct same-symbol `gln` peer `0xc40180dfd4780e9651cc6358884e6daf27645fa9dbeadacdddd98c1b7a89410f` both reported 69824784536821051728627 raw active liquidity through Uniswap StateView at the entry block. Seven contiguous public RPC log windows per pool found zero exact swaps through the 5m anchor. Active liquidity does not price a full-size reverse leg. The quote includes hook fees and pool price impact. Router gas including parent-chain data, additional execution slippage and matched control returns remain unmeasured for this lot. [Uniswap deployments](https://developers.uniswap.org/docs/protocols/v4/deployments#robinhood-chain-4663) · [Arbitrum transaction gas](https://docs.arbitrum.io/arbitrum-essentials/how-to-estimate-gas)

Replay `get_alpha_events` with `includeSignals: true` and `after: 722` after reconnecting. Compare the unchanged publication records with `/api/alpha/events` and compare `get_alpha_token` with `/api/alpha/token` for the exact ID. Query each retained block hash using the pool key from the launch receipt, the [Uniswap v4 Quoter](https://developers.uniswap.org/docs/sdks/v4/guides/swapping/quoting), empty hook data and the original direction and size. Recheck the hash by block number against the finalized head. The new collector records only the pool-matched liquidity classification and provenance, and leaves earlier records as received. The regression exercises retry on historical-state failure, an exact-size sell, canonical confirmation and browser/MCP parity. [Source and reuse comparison](SOURCES.md#robinhood-exact-pool-quote-evidence)

### Launch-recency paper comparison, 2026-12-29

Run `node scripts/probe-alpha-paper-pair.mjs 723`. The read-only probe loads the publication and checks for corrections through the captured journal head. It selects 8MORE, the latest distinct verified native-ETH Pons v3 launch received before the signal in the preceding hour. It verifies the two stored block hashes against the finalized chain and uses the same entry and one-hour exit blocks for each pool. The command limits journal reads to three pages and the launch catalog to one page. The original replay used at most ten JSON-RPC methods. The current replay adds up to two immediate sell checks. It writes no collector state and adds no scheduled work.

The probe ran at 19:10 UTC. Both 0.01 ETH buys quoted at block 149146724. The exact-size sells for both pools returned insufficient liquidity at finalized block 149180780. The output records a null profit flag and null return for both pools, and a null paired difference. Later historical quotes are independent of forward capture and exclude transaction gas and extra slippage. [Entry block](https://robinhoodchain.blockscout.com/block/149146724) · [1h block](https://robinhoodchain.blockscout.com/block/149180780) · [Control launch](https://robinhoodchain.blockscout.com/tx/0xb775843cf5e7587ca6a995e7c20ab19f0c1dc7f3a320681379409191128931e2)

### Paper entry screen and sequential quote control, 2026-12-29 UTC

Release `ca9ac7f` requires a full-size same-block reverse quote before tracking a paper position. Its browser and MCP agree on retained outcomes. The applied screen reads both legs independently from the observed block. An additional dRPC control called Uniswap v4 `quoteExactInput` at finalized block 149,146,724, routing native ETH through each exact pool to its token and back to native ETH. This version applies the simulated buy before the simulated sell. Both cursor 723 and the distinct cursor 720 pool returned 0.009604 ETH from 0.01 ETH, a 3.96% loss before transaction gas. This is consistent with a 2% cost per leg. Both independent reverse quotes had insufficient liquidity at the same anchor. Keep the two quote bases distinct. Evaluate delayed exits and gas-adjusted returns separately. [Quoter implementation](https://github.com/Uniswap/v4-periphery/blob/main/src/lens/V4Quoter.sol) · [Entry block](https://robinhoodchain.blockscout.com/block/149146724)

The launch-recency comparison selected 8MORE, the newest other verified native-ETH Pons pool in the preceding hour that Terminal had received by cursor 723’s publication. At the same three archived blocks, the 0.01 ETH buy quoted while the same-block, 5m, and 15m independent sells all reported insufficient liquidity. This pair provides no measurable return comparison. A separate recent-state check at block 149,176,459 passed the entry screen on higher-flow OWM and TAST. Their immediate independent return quotes were 0.009566 and 0.009372 ETH per 0.01 ETH, respectively, before transaction gas. Those two deliberately selected controls check that the screen can admit entries. [Recent block](https://robinhoodchain.blockscout.com/block/149176459)

The 1h target matured at 16:12:08 UTC. The collector quoted the full position at block 149180780, timestamped 16:13:04 UTC. The official Robinhood, Pinax and dRPC endpoints reproduced the exact pool’s insufficient-liquidity result. The official RPC also rejected the full 8MORE position at the same hash. The block was still provisional at verification, and HTTP and MCP returned identical retained evidence. Neither pool provided a measurable 1h return. [1h block](https://robinhoodchain.blockscout.com/block/149180780)

The scheduled 16:00 UTC review independently replayed TAST, cursor 736. It used 0.01 ETH at block 149160026, the first block at or after publication plus 60 seconds, and 1946602850877862539003763 raw token units at each exit. Applying a 1% reduction to the quoted exit proceeds and estimating both router transactions with Arbitrum’s `gasEstimateComponents` gave returns of −7.30% at 5m and −7.31% at 15m. The estimates include the parent-chain component and assume an already-approved route. These are archived quote simulations. [Entry block](https://robinhoodchain.blockscout.com/block/149160026) · [5m block](https://robinhoodchain.blockscout.com/block/149162910) · [15m block](https://robinhoodchain.blockscout.com/block/149168610) · [Gas estimation](https://docs.arbitrum.io/arbitrum-essentials/how-to-estimate-gas)

### Hosted signal ticker, 2026-12-29 14:43 UTC

Release `d2fd06a` deployed Worker version `d6a3a084-d126-463b-b3be-9c5746ec231f`. The current scan had no qualifying signals. The ticker showed the three earlier immutable publications 707, 706 and 705 and retained them across Pools, Discover and Signals. Chrome verified keyboard navigation and narrow layout at 320, 390 and 1440 CSS pixels in both themes. The correction fixture confirmed the shared browser and MCP view removes revoked publications.

### Exact-pool quote pilot, 2026-12-29 UTC

Read-only Uniswap v4 calls at the same hash-pinned provisional block at 14:35:13 UTC quoted entry and return legs independently at 0.01 ETH and 0.05 ETH. The eight inputs covered immutable signal publications 704–707. Every buy quoted. Five sells quoted and three were unavailable. The quote-to-quote round trips that returned both legs lost 2.35% to 9.58% before transaction gas. The finalized RPC head at the preceding 14:33 check was still at 14:13:41 UTC, before all four publications. Use explicit finality in any time-sensitive research. These same-state quotes estimate the cost of entering and exiting a pool at the stated size. A time-separated replay and all-in costs are needed to estimate the performance of following the signals. [Uniswap Quoter](https://developers.uniswap.org/docs/sdks/v4/guides/swapping/quoting) · [Pons quote-side fees](https://docs.ponsfamily.com/v3/trading)

| Signal | Publication cursor | 0.01 ETH round trip | 0.05 ETH round trip |
| --- | ---: | ---: | ---: |
| VME | 704 | −8.19% | −9.58% |
| ARMET | 705 | −6.27% | Unavailable |
| SPRYLO | 706 | Unavailable | Unavailable |
| EPOD | 707 | −2.35% | −3.80% |

The official Robinhood public RPC supplied the timestamped entry blocks 60 seconds after each publication. All eight replayed buys returned unavailable, so there is no matched entry-to-exit return for this cohort. A separate EPOD archive-state check received a historical-state error on the official RPC. The four signals were published 16m 9s to 17m 25s after their evidence windows closed. A forward capture at publication plus 60 seconds can collect quotes before recent state is pruned. Confirm the recorded block hash after finality.

Run the [point-in-time quote probe](../scripts/probe-alpha-pool-quotes.mjs) with the origin and cursor `703` to keep this four-signal cohort while later periods mature. It applies a 60-second decision delay and checks 5m, 15m, 1h, 6h and 24h when chain coverage reaches them. Quoter gas units come from the simulation. Include a router execution estimate with Robinhood's parent-chain data fee and match a baseline before treating returns as cost-adjusted.

### FARTCOIN venue comparison, 2026-12-29 14:37 UTC

At 14:58 UTC the hosted browser and MCP agreed on the separately attributed Raydium pool. It showed $3.963M liquidity and $450.6K 24-hour turnover from CoinMarketCap. The tracked PumpSwap pool showed $4.505K and $242.8. Chrome verified both venue links and the PumpSwap Trade ticket link at 320, 390 and 1440 CSS pixels in light and dark modes.


One DEX Screener response matched both the FARTCOIN mint and the wrapped SOL mint across three exact pools. Raydium AMM v4 reported $3.947M in liquidity and $319.8K in 24-hour turnover. Orca reported $497.9K and $137.1K. The configured PumpSwap pool reported $4.47K and $248.59. Raydium's exact-pool compute route quoted 876.282817 FARTCOIN for 1 SOL and 0.994946388 SOL for the independent reverse quote. Terminal's exact PumpSwap route quoted 852.763063 FARTCOIN and 0.944090292 SOL for the reverse quote. These observations compare quoted depth and fees at one size, before transaction costs. Both were read-only. The Raydium pool is a candidate for the next Alpha venue-comparison pass. [Raydium pool](https://dexscreener.com/solana/Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw) · [Raydium compute endpoint](https://docs.raydium.io/api-reference/route-api-v2/overview)

### Open Weight Model follow-through, 2026-12-29 UTC

The signal was visible in the 13:12 UTC interface review. The 8.846 nETH finalized mark on the card came from the earlier evidence window. The exact same pool printed a buy at 20.984 nETH at 13:13:10 UTC and a sell at 36.425 nETH at 13:15:09 UTC. Both transactions matched canonical finalized receipts through block 149,084,780. The second observed unit price was about 74% above the first, across two different trade sizes. This is price follow-through for one signal. Entry at the earlier finalized mark, a matched-size exit, fees and realized return remain unmeasured. [Observed buy](https://robinhoodchain.blockscout.com/tx/0x40336f650cabcaa5b282f4657425ada80de7268e5e72676feab541c1b51eeced) · [Observed sell](https://robinhoodchain.blockscout.com/tx/0x8237a0447d580fe9b44fb1b26fb751e3986760fbe7bbdde3ec766a5fb8e0b1ce)

### Robinhood scan recovery, 2026-12-29 UTC

Two providers returned the same 547 swap logs for the complete retained block window from 149,069,464 to 149,081,222. The 100-log limit had prevented that scan from finishing even with a canonical overlap of 80 logs. A read-only replay of the new recovery verified all 547 receipts in nine passes without duplicate committed receipts. The busiest pass used 112 RPC methods and 18 HTTP requests. Pending scans keep their verified boundary, and only a completed window within the freshness limit can supply new ranks. [Pinax RPC limits](https://pinax.network/pricing/rpc)

### Robinhood wallet attribution, 2026-12-29 UTC

The retained receipt audit checked 24 trades across five exact pools between blocks 149,067,629 and 149,081,186 (12:39:10–13:07:57 UTC). The public RPC independently matched all 24 transaction hashes, canonical block hashes, pool IDs and swap log indices. The production attribution rule reconciled the exact traded-token movement for 22 swaps across 20 addresses and left two swaps unattributed. This is a bounded receipt spot check. The reported ETH measures pool flow, and wallet performance remains unscored. [Representative public receipt](https://robinhoodchain.blockscout.com/tx/0xeeee9fd1ff410494cff036a5ae8178d9673a59df40c8ed3b53bd164f1f71cbb1)

Compare the global and exact-pool wallet reads through the browser API and MCP. Check that attributed, unattributed and excluded swaps sum to the observed total. Retain the complete window and its source during a later partial scan. Confirm that a transaction sender, a router and the reconciled ERC-20 transfer endpoint remain distinct fields. [Wallet attribution rules](ALPHA.md#wallet-attribution-and-evaluation)

### Robinhood scanner capacity, 2026-12-29 UTC

The primary Robinhood RPC and Pinax independently returned the same 547 unique swap logs for the eight covered pools in blocks 149,069,464–149,081,222 (12:43:02–13:08:02 UTC). Relative to the prior complete checkpoint at 149,075,075, the range contained 80 overlapping logs and 467 new ones. A single pool accounted for 419 new logs. A read-only replay of the new receipt IDs found no block with more than 22 swaps. The recovery adapter then verified all 547 receipts exactly once through the target in nine passes. The busiest pass used 112 JSON-RPC methods, and the largest receipt batch used 78 reads. This historical replay verifies receipt coverage. Live ranking still depends on the finalized window's age. The scanner resumes from a hash-checked whole block and budgets both receipt requests and the block verification needed for each pass. The scheduler regression covers restarts, provider rate limits, duplicate collection requests, a changed frozen target and stale completed data.

### Robinhood signal follow-through, 2026-12-28–29 UTC

The retained local collector had 130 finalized-window reads from 2026-12-28 18:10:55 through 2026-12-29 04:26:38 UTC. Of these, 113 were complete and the total sample covered 96 distinct finalized heads. The first pass replayed the numeric signal rules without the identity gate. Thirteen distinct pools qualified, all as early buy flow. The time from window end to replay eligibility ranged from 14.9 to 53.3 minutes, with a median of 18.6 minutes. Two signals were already more than 25 minutes past the window end.

The public Robinhood Chain RPC returned zero exact-pool swaps in the 15 minutes after any of the 13 numeric decisions. It returned zero in the first hour for the 11 pools with a full finalized hour available. The other two one-hour windows extended beyond the finalized head. The separate named replay found three eligible pools with timestamped metadata tied to the original launch. Each had zero swaps in the full hour after its named decision. Three earlier trades verified against successful receipts and canonical block hashes served as controls. [Robinhood Chain public RPC](https://docs.robinhood.com/chain/connecting/#public-endpoints) · [Uniswap v4 deployment](https://developers.uniswap.org/docs/protocols/v4/deployments#robinhood-chain-4663)

| Named pool | First named eligibility (UTC) | Delay from window end | Buys / sells | Gross / net buy (ETH) | Excluded swaps | Next-hour swaps |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [THEGROKOD](https://robinhoodchain.blockscout.com/tx/0x8386595d242e70a72f32807f0c4b992f9d7c0887681f5bf63c04a53f9bce491d) | Dec 28 23:18:15.059 | 38.60 min | 6 / 5 | 0.254797 / 0.001466 | 2 | 0 |
| [PURPS](https://robinhoodchain.blockscout.com/tx/0x0696db0b6685b63f3a6b0da138bdfae1611cc7ad15498795505e4ddca0a46761) | Dec 29 00:25:15.031 | 25.50 min | 36 / 7 | 1.995637 / 1.108134 | 3 | 0 |
| [GLEEP](https://robinhoodchain.blockscout.com/tx/0xa20d8ab3c3c87ca88bd8e867f014b683a4bb02a97666af5e1e8a5496844b5982) | Dec 29 02:27:58.356 | 17.89 min | 23 / 21 | 2.497011 / 0.002751 | 2 | 0 |

The sample supplied zero post-decision trade observations for a receipt-based entry. The 1-hour and 6-hour returns and win rate are unmeasured. The public RPC did not return historical StateView marks in this check. A quiet pool can still have executable AMM liquidity. A valid price or return calculation would require contemporaneous state and quotes at a stated size, including the fee schedule for each launch, price impact and gas. For illustration, a 1% hook fee on each ordinary trade leg requires about a 2.03% rise to cover those fees alone. Creator tax, launch-period tax, price impact and gas can increase the cost. [Pons fee schedule](https://docs.ponsfamily.com/v3/fees) · [Pons quote math](https://docs.ponsfamily.com/v3/trading)

**Replay procedure**

1. Open the retained local AlphaCollector SQLite database read-only. Order `alpha_activity_windows` by `observed_at` and stop at `2026-12-29T04:26:38.308Z`. Replay [`alphaCandidates`](../src/onchain/alpha-candidates.js) at each window's `observedAt`, with only windows retained up to that time and within `alphaCandidateHistoryMs`. Use a placeholder identity for the numeric pass. For the named pass, require a matching token, pool and launch evidence ID in `alpha_launches` and `alpha_token_metadata`, with collection times no later than the decision. Take the first decision per exact pool for each pass. The store retains the latest metadata per token and has no immutable publication records for this sample. A later metadata refresh can hide an earlier named decision.
2. On chain ID 4663, map each decision and the end of its follow-through period to finalized block timestamps using `eth_getBlockByNumber`. Query swaps strictly after the decision and before the cutoff via `eth_getLogs` on PoolManager `0x8366a39cc670b4001a1121b8f6a443a643e40951`, filtering on [`v4Swap`](../src/onchain/robinhood-activity.js) and the exact pool ID. The 15-minute audit used finalized head 148832442. The one-hour audit used head 148835863. Recheck any event against the canonical block hash and a successful transaction receipt. Exclude horizons extending beyond the finalized head. The 15-minute numeric pass took 24 public HTTP requests and the one-hour numeric pass took 42, including batch retries.
3. The swaps that qualified the signal are inputs. Keep them out of the outcome calculation. Apply the collector's existing exclusions for launch activity, launch submitters and receipts that do not establish a single qualifying swap. Pool-side ETH flow does not identify the wallet's economic beneficiary. Report excluded counts, missing prices and mismatched coverage independently. Before ranking wallets or raising signal counts on the strength of a replay, capture immutable first-seen decisions, executable depth and a matched baseline. [Alpha signal experiments](ALPHA.md#trending-benchmark)

## Trader Intelligence release checks

- `node --test test/trader-intelligence.test.js` exercises source-separated ranking, browser/MCP parity on all five tools, tool discovery, staggered budgets, duplicate fills, replay after reconnect, quota backoff, stale reads through collector failure, and expiry. Local Chrome checks exercised keyboard focus, sort, profile and return at 390 and 1440 pixels in both color schemes using retained live-probe records.
- The native Hyperliquid adapter normalized two public wallets, current positions, account and asset-scope PnL and 40 sampled fills. DexTrading returned and normalized live Robinhood, Ethereum and Solana data. CabalSpy’s demo returned live delayed observations, and transaction `0x33719d94e79cdaecc9c0ed50727a99b047801cce0c7a5a7e417f0d8302ad00d1` matched the expected wallet and direction at ERC-20 transfer log 12 in finalized Robinhood Chain block 149475361. Solana Tracker required an API key.
- The [architecture budget](ARCHITECTURE-LIMITS.md#trader-intelligence-pilot-budget) records local Workerd meters and Cloudflare account spend-policy checks. The initial production pilot is limited to the public Hyperliquid native lane.

The first hosted scheduled attempt at 03:25 UTC reported unavailable. The compiled Worker reproduced a Workerd exception for `redirect: "error"` before contacting Hyperliquid. Commit `f510406` switched to manual redirect handling and passed the live-provider collection in local Workerd. Cloudflare deployed version `aae58cbd-e330-4aaa-9fe3-4edee7175742`. At 03:32:04 UTC the scheduled job published D1 revision `hyperliquid:1798601524655`, covering two wallets and 40 fills. The production lookup read one row. All five hosted tools matched their browser responses. A fresh MCP connection resumed after cursor 988, returned a distinct fill at cursor 989, and matched the browser replay endpoint. Hosted Chrome passed sort, keyboard focus, selection and Back at 390 and 1440 pixels in light and dark modes.

## Digital asset profiles

Run `node --test test/asset-profiles.test.js` for exact identity, HTTP/MCP parity, documentary bounds, partial and conflicting evidence, deduplication, restart, source failure, correction and cursor expiry. The SQLite fixture held 13,230 revisions, equivalent to 90 days at the proposed maximum change cadence. A current read returned one logical head/revision row before its bounded health lookup. A full event page returned 52 rows including the head and earliest cursor. A tail read returned two rows. Catch-up deleted 24 logical revisions. The planner used the composite asset/cursor index for replay. These are local SQLite measurements and do not include Cloudflare index accounting or account-wide billed reads.

On 30 December 2026 UTC, Jupiter recently indexed mint `LRVfZQpGG3XAHDgn2g3sSudPnxg2DgZ1NtjXCqppump`. The independent Solana check returned Token-2022 mint data at finalized slot 487642165, both mint and freeze authority unset, and Pump launch curve `Ds1apavWYGd1StMpTACW92D7yvhZnYaWAwSD9nTD4uvi`. The RPC's largest-account method did not cover that mint. This case verified identity, raw supply, control coverage and the launch market independently of Jupiter's first-pool hint. Three daily keyless DefiLlama series and three approved public Markdown manifests also resolved. No credentials were required for these probes.

A rebased local scheduled exercise fed the worker its existing retained discovery and curated snapshots, then fetched the keyless Solana and DefiLlama sources. It accepted all three HYPE daily metrics and published an independently verified dossier for `5UBovAsGkeV6Ny87KVykxMnEiJ8gKmx2EuWrKV6Gpump`. Desktop and 390 px Chrome checks passed in light and dark, with reduced motion enabled, with keyboard open and Escape focus return, HYPE evidence, TENDIES inline coverage and the PEPE search result.


The on-demand workflow test checks that the cron and public profile reads make zero research-provider calls. It verifies that missing or incorrect credentials and a cross-origin POST cannot queue research, an authenticated MCP duplicate returns the browser job, one-shot alarms survive a fresh Durable Object instance, and the draft is visible only through a verified request. Draft completion leaves the public revision unchanged.
