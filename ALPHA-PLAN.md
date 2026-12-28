# Alpha — Robinhood Chain discovery

**Implementation plan · December 28, 2026**

## 1. Objective and scope

Answer a specific question: **Which Robinhood Chain tokens are being accumulated by wallets whose previous entries have preceded meaningful market moves?**

The feature should bring attention to verifiable accumulation before a token dominates conventional volume and price leaderboards. It is an onchain research surface. A candidate is an observation that deserves investigation, with a reproducible explanation of why it appeared. No prediction of guaranteed returns.

Use **Alpha** as the primary navigation label. The previous Discover requirements are incorporated into Alpha. The existing market terminal remains the default view.

In scope:

- Discover newly launched tokens and record their lifecycle, pools and creator attribution.
- Index observed purchases, sales, transfers and liquidity changes across supported venues.
- Identify historically informative wallet activity and track new accumulation by apparently independent wallets.
- Rank and explain tokens, show new launches and trending activity, and let users inspect the underlying wallets and transactions.
- Preserve historical evidence, including tokens that subsequently become inactive, and evaluate whether signals actually preceded moves.
- Expose identical research data through the UI, read-only MCP tools and event subscriptions.

Out of scope:

- X, social attention, automated entry or exit decisions, trade recommendations, execution, wallet connection, signing, custody and portfolio management.
- Full cross-chain identity resolution, machine learning, predictive price targets, paid data dependencies and real-time pending-transaction feeds.
- Changes to the existing equity, macro, news and watchlist features unrelated to integrating Alpha.

Observed buys and sells are essential inputs for net accumulation. Rules for personal trading and when to exit are separate future work. This plan does not implement them.

## 2. Reuse the existing terminal

The repository review for this plan used main at commit `7ac3163`. Inspect the actual working checkout before implementing, because the application is evolving. Keep changes local until instructed otherwise. Use `cf` and the existing configuration and deployment pipeline.

| Existing component | Integration |
| --- | --- |
| `src/market/tendies.js` | Chain 4663 RPC, verified WETH/TENDIES v3 pool, price math, source and timestamp conventions. Extract generalized helpers without breaking the existing quote. |
| `src/market/tendies-history.js` | Historical block and swap lookup. Reuse validated decoding and time resolution. Its sampled series cannot establish exhaustive swap or wallet history. |
| `src/market/instruments.js`, `history.js` | Preserve existing instrument IDs and chart/history contracts. Support dynamically discovered assets via contract identity. |
| `src/events/market-collector.js`, `cloudflare.config.ts` | Existing SQLite-backed Durable Objects and a one-minute scheduled Worker. Add one independent discovery collector using the same operational conventions. |
| `src/mcp/{contracts,queries,server,events}.js` | Extend shared queries, validation, tool discovery and the modern resource subscription mechanism. Existing subscriptions wake from periodic snapshot comparisons. Add a durable cursor for Alpha. |
| `src/mcp/README.md` | Document tool arguments, resource URIs, provenance, reconnect and replay guarantees. |
| `src/overview/main.tsx`, `style.css`, `HistoryPlot.tsx`, `Watchlist.tsx` | Integrate a new view using the current typography, light/dark palette, chart component, selection and local watchlist behavior. Avoid a separate design system. |

The existing `get_token_activity` supports TENDIES and pool-level observations. The existing `get_token_launches` explicitly reports unavailable coverage. The newly required launch catalog, exhaustive event collection, wallet attribution, ranking and replay state are still to be implemented.

Update the project's plan and agent instructions to recognize this wallet-analysis milestone. Preserve unrelated instructions and changes. Use the current project's package manager and scripts. Do not rewrite history, publish commits or provision additional services as part of planning.

## 3. Protocol coverage and inexpensive discovery

Robinhood Chain mainnet is EVM-compatible, chain ID **4663**. Use the existing public RPC first, existing verified fallbacks where supported, and Blockscout for contract/transaction reconciliation. Consider Alchemy or another permitted indexed source only after measuring a real coverage or rate-limit gap. Supplementary pair metadata from DEX Screener can assist verification, but token ranking evidence comes from attributable canonical onchain events.

There is an important protocol-version distinction. The current Pons v3 stack launches directly into a Uniswap v4 pool. Older v2 launches use bonding curves before moving to a v4 pool, while older v1 tokens already live in v3 pools. Index all supported generations rather than treating graduation as a universal event.

| Version or venue | Discover and collect |
| --- | --- |
| Pons v3 instant launches | Launch factory's `TokenLaunchedInstant`, token-to-hook and pool registration, v4 pool trades and liquidity changes. Resolve the token's actual hook and pool ID. |
| Legacy Pons v2 | Factory launch records, curve purchase/sale events, actual graduation and pool mapping, then v4 trades. Maintain token continuity across venues. |
| Pons v1 | Factory launch records, v3 pool mapping and swaps/liquidity changes. Its graduation-status label is a live reserve threshold, not a migration event. |
| Independent Uniswap v3/v4 pools | Verified factory creation / pool initialization events for supported quote assets. Track pools of discovered tokens and de-duplicate against Pons. |
| ERC-20 token contracts | Transfer/mint/burn events on covered tokens for balance reconstruction and role inference. Do not collect unrelated network-wide transfers. |

Starting registry entries from Pons documentation:

| Contract | Mainnet address |
| --- | --- |
| Pons v3 launch factory proxy | `0x134216dE473810945cD63d6c874e7a5c42E64ced` |
| Pons v2 latest bonding-curve factory | `0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e` |

Treat these as documented starting points. Before enabling collection verify chain ID, deployed code, factory start block, historical implementation boundaries and ABI/event topics against official documentation and explorer receipts. Register additional archived factories from the legacy documentation. Resolve the v4 PoolManager and historical per-token hook from the correct factory. Do not hardcode current proxy implementation behavior onto historical blocks. Filter logs by known emitting contracts; for shared PoolManager events also filter by registered pool IDs.

Primary references:

- [Robinhood Chain connection and RPC](https://docs.robinhood.com/chain/connecting/)
- [Mainnet Blockscout](https://robinhoodchain.blockscout.com/)
- [Pons current contracts](https://docs.ponsfamily.com/v3/contracts) · [current events](https://docs.ponsfamily.com/v3/events)
- [Pons v2 legacy contracts](https://docs.ponsfamily.com/developers/contracts) · [legacy events](https://docs.ponsfamily.com/developers/events) · [v1 pools](https://docs.ponsfamily.com/developers/v1-tokens)

### Coverage and cost strategy

1. Prioritize current v3 launches and existing tracked tokens, including TENDIES. Begin live collection from a recorded chain checkpoint.
2. Backfill launch metadata and activity for the preceding seven days, then extend toward 30 days as permitted by measured RPC and storage budgets. Include older tokens already tracked, documenting their available history. Expand legacy coverage in bounded batches. Older launch generations have large catalogs, so their entire lifetime must not be assumed indexed.
3. Discover tokens with identified supported venues. Initially normalize ETH/WETH-quoted trades and other quote assets only when their historical units and reference prices are verified. Record unsupported quote assets and attribution gaps rather than fabricating USD values.
4. Query logs before receipts. Retrieve a receipt once per distinct transaction that needs attribution. Cache verified block headers, metadata and contract roles. Sample depth only for active or candidate tokens. No receipt polling per wallet and no network-wide trace dependency.
5. Maintain independent coverage cursors per registry entry/event stream and expose the intersection available for a given metric. Skip neither gaps nor inactive tokens silently.

Target the existing project's low monthly operating budget. Start with public RPC, bounded scan ranges, batched calls, adaptive paging and limited concurrency. Measure calls, blocks and logs processed, latency, response size, SQLite rows/bytes and cost per day. Record a measured monthly projection and agree any new spend before enabling a paid service. The expected spend is a target, not a verified quote.

## 4. Shared data model and collection

Use a canonical token key of `4663:<lowercase contract address>`. Symbols and names are display metadata and can collide. Preserve `TENDIES` as a compatible catalog alias. For pools use their contract address (v3) or manager address plus pool ID (v4). Preserve source-native units as integer strings and token decimals. Avoid JavaScript floating point for raw balances.

Build on the existing instrument, quote and chain event conventions. Add only the storage structures needed for normalized evidence and derived read models:

| Structure | Essential fields and indexes |
| --- | --- |
| Contract registry / coverage | chain, venue, protocol/version, emitter, deployment block, ABI hash, scan checkpoint, verified-through block/time, gaps, source URL |
| Blocks and raw logs | chain ID, block number/hash/parent, transaction hash/index, log index, timestamp, emitter, topics/data, finality, observed/ingested time, decoder version |
| Token and market registry | token key, contract, symbol/name, creator/fee recipient and launch transaction, first observed/verified launch time, quote asset, curve/pool lifecycle, decimals, supply evidence |
| Normalized actions | token, pool/curve, actor/counterparty, action kind, signed token and quote deltas, fees where known, traceable raw log IDs, attribution quality |
| Wallet evidence / positions | wallet, token, observed net trade flows, separate transfers, known balance or coverage limitation, role evidence, first/last activity |
| Time-bucket metrics | token, window end, interval, net flows, buyers, volume, reference price and depth observations, input watermark |
| Wallet evaluation | wallet/cluster, method version, sample counts, completed historical observations, outcome statistics, maturity/coverage, evaluated-at time |
| Candidate + signal journal | token, state, features, qualifying wallet evidence, exclusions, evidence version, snapshot revision and ordered event cursor |

Store token metadata, role classifications and raw event evidence independently. New decoder versions must be able to replay existing logs. Keep immutable historical scoring snapshots for the research dataset. Derive aggregates from normalized events rather than separate full-chain scans per time window.

### Collection transaction

1. Each scheduled tick processes a bounded contiguous range of a verified chain head, starting from a durable cursor. Shrink log ranges on errors or possible truncation. An empty successful result advances a cursor. A missing or failed result does not.
2. Process logs deterministically by `blockNumber, transactionIndex, logIndex`. Keep raw identity `chainId:blockHash:txHash:logIndex`; retain canonical/orphaned status. Use a stable logical action ID built from the transaction and underlying log IDs for reconnects and derived evidence.
3. Fetch necessary receipts and reconcile multi-hop routing, transfers, actual token/quote deltas, hook fees and pool interactions. Newly registered pools must be scanned from their launch block inclusively.
4. In a durable commit, store canonical logs, normalized actions and the affected read-model updates before advancing checkpoints or publishing notifications. For larger jobs, use explicit resumable stages; external RPC calls occur outside storage transactions.
5. Maintain a verified-head and provisional/finalized watermark. Verify canonical block hashes, rescan a bounded overlap, detect reorgs and invalidate/rebuild affected state and signals. Test actual RPC support for consistency tags before assuming finality.
6. Backfill with the same normalization and separate progress cursor. Do not let historical work delay live progress. Historical replay must not flood the live signal feed with old alerts.

Proposed implementation location: a new `src/onchain/` domain module plus one SQLite-backed `AlphaCollector` Durable Object under `src/events/`. Reuse the current cron and isolate failure from existing collectors. Start with one coordinated writer per chain. Shard or add object storage only after measuring storage, write throughput and query latency. Keep raw evidence long enough to reproduce all published scores. Start with 30 days of detailed collected activity where feasible and preserve normalized history and scoring examples for at least 90 days; set longer archival policy based on measured cost and platform limits.

## 5. Identifying wallets that matter

The critical distinction is between a wallet that happens to hold a token and a wallet whose historical entries have had informative outcomes.

### A. Attribute actual wallet activity

Classify at the transaction and economic-beneficiary level. The pool's `sender`, recipient, transaction initiator and real asset beneficiary can differ.

- For v3/v4 swaps and older curves, reconcile receipt transfers with signed asset deltas. Count a purchase when the attributable beneficiary receives the target token while paying a corresponding quote asset. Count a sale for the inverse. Identify aggregate routing legs and avoid counting those as multiple purchases.
- Keep a distinct classification for plain transfers, airdrops, mint/burn, fee distributions, liquidity adds/removals, protocol buybacks, flash activity and unclassified actions. Do not credit these with organic purchase volume.
- Known infrastructure, pool contracts, curve contracts, factory/locker/fee escrow, routers, hooks and relayers are excluded from wallet rankings. Resolve actual creator and fee recipient independently of launch submitter. Smart accounts may be real users; retain them when attribution is verified.
- Preserve attribution evidence and a quality state (`verified`, `partial`, `unknown`). Exclude ambiguous routing from the qualified wallet count while reporting excluded volume and why. Track known wallets by address without claiming knowledge of real-world identity.

### B. Learn a wallet cohort from historical outcomes

Produce a reproducible research profile from only history available at evaluation time. An entry observation is the first eligible, attributable economic acquisition of a token after the known start of its covered activity. If earlier activity is unknown, label it first observed entry rather than first-ever. Count one entry per wallet/token in the rolling evaluation window. This avoids inflating a wallet's sample size with dozens of buys in the same token.

For each entry, retain price or reference price basis, market age, depth, quote size, source coverage and the subsequent price marks at 1h, 6h and 24h. Calculate forward markout in a consistent quote currency. With sufficient quote/depth coverage, separately estimate standardized execution feasibility. Use the previously discussed research probe of $100 at +60 seconds, including costs, price impact and known taxes, only where historical evidence can support it. If a sample is unexecutable or costs cannot be determined, report that explicitly. Observed forward price change does not establish wallet P&L or replicable return.

This analysis uses fixed observation horizons. It requires no trading system. Defer personal entry/exit logic, position sizing and full cost-basis/P&L tracking. Do not invent returns for tokens that disappear or become illiquid. Preserve unavailable and illiquid outcomes as distinct categories; count them as non-successes in a conservative reliability metric and report the separate rates.

Initial configurable research policy:

| Parameter | Starting definition |
| --- | --- |
| Wallet lookback | 30 days of retained history, with explicit actual coverage |
| Primary outcome | 6-hour post-entry markout exceeding +25% in the same quote unit |
| Secondary outcomes | 1h and 24h markout, median and downside distribution, illiquidity and missing rates |
| Sample eligibility | At least 10 distinct completed wallet-token observations, at least 5 with measured primary success |
| Ranking | Conservative Wilson lower bound on primary success rate, then median measured 6h markout and sample count |
| Qualification | Starting threshold lower bound ≥ 0.25, sufficiently covered history and acceptable known attribution. Unknown history stays unscored. |

These cutoffs are initial experimental defaults, not evidence of predictive performance. Version configuration and retain it with every score. Compare wallets with the same criteria. Publish separate cohort coverage states and distinguish proven historical outcomes from new/unscored participation. For the entry's own token, exclude that token's outcomes from the wallet qualification used to explain a new signal. Only observations whose outcome horizon was complete and known before the candidate's event time can contribute to its score.

### C. Discount related wallets and manipulated activity

Record observed relationship evidence, including direct transfers between participating wallets, recent common non-service funding, repeated synchronized trading across several tokens, common creator/fee recipient links and circular flows.

Collapse well-supported related addresses into one evidence cluster before counting convergence. Exclude direct creator/protocol activity from qualifying counts. Common exchange or infrastructure funding alone cannot prove coordination. Uncertain links are flags, not asserted identities. Show both gross address count and adjusted entity count with evidence. If independence cannot be assessed, label the count as provisional. Use “apparently independent” or “distinct qualified clusters,” never guaranteed distinct people.

Watch for matched rapid reversals, repeated same-size churn, subsidized dust transactions, late Illiquid price marks and high concentration. Flag or exclude affected actions from eligible evidence with a versioned reason. Do not silently erase historical facts.

## 6. Detect token accumulation and convergence

Calculate the same trailing windows everywhere: 5m, 15m, 1h, 6h and 24h, using chain event time and a versioned as-of watermark. Use a separate 25-minute convergence window. Distinguish no activity from incomplete data.

| Feature | Derivation |
| --- | --- |
| Net trade flow | Sum attributable purchases' actual quote spend minus attributable sales' quote proceeds. Convert to USD at event time only with valid references; otherwise preserve quote unit. |
| Token accumulation | Signed purchased minus sold token quantities, separate from transfer-led balance changes. |
| Qualified cohort flow | Same calculation restricted to previously qualified, non-excluded wallet clusters. Each cluster counts once. |
| Retention | Share of the cohort's window purchases remaining based on covered token outflows and known balance evidence; label this an estimated retention proxy, not exact lot ownership. |
| Unique / returning buyers | Distinct attributable addresses and distinct clusters separately. A returning buyer requires earlier observed eligible activity outside the current window. |
| Volume acceleration | Current 15m volume divided by the immediately preceding 15m volume with the same coverage and units. Zero prior volume yields “new activity” rather than an infinite ranking. |
| Concentration | Share of covered net positive accumulation from the largest cluster and top five. Total-supply holder concentration is separate and only available with verified balance coverage. |
| Price change | Compare consistent marks over the requested window. Show exact comparison basis and missing endpoints. Do not fill never-traded tokens with zero price. |
| Liquidity / depth | Show verified pool/curve liquidity, explain quote-side reserve or estimated pool value, and measure executable price impact for a standard research size when supported. v4 PoolManager balance is not one pool's liquidity. |
| Capitalization | Price × verified circulating supply when available. Otherwise report FDV from verified total supply as FDV. Never silently substitute FDV for market cap. |

### Initial candidate policy

Use transparent rules first. Avoid a single opaque confidence number that implies calibrated predictive probability.

1. `observed` — covered token with attributable trades or a verified launch.
2. `accumulating` — positive net trade flow from qualified clusters over the convergence window. Require fresh evidence and differentiate unscored buyer activity.
3. `converging` — at least **three distinct eligible wallet clusters in 25 minutes**, with each group's net token position increasing from purchases, positive aggregate quote flow, and no disqualifying coverage or attribution issue. The three-in-25 rule is the original hypothesis.
4. `fading` — a previously qualifying token loses its accumulation/convergence condition, or the cohort begins unwinding. Record the observed change without defining a sell instruction.
5. `unqualified` / `insufficient_data` — insufficient wallet history, stale/unavailable comparison data, unresolved event gaps, ambiguous attribution, or unusable liquidity. Still show these in appropriate launch/trending views with the explanation.

For noise control, initially test a per-cluster net quote-equivalent floor of $25 and a $100 combined floor where conversion is supported. Use versioned, tunable research defaults. Avoid mixing unconverted quote flows into USD thresholds. Require a verified depth observation for the top ranked qualified cohort; missing or poor depth is a prominent flag. No requirement for token price to be rising already. Track whether a move occurred before the candidate appeared.

Default sort for Accumulating: candidate state, qualified cluster count descending, conservative mean cluster score, persistence of net accumulation, then net qualified flow within compatible units and stable token ID. Rank within the same supported coverage rather than assigning fabricated scores to incomplete data. Trend rankings use volume acceleration and coverage-qualified price/volume changes separately. New launches sort by verified chain launch time. All rows expose their ranking reasons.

### Record signals as immutable research events

Emit on meaningful state transitions or corrections, for example `token.launched`, `token.accumulation_detected`, `token.convergence_detected`, `token.accumulation_faded`, `signal.corrected` and `coverage.changed`. Include first detected time, current watermark, policy version, input wallet IDs/clusters, relevant transaction IDs, initial price/depth/market-age evidence and feature values.

Emit a single convergence event per episode instead of every tick. After the condition has remained absent for a configured reset period (start with 25m of covered event time), a new episode may qualify. Backfills and reorgs carry correction/replay context. Retain the original observation, including false positives, and attach future outcome evaluations separately. Do not edit historical detections using future information.

## 7. UI — Alpha

Place the text tabs **Markets** and **Alpha** directly after the Terminal wordmark. Use the active text color to indicate the selected view. The existing dashboard keeps its current market functionality, with search and selection preserved. Alpha is a sibling view. Keep the app's current glass navigation, dark and light modes, tabular numbers, understated borders and restrained positive/negative colors. Dense lists and evidence inspection should feel like part of the current terminal.

### Default view

The Alpha work area contains a dense table and a contextual detail pane on one reading surface. At narrow widths the evidence stacks below the list. The launch pilot shows the launch list and selected evidence. Preview the planned tabs in the development app with `?alphaPreview=1`. Add ranking tabs to the live view as their data becomes available and make **Accumulating** the default when its ranking is available.

| Internal tab | Content |
| --- | --- |
| Accumulating | Tokens ranked by credible cohort convergence. Default to 25m/1h evidence, with other window controls. |
| New | Verified recent launches, protocol version, launch age, price/FDV, liquidity, buyer activity and coverage. |
| Trending | Fastest accelerating volume and observed moves, with the ranking window visible. |
| Wallets | Ranked historical wallet/cluster cohort, coverage and completed outcome samples. |

For the main table prioritize Token, Age, Qualified clusters, Qualified net flow, 1h flow/price trend, Liquidity/depth, then 24h volume and FDV/market cap. Add optional columns for unique buyers, retention, concentration and volume acceleration. Do not add a visually dominant “buy” label. Use a small count/status line with scan lag, covered universe and last successful observation. Display provisional/finalized status where material.

Example (synthetic; only for a fixture):

| Token | Age | Qualified clusters | 25m net flow | 1h move | Liquidity | State |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| DEMO | 2h | 4 | +$1,820 | +4.1% | $24.1k | Converging |
| SAMPLE | 7h | 2 | +$610 | -1.3% | $13.5k | Accumulating |
| UNKNOWN | 14m | — | — | — | — | Insufficient history |

Selecting a token shows:

- Name/contract, age and launch evidence, price history using the existing chart, liquidity and valuation basis, stale/coverage flags.
- “Why this appeared” evidence list with counts, net flow, excluded wallets, cluster links and wallet score methodology.
- Timeline of qualifying purchases, sales, transfers and liquidity events. Link receipts, wallets and pools to the explorer.
- Wallet table showing amount accumulated, entry time, observed retention, prior outcome sample count and historical score. Selecting a wallet opens its research profile.
- Add to existing watchlist using stable instrument identity, if the asset has a supported quote; retain the existing TENDIES alias. No trading buttons.

Wallet detail shows the historical qualification statistics, actual coverage, included/excluded observations, sample times, associated cluster evidence, recent activity and explorer links. Filters include minimum qualified clusters, age, liquidity, protocol version and inclusion of unscored/partial records. Sort/filter state must stay coherent when updates arrive. Preserve selected row and scroll position; avoid jumping the table on every event.

Use explicitly labeled synthetic fixtures for development. Production never uses fixture data as live data. Provide useful empty, cold-start, partial-coverage, stale and error states. Test light/dark, keyboard navigation, tab focus, responsive table/detail, and no horizontal overflow at mobile widths.

## 8. MCP and event-driven delivery

Extend the existing MCP implementation and maintain existing clients. Construct all UI responses, tool output and resources from the same durable read-model query layer. Requests read retained state and never trigger expensive chain rescans.

Existing tools:

| Tool | Change |
| --- | --- |
| `get_token_launches` | Replace launch coverage gap with a paginated catalog, optional time bounds, protocol/quote coverage and stable IDs. Keep no-argument calls working. |
| `get_token_activity` | Accept dynamic token ID or address; preserve default TENDIES behavior and existing quote/history fields. Add bounded activity and accumulation details, evidence and unavailable metrics. |
| `search_instruments`, `get_quotes`, `get_history` | Integrate verified dynamic token identity and supported price/history coverage. Preserve unrelated instruments and history semantics. |

Add three read-only domain tools (names proposed):

| Tool | Inputs | Output |
| --- | --- | --- |
| `get_alpha_candidates` | window, view/status, minimum clusters, age/liquidity filters, limit, page cursor/as-of | Ordered candidates, rank reasons, aggregate evidence, coverage and snapshot cursor |
| `get_alpha_wallet` | address or cluster ID, window, limit, page cursor/as-of | Prior outcomes, methodology/version, wallet roles, cluster evidence, token activity and score coverage |
| `get_alpha_events` | after cursor, token IDs/event types, limit | Durable ordered signal and correction events, next cursor, replay coverage |

Use bounded default pages (25 rows), configurable maximum 100, strict input/output schemas and structured content consistent with existing MCP. Validate chain/address formats. Use an opaque, namespace-versioned page cursor bound to filter/snapshot. Use a separate monotonic event cursor for replay. Return explicit unknown ID, unavailable, invalid cursor, cursor expired and partial coverage states. Historical replay must not change the current watchlist.

Example agent interaction:

```json
{
  "name": "get_alpha_candidates",
  "arguments": {"window": "25m", "state": "converging", "minClusters": 3, "limit": 25}
}
```

Candidate rows include `tokenId`, `status`, `detectedAt`, `asOf`, `policyVersion`, `qualifiedClusterCount`, `qualifiedWalletCount`, explicit-unit `qualifiedNetFlow`, `walletEvidence`, `rankReasons`, `exclusions`, `sourceRefs` and `coverage`. Coverage includes chain, supported venues, earliest/latest covered observation, lag, any incomplete intervals, attribution/valuation limitations and finality. Missing numbers are null with a reason. The current result and its historical signal snapshot must be distinguishable.

Expose MCP resources:

- `market://robinhood/alpha` — default ranked accumulation snapshot.
- `market://robinhood/launches` — launch feed, preserving current URI.
- `market://robinhood/tokens/{id}` — token detail; preserve TENDIES URI.
- `market://robinhood/alpha/wallets/{address}` — wallet detail.

Reuse current protocol negotiation and modern resource notification transport. Notifications tell subscribed clients that a persisted resource has changed. Scope notifications to changed resources and use persisted revisions instead of retrieval time. Legacy clients can query snapshots and replay tools. Reuse the browser's same-origin API transport. Add Alpha snapshot/detail/wallet/event routes with bounded queries. The browser may initially poll the durable cursor at a modest interval or use a shared SSE stream. No polling directly against RPC from the UI or each MCP subscriber.

Delivery contract:

1. Collection commits a new observation and its read model and durable event cursor.
2. Subscribed clients receive a resource update wake-up. The existing periodic stream may coalesce events, so the cursor is authoritative.
3. Clients use `get_alpha_events` after the last persisted cursor to consume all retained changes in order, even when disconnected. A filtered replay cursor advances through examined events; clients keep the same filter or take a new snapshot.
4. Clients deduplicate event IDs and refresh affected resources. Browser and MCP agree on the same snapshot revision and as-of watermark for equivalent queries.
5. Cursor expiration returns the replay boundary and an explicit resync state. A client obtains a fresh snapshot and resumes at its cursor. No claims of lossless recovery outside retained coverage.

Use the existing durable event patterns for storage and replay. Keep Alpha's cursor namespace and tools distinct from existing specialized streams. No webhook or external notification delivery in this milestone.

## 9. Validate that the strategy has predictive value

Before claiming that the Alpha ranking has predictive value, perform a walk-forward historical replay using only observations and scores that were known at each detection time. Preserve lag and missing-data information. Train/evaluate rules on earlier periods and hold out later periods for comparison.

Compare at least these groups using identical eligible token universe and as-of constraints:

1. Newly observed launches.
2. Top volume acceleration.
3. Ordinary net accumulation without wallet qualification.
4. Qualified wallet convergence (the thesis under test).

Record token age and prior price change at detection, later 1h/6h/24h price outcomes, downside and illiquidity, fraction of candidates that run after detection, median lead time to a predefined subsequent move, false positives, coverage and sample count. For the MVP study define a “run” as a +25% verified 6h markout and separately report threshold sensitivities. Include dead tokens and unavailable marks instead of evaluating surviving liquid tokens only. Keep raw counts and denominators. Use the standardized delayed execution-feasibility probe separately when evidence supports it. Publish an honest result even if simple volume acceleration performs better.

The initial goal is discovering and recording evidence with an auditable historical evaluation. Alpha remains an experimental research ranking until an actual holdout comparison supports stronger claims.

## 10. Implementation order and acceptance criteria

| Milestone | Deliverable | Acceptance criterion |
| --- | --- | --- |
| A0 — Inventory and fixture | Review checkout/contracts, write versioned source registry, prepare representative raw-log fixtures and Alpha view scaffold. | Verify at least one current direct launch, legacy launch/pool and TENDIES swap with actual chain receipts. Show the four internal views using labeled fixtures. Report scope gaps. |
| A1 — Durable discovery | Bounded RPC collector, versioned decoders, canonical event log, token registry, checkpoints and launch API/MCP tool. | Live launches appear once with contract, correct version, actual block time and evidence. Replay duplicate and same-block pool events. Restart and reorg tests pass. |
| A2 — Wallet activity | Receipt attribution, filtered transfers, wallet roles and cluster evidence, token windows, source-aware depth/price data. | A routed purchase counts once; contract or creator activity and plain transfers do not qualify as organic accumulation. Window sums, buyer counts and units reconcile to fixtures. |
| A3 — Wallet cohort | Backfill and historical markout evaluation, versioned qualification, cold-start behavior. | No future outcome enters a prior wallet score. Ten completed distinct samples qualify only under policy. Missing/illiquid outcomes and same-token repeated purchases handled explicitly. |
| A4 — Alpha ranking | Convergence detector, durable episode events, read model and ranked UI. | Three distinct qualified clusters within 25m trigger one episode. Six related addresses in one cluster count as one. Fading and reactivation behave predictably; stale data cannot create a new qualified candidate. |
| A5 — First-class MCP | Existing token tools extended, three Alpha tools, resource templates, subscription/replay and UI parity. | Equivalent API/MCP queries return same IDs, values, timestamps, coverage and revision. Disconnect/reconnect, expired cursor and correction tests pass. |
| A6 — Research and operations | Walk-forward evaluation, cost metrics, source/lag monitoring and regression review. | Compare cohort ranking to baseline methods on a retained interval. Report actual data coverage and measured cost projection. Existing market dashboard and quotes remain operational. |

### Test matrix

- Decode current and legacy Pons versions and both Uniswap pool types, including same-block launch activity. Reject logs from unrelated emitters with matching event signatures.
- Route through a multi-hop transaction, classify plain receipt transfers, fee rewards, protocol buybacks, creator buys, liquidity movements and unknown beneficiaries. Include duplicate events and distinct same-symbol contracts.
- Verify signed amounts, decimals, historical quote conversion, one-count volume, trailing-window boundaries, unconvertible quote assets, FDV labeling and v4 per-pool depth.
- Exercise cursor persistence after a crash, provider timeout, repeated retries, batch truncation, wrong chain, out-of-order or late receipt, reorg and backfill/live overlap.
- Validate scoring with synthetic entries including a known moonshot, multiple losing/disappearing tokens, insufficient history and repeated purchases of one token. Prove absence of future information and candidate-token leakage.
- Trigger convergence with three qualified clusters, then test two clusters, three dust purchases, several related wallets, creator-linked flows, uncertain attribution, partial coverage and stale depth.
- Inspect proof links and stable IDs. Reconcile representative observed transactions against the explorer manually and compare aggregate totals to a bounded independent scan.
- Test browser and MCP parity, event ordering, idempotency, filter-consistent pagination, relevant subscription updates, reconnect and expired cursors. Existing clients continue to work.
- Run `npm test`, `npm run typecheck`, `npm run build` and the applicable local browser checks. Add focused tests alongside existing test files. Record source checks and limitations separately from fixture tests. Use `cf dev` where supported. Deployment is a distinct user-authorized step.

## Agent handoff

Start at A0, then deliver a thin end-to-end slice using the real current Pons launch mechanism and existing pool observation code. Keep contracts and fixture tests first. Extend legacy adapters in the same schema and report real coverage before expanding the universe. Review the default Alpha table after the first replay. Do not start parallel scanning infrastructure, a second UI stack, social ingestion or any transaction-writing tool.

Use small local commits with narrowly scoped changes. Preserve current working files. Update documentation, method versions and coverage guarantees as code lands. Do not present a fixture-backed feature as live or an untested wallet score as validated alpha.

## Implementation checkpoint · December 28, 2026

Listed-market research and Alpha share timestamp, provenance, coverage, restart and replay requirements. The filing strategy compares completed stock and SPY bars at common timestamps. Alpha's qualification comes from attributable wallet entries and point-in-time onchain outcomes. Equity and macro news can supply context for a researcher.

- Verified chain ID 4663 and the RPC's finalized block response. Inspected a [Pons v3 direct launch](https://robinhoodchain.blockscout.com/tx/0x07758930b8a3025100adf52f563659f3ece6d62350643488ed3a379782c72cbd) at block 148499085, a [legacy curve launch](https://robinhoodchain.blockscout.com/tx/0x389193691a40fc306c3114b1d96070b43a189b7b3f1a056cbf16fb517484913b) at block 27027321, and a [routed TENDIES swap](https://robinhoodchain.blockscout.com/tx/0xccddcac8dc6d27d4d6342f1de4ce666bac967e14d6a09393aed4731ded4a1655). The explorer API returned HTTP 403 in this environment. The source fixtures are excerpts from public RPC receipts. For launch time, the collector reads canonical block headers.
- The thin launch implementation begins with up to 2,000 recently finalized blocks and moves forward from its recorded checkpoint. When the live cursor is caught up, the collector can scan one earlier contiguous window down to the first verified receipt block. The Uniswap v4 manager and Pons hook pairing was verified in the launch transaction. The hook is read per launch. A missing or ambiguous pool match stays unknown. Full factory deployment and proxy upgrade history, seven-day backfill, legacy collection and independent-pool discovery are still open.
- The local Worker retained three actual launches across blocks 148499085–148501981. The new Alpha view reads the retained launch catalog. The development-only preview has labeled synthetic examples for all four tabs. Trending, accumulation and wallet rankings require swap attribution, depth and completed historical outcomes. Launch counts, the submitter field and the presence of a pool do not qualify a wallet.
- Next acceptance test for wallet evidence. Reconcile one routed buy and one routed sell for a covered pool against receipt movements and attributable beneficiary deltas. Verify asset direction and unit, exclude transfers and creator/protocol activity, and mark ambiguous routes explicitly. Only then evaluate the fixed six-hour outcome and three-cluster rule against the three stated baselines.

The Activity workspace opens a pool-flow baseline for up to eight recent, verified Pons v3 pools quoted in native ETH. It uses a finalized 25-minute target window and receipt-backed swap directions. The metric sums ETH-side buy flow minus sell flow as recorded by the pool. It is separate from wallet cash flow, fees, depth, and execution feasibility. Launch transactions and transactions sent by the launch submitter are explicitly excluded. Complex and zero-delta swaps withhold that pool's rank. A positive rank also requires at least two observed buy transactions and positive net flow. When collection reaches the log budget, a three-minute sample can remain visible without a rank. Coverage bounds and receipt links accompany the result. No evidence from BUN, USDG or other quote units is compared in this baseline.

`get_alpha_activity` and `/api/alpha/activity` share the retained read model. Collection uses the public Robinhood Chain endpoint and its existing Pinax backup, requiring the same chain and finalized anchor before switching. The backup is independent of DEX Screener. Test the browser and MCP responses together. See [Alpha research](docs/ALPHA-RESEARCH.md) for DEX Screener's tradeoffs and the evaluation needed to test whether a signal adds value.

A local scheduled check returned matching browser API and MCP results for five pools after the scan fell back to three minutes. One pool had one covered buy, one covered sell and two excluded swaps. Another had one exclusion. Finalized head lag withheld all ranks at that sample. Recorded Robinhood Chain receipts independently verify the native ETH side and the token direction. The data can form a baseline once sufficient coverage is available. The next research check is a wallet-attributed sample that verifies the economic beneficiary and observes forward outcomes with a feasible exit.
