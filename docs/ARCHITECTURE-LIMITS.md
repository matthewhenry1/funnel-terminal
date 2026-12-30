# Architecture limits

**Current state.** Terminal runs on Workers Paid at $5/month with the approved $2 Workers and $3 Durable Objects usage stops enabled. Keep scheduled collectors running. Reduce redundant work per tick and per read and measure those costs independently of the higher limits.

## Guardrails at a glance

- Keep collector checkpoints, ordered evidence, corrections and execution state with their owning Durable Object. Publish compact shared read models to D1 when readers would otherwise rerun collector queries. Use memory for bounded views that can be rebuilt after eviction.
- Measure rows scanned and written at realistic retention and multiply by polling, background cadence and catch-up. Use indexed ranges, preserve checkpoints and skip unchanged writes. Keep normal collection running while reducing redundant work.
- Treat Workers, Durable Objects, D1, logs and providers as separate cost meters. The $20 total budget includes the subscription and external costs. The two account stops cover only eligible Workers and Durable Objects overages.
- Verify health through actual data, including a browser and MCP read at the same revision. Carry the production D1 binding into routine deployments and verify a scheduled publication after release.

## First company profile generation

The profile queue uses one Durable Object with at most one retained job row per eligible issuer. It processes one issuer at a time and wakes on demand. A published-profile read uses the bundled snapshot. Draft status checks use one primary-key lookup, and the browser polls at five-second intervals while an open dialog follows an active job. The paid-request marker prevents the alarm retry from replaying a request with an uncertain outcome.

A local Workerd measurement used all nine eligible issuer rows with seven retained sample draft payloads and two queued entries. The status lookup read one row and wrote zero. Finding the next queued job read one row and wrote zero. With no interrupted jobs, the recovery check read two rows and wrote zero. Claiming a job read one row and wrote two, including its queue index entry. Storing a finished draft read one row and wrote one. There is no scheduled expansion of the Cloudflare request budget or backfill beyond explicit first-profile requests. [SQLite cursor counters](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)

## December 29, 2026 incident

Cloudflare reported that the account had reached its daily free allowance of 5 million Durable Object SQLite rows read. Hosted NVDA history returned HTTP 500. The Alpha browser endpoint and research MCP both reported unavailable chain activity. Cloudflare can block SQLite-backed Durable Objects from starting until its daily reset at 00:00 UTC. For this incident the reset was December 29 at 7:00 p.m. EST. A Worker deploy leaves the account counter in place. [Durable Objects pricing and limits](https://developers.cloudflare.com/durable-objects/platform/pricing/)

A production Alpha database snapshot contained 4,384 retained swap-evidence rows, 748 events and 503 activity windows. One expiration check scanned the entire evidence table on each completed activity collection, even when zero rows expired. There were 376 recorded activity windows that UTC day as of 16:30 UTC. The event expiration lookup also scanned its table, and the latest-complete-window lookup scanned and sorted retained windows. These measurements establish expensive Terminal query paths. The account alert alone cannot attribute the full usage total to a Worker, namespace or query.

The hotfix indexes evidence and event retention timestamps, indexes the lookup for the latest complete activity window and bounds the existing pool-price index to the requested comparison window. It preserves stored evidence, retention, cursor semantics and collection cadence. These are Workerd's per-query `rowsRead` measurements with row keys and relevant fields copied from the production snapshot. The selected rows and expiration results matched. Index construction is a separate, one-time operation. [Cloudflare SQL cursor counters](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#sql-api)

| Query | Before | After |
| --- | ---: | ---: |
| Expire swap evidence when nothing is due | 4,384 | 1 |
| Find the event expiration cursor when nothing is due | 748 | 1 |
| Read the latest complete activity window | 901 | 1 |
| Find a pool's week-ago price mark | 52 | 2 |

Cloudflare deployed hotfix commit `d0846cc` as Worker version `40724c71-c82b-4ddb-a61d-9fb9035219f8` on December 29. The release passed all 166 local tests, type checking and the production build. Hosted checks after deployment still showed unavailable Alpha data in the browser and MCP and HTTP 500 for NVDA history. Worker logs confirmed that failures still came from the Durable Objects free-tier row limit. The approved Paid subscription activated at 17:04 UTC and hosted storage recovered by 17:06 UTC. Markets returned 28 quotes and NVDA history returned 50 candles after collection resumed. Browser and MCP matched the same Alpha revision and freshness when checked. Alpha still reported stale chain coverage when its collection was incomplete.

## 1. Verify recovery and handle future incidents

1. Once Cloudflare lifts a storage block, verify that the quota error has cleared. Check the hosted home page and the market data payload, including a source-backed quote with observation and retrieval times, then a stored NVDA chart with real candles. Compare the browser and MCP quote and chart against the same observation or revision. Verify Alpha has published a new finalized window and recorded its coverage. If the chain or market provider is itself incomplete, verify that the collection timestamp advances and the specific coverage gap is surfaced. Check the Trade form and existing paper ledger without placing an order or inventing a fill. Record endpoints, data status and timestamps in [Verification](VERIFICATION.md).
2. Watch the first catch-up window before declaring recovery. Compare namespace rows, calls, duration and writes after 15 and 60 minutes and across the first full UTC day. Escalate if collector or customer requests still show quota failures, or if usage is on pace for another cutoff. During catch-up, protect market quotes and essential history, prioritize canonical chain checkpoints over backfills, and preserve account execution records and cursors.
3. If a useful experience is required before the reset or during another storage outage, build a limited read-only fallback from a verified last-good snapshot. The prior recovery investigation verified that a cold export could recover 28 market quotes and 124 Wire items, as well as stored SPY, NVDA and AAPL 30-minute bar series. Serve available slices with original observation, retrieval and publication times, a visible last-known indicator and an expiry. Keep browser and MCP on the same revision and entitlement. An expired or missing slice returns a structured unavailable response. This would restore the covered research displays while live storage remains blocked. Full live service during the free-tier lockout requires Cloudflare to lift that lockout. [Durable Object export](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#export-a-sqlite-database)

A production check at 16:49 UTC on December 29 found the shell and liveness route at HTTP 200, Markets data at HTTP 503 with zero quotes, NVDA history at HTTP 500, and Alpha returning explicit unavailable coverage. Add separate availability checks for shell, public research data and Trade storage. A liveness endpoint alone misses this incident.

## 2. Measure Terminal's workload

| What the release does | What it gets right | What to bound or measure |
| --- | --- | --- |
| Scheduled collectors own credentials, writes and canonical checkpoints. [Cron](../src/index.js#L463) | Shared ingestion supports source attribution, parity and repeatable replay. | The minute cron dispatches 36 direct Durable Object calls on a normal tick with Alpaca configured, including 18 listed-history series and one ingestion registry read. That is 51,840 calls per continuous UTC day before nested calls, user traffic, alarms, or usage discounts. Gate due work earlier where possible and make catch-up a distinct, bounded workload. |
| Alpha deduplicates retained receipts, reuses overlapping evidence and bounds RPC work. [Activity](../src/events/alpha-collector.js#L568) | It preserves finalized coverage, records corrections and caps chain scanning. | An RPC budget protects the upstream, while SQLite reads, indexed writes and wall-clock duration have different meters. Test retention and replay at their full horizons. Measure remaining hot paths such as the pool tape's `COUNT(*)`, on-demand pool history, candidate history and wallet queries. |
| Browser and MCP use shared stored observations. [Market reads](../src/index.js#L187) · [MCP events](../src/mcp/events.js#L24) | Entitled inputs, timestamps and domain IDs can stay consistent. | A normal market snapshot entails at least four object calls with all relevant bindings (snapshot, filings, discovery, market-cap inputs), with possible extra Wire reads or collection work. Alpha pool detail can poll market and tape every 10 seconds each and start refreshes. Each MCP listener creates a minute watcher that rereads several services. Materialize small revision checks, coalesce reads, and measure per-view fan-out, subscriptions and outage retries. |
| Listed history stores bar versions for point-in-time queries. [Listed history](../src/events/listed-history.js) | It represents corrections and missing bars without rewriting research history. | Measure overlapping bar writes, correlated version lookups, daily full refresh, and expiry under 45 days of versions. Do the same for the bounded ingestion queue and SEC filing retention. A small response or a small registry can still be expensive when multiplied by every minute or request. |
| All eight production namespaces are SQLite Durable Objects. [Bindings](../cloudflare.config.ts#L12) | Transactional object ownership fits paper idempotency, replay cursors and chain state. | Separate namespaces share the same account quota. A research workload can interrupt Trade and wallet authentication. Preserve transactional checks and ledger integrity. The same Worker currently serves route HTML through `runWorkerFirst`, so a Workers spend limit can also block the shell. |

The verified account inventory showed eight Durable Object namespaces, all for Terminal. The approved spend policies were installed after the subscription upgrade. Cloudflare's usage billing endpoint returned HTTP 403 for the current CLI identity both before and after the plan change. The provider and infrastructure invoice baseline still needs confirmation before allocating any of the $20 budget.

| Sample-weighted Cloudflare invocations | Dec 28, full UTC day | Dec 29, 00:00–16:40 UTC |
| --- | ---: | ---: |
| All Terminal Durable Objects | 35,679 | 49,098 |
| MarketCollector | 28,318 | 39,685 |
| AlphaCollector | 423 | 5,099 |
| FilingLog | 4,335 | 2,123 |
| NewsDiscoveryLog | 2,603 | 2,112 |

The incident-day remainder was 75 WalletAuth calls and four OnchainTradeIntents calls. The same incident window showed an estimated 10,910 Worker fetches, 992 cron invocations, and 38,467 ms of Worker CPU. These are telemetry estimates, not billing meters. MarketCollector represented roughly 81% of reported Durable Object invocations that day. Call share cannot identify row-read share. The analytics SQL response's own scan counters measure the telemetry query, not Terminal's application storage. [Durable Object analytics](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/)

As a cross-check, summing activity evidence present at each of the 376 retained window timestamps reconstructs about 975,000 row visits from that single old evidence expiry query. This assumes surviving rows represent each historical table state. Earlier reorg deletions or missing windows can change the estimate. That estimate is about one-fifth of the 5M daily allowance and leaves most of the outage-day use unattributed. Check MarketCollector and AlphaCollector first when obtaining the billed storage time series.

### What is stored and where the work happened

- **AlphaCollector** owns finalized launch receipts and checkpoints, canonical swap evidence, activity windows, token metadata, curated pool trades and marks, the signal journal and paper quote jobs. Its incident snapshot was about 38 MiB on disk. There were 4,384 swap-evidence rows with 18.5 MB of payload, 503 overlapping activity windows with 4.5 MB of payload, 725 launch records, 748 journal events and five paper quote jobs. The expiration statement scanned the entire retained evidence table even when no rows changed. The alert was for reads. The snapshot had 2,983 surviving evidence rows, 376 windows and 524 events received on the outage day. These logical record counts exclude index updates, retries, deletes and other writes. They do not establish a write-quota incident.
- **MarketCollector** stores market and macro snapshots, Wire cache entries, point-in-time listed candles, ingest requests and retained Tendies swaps. Of the estimated MarketCollector calls in the incident window, 21,591 went to listed-history objects and 1,333 went to Tendies storage. The Tendies export contained 1,330 swaps and confirmed an indexed expiration predicate. The chart aggregate still warrants measuring on large windows. Call counts and summed invocation time alone cannot identify the source of the remaining row reads.
- **FilingLog and NewsDiscoveryLog** store attributed feed records, checkpoints and discovery snapshots. **Trade and wallet objects** store paper positions, quote and intent state, receipts, replay job state, and wallet challenges and sessions. Keep these independently attributable and transactional. Namespace boundaries on the same account do not isolate the quota.

**Measurement gates.** Capture the last incident UTC day and at least one complete post-fix busy UTC day. Prefer one week covering a weekday market session, weekend idle use and a controlled recovery or replay. Compare account totals with namespace time series for rows read and written, storage, requests, and billed GB-seconds. Record Worker requests and CPU, logs volume, and any paid provider or shared account costs. Cloudflare shows Durable Object account and namespace metrics in its dashboard. Use Analytics GraphQL or the dashboard's export for the billed storage meters. Use per-query counters and structured sampled collector logs to locate hot paths. Reconcile the billed usage with the invoice before increasing limits or adding paid products. [Durable Object analytics](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/) · [Billing dashboard](https://developers.cloudflare.com/billing/understand/how-billing-works/)

## 3. Operate Workers Paid within the $20 budget

Cloudflare Workers Paid starts at **$5 per account per month**. Included usage is monthly. The rates below are in USD and should be rechecked before changing the plan. Free limits and account scope still apply when no paid plan is active. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

| Meter | Free allowance | Paid included/month | Paid use above included |
| --- | ---: | ---: | ---: |
| Worker requests | 100,000/day | 10M | $0.30/M |
| Worker CPU | 10 ms/invocation | 30M ms | $0.02/M ms |
| Durable Object requests | 100,000/day | 1M | $0.15/M |
| Durable Object duration | 13,000 GB-s/day | 400,000 GB-s | $12.50/M GB-s |
| SQLite rows read | 5M/day | 25B | $0.001/M |
| SQLite rows written | 100,000/day | 50M | $1.00/M |
| Durable Object SQLite stored data | 5 GB total | 5 GB-month | $0.20/GB-month |

Model each paid meter as its usage above the included allowance multiplied by the overage rate. Add the $5 fee, product storage and other usage, vendor subscriptions and taxes. Treat estimates as approximate until reconciled with Cloudflare's billing period, metering and rounding. Run normal, peak and recovery scenarios. Where a measurement is missing, label the scenario assumption and give the value that would change the decision.

- **Reads explain the immediate loss of service.** At 5M rows every day for 30 days, Terminal would read 150M rows, well within the monthly 25B Paid inclusion. That does not make an unbounded query an acceptable design. On Free its bursts consume the daily allowance, and continued growth also consumes CPU and duration.
- **The scheduler example is deliberately narrow.** 36 calls per minute for 30 days is 1,555,200 direct Durable Object calls, or about $0.08 above the paid request inclusion at the published rate. It excludes nested calls, user traffic and duration. Doubling this request count is a different risk from doubling compute duration.
- **Duration and writes can consume the entire ceiling.** At 1.2M GB-s and 55M SQL writes in one billing month, the $5 fee, about $10 in duration and $5 in writes already total $20. This is a stress example, not measured Terminal consumption. Awaited RPC and HTTP work, overlapping invocations, and hibernation affect the billed duration. Use the billed GB-seconds meter, not a sum of invocation wall times, for forecasts.

**Do Cloudflare spending caps protect us?** They help limit specific usage charges. There is no single exact $20 invoice cap from these controls.

| Control | Covers | If it trips |
| --- | --- | --- |
| Workers hard limit | Account-wide metered Worker request and CPU overage | New Worker invocations stop, including HTTP, cron and queue consumers. Direct assets can still serve if they bypass the Worker. |
| Durable Objects hard limit | Account-wide metered requests, duration, SQL rows and eligible KV operations | New stub requests, SQL and new alarms can be blocked. Pending alarms can be held and can expire after seven days. Existing work, open sockets, and stored data can still accrue charges. |
| Account budget alerts and per-product email alerts | Usage spend notifications for their configured scope | Email only. Product policies with an email address notify at 80% and 100% when those events are evaluated. |

Both hard limits exclude the subscription fee. The Durable Objects limit also excludes stored data. Neither limit covers KV, D1, Logs, R2 or vendor costs. Enforcement and reporting can lag and may allow overshoot. A threshold applies to spend already accrued in the billing period. Each hard limit can interrupt every dependent app on the account until the next period or a policy change. [Billing spend management](https://developers.cloudflare.com/billing/manage/spend-management/) · [Workers limit behavior](https://developers.cloudflare.com/workers/platform/spend-management/) · [Durable Objects limit behavior](https://developers.cloudflare.com/durable-objects/platform/spend-management/)

**Budget envelope.** The $5 subscription and the approved $2 and $3 overage stops leave a proposed $5 allowance for other usage or vendor charges and $5 of headroom. The balance is provisional until the invoice and other recurring costs can be reconciled. Put internal review and alert thresholds below the platform stops. The policies can interrupt service and cannot guarantee an exact total invoice.

## 4. The Alpha storage boundary

Use a Durable Object when one collector needs to own a checkpoint, order events, deduplicate writes or apply corrections transactionally. Keep the operational state and evidence with that owner. Use D1 for shared read models and queries across pools, windows or paper cohorts. Keep small, reconstructable hot views in memory. Avoid raw-history scans on public routes and avoid splitting transactional state across databases just to add another storage service.

The candidate board is the first cut. The collector already derives it while recording signal publications. It publishes that result and the latest signal references into one D1 row after the Durable Object writes commit. There is no new cron, event bus or history copy. Browser and MCP use one indexed primary-key lookup and the same staleness rules. With D1 configured, requests bypass the collector even during a D1 failure. With the binding removed, the existing collector read path remains available for rollback. Keep the raw signal journal and paper quotes in place while the [paper research slice](ALPHA-REVIEW.md#d1-paper-research-prototype) develops.

### Limits verified for this change

| Cloudflare limit or meter | Effect on the board |
| --- | --- |
| D1 rows read and written | One lookup per board request. The existing minute tick attempts at most one upsert, with zero rows written when the board is unchanged. At one changed board per minute, the nominal ceiling is 1,440 written rows per UTC day before retries. Free has 5M reads and 100k writes per day. Paid includes 25B reads and 50M writes per month. |
| D1 statement, parameter, row and database limits | Cloudflare allows 100 binding parameters, 100 KB of SQL text and 2 MB per row, with 10 GB per Paid database. The write binds two values. The projection keeps a single row with at most 30 candidates and six retained receipt references per candidate. Its migration limits the payload to 512 KiB. A rejected publication leaves the previous board in place. |
| D1 execution and read routing | A database executes queries serially, with a 30-second maximum query duration. The binding has no per-query abort signal. This path uses the primary and one small statement. Reevaluate edge caching or read replicas when observed latency or concurrency warrants it. Replica reads require D1 Sessions. |
| Account spend controls | D1 meters separately from Durable Objects. Neither configured Workers nor Durable Objects stop covers D1 usage or storage. Check D1 row metrics independently before expanding coverage. |

[Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/) · [Pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [Binding API](https://developers.cloudflare.com/d1/worker-api/d1-database/) · [Read replication](https://developers.cloudflare.com/d1/best-practices/read-replication/) · [Spend controls](https://developers.cloudflare.com/billing/manage/spend-management/)

Local D1 verification reported one row read, one row written for a changed board, and zero rows written for unchanged or older publications. The integration test verifies the same response in the browser and MCP and no collector calls during reads. Revision `53b9746` went live at 18:14 UTC on December 29 as Worker version `18009230-d812-40cb-9bd4-4c97ad7e9e73`. The first verified scheduled publication was observed through Robinhood Chain block `149236839`. The browser and MCP returned the same board, and the production D1 lookup reported one row read. The same check returned 28 market quotes and 52 NVDA candles.

### Top Wallets snapshot

The existing minute cron dispatches a wallet leaderboard refresh at :05 and :35. This is one fixed PumpData page, at most 48 upstream requests per UTC day, and one existing Alpha status record per successful or failed poll. A throttle holds the provider for two hours or the longer Retry-After interval. Browser and MCP read the same snapshot with a primary-key lookup and make no provider calls. The collector coalesces concurrent refreshes. The local SQLite check uses the primary-key index on the Alpha schema. This slice uses the existing retention and D1 schema.

## 5. Build for a quota interruption

Cache compact derived state in memory, such as the current pool tape, its retained count and its latest committed timestamp. Invalidate the cache when collection commits changes and recompute staleness at read time. The Alpha pool-tape prototype reuses a 50-swap response in a warm object and reloads it after collection or restart. Cloudflare can hibernate or evict the object, so cold queries must remain bounded. A memory read still requires a request to the object, so a separate last-known snapshot serves a different purpose. Let idle objects hibernate. [Durable Object lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)

| Option | Use it for | Limit |
| --- | --- | --- |
| Indexed SQLite Durable Objects | Collector ownership, raw evidence, corrections, paper ledger, idempotency and checkpointing | Account-wide request, duration and storage meters remain shared. Moving a table to another namespace does not give it another Free budget. |
| Workers KV with a versioned public snapshot | Last-known Markets and Wire, then a small Alpha or chart projection once the first slice proves useful | Separate Free limits of 100k key reads and 1k key writes per day. A minute publication of one key would be 1,440 writes/day. Publish one compact, rights-cleared bundle every five minutes at most to start (288 writes/day before retries), or publish less often when the revision has not changed. KV is eventually consistent. One snapshot must be usable without a Durable Object. |
| D1 for one queryable public read model | Indexed cross-object reads, longer time windows, or filters that a compact snapshot cannot support | D1's separate Free budget is 5M reads and 100k writes per day. It also bills scanned rows and indexed writes. It duplicates some data and needs an idempotent projection and measured lag. Prove a single query workload benefits before moving more data. |
| Worker edge cache or static shell | Short repeat-read offload, plus an independently served outage page | The Worker Cache API is local to the serving data center. It is a cache, not a dependable global store of last-good data. An account-wide Workers stop also blocks a KV or D1 API served by a Worker. For a status surface that survives that stop, serve a deliberate static path without Worker routing. |

[Workers KV pricing](https://developers.cloudflare.com/kv/platform/pricing/) · [KV consistency](https://developers.cloudflare.com/kv/concepts/how-kv-works/) · [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/)

**Guardrails for implementation review**

- Give each collector lane a measurable per-tick and per-day allowance for RPC calls, object calls, SQL reads, writes, and time. If a budget is reached, record the deferred cursor and resume with the next allowance. Use indexed time bounds, explicit continuation keys and bounded catch-up batches. Check the planner locally, then drain the SQL cursor and record rows read and written at the target dataset size. For D1, use the returned row counters. Include index build costs and incremental index writes. Roll up expensive per-read aggregates at commit when measurements justify it. Test the maximum allowed retention and cardinality, including an empty lookup and the expensive last page.
- Use the Free allowances as a performance reference. Alert on projected time to limit and absolute usage. Preserve normal background cadence and prioritize reducing scanned rows, duplicate lookups and unchanged writes before changing any product schedule. Assign thresholds and a responsible operator before enabling broader traffic.
- Bound public read amplification. Measure app views at normal and outage polling rates, and set rate limits and maximum search windows for request-driven work. Deduplicate requested ingestions, add jitter and backoff after a 503 or stale response, and pause heavy work if daily headroom is shrinking. Account caps are emergency stops. Give catch-up its own budget so normal scheduled coverage retains capacity. Check app-level controls for Worker execution, collector cost, storage growth, logging, and vendor credits independently. Emit sampled summaries per job or request class, with error counts and unsampled alerts for incident transitions. Log volume has its own account-wide pricing. [Cloudflare Observability pricing](https://developers.cloudflare.com/observability/pricing/)
- Publish after the authoritative transaction. Mirror committed snapshots with a monotonic revision, retry idempotently and surface mirror lag. Retain bounded last-good data with its source, observation time, retrieval time, coverage, and expiry. The recovery read path must have zero calls to the failing store. Keep private balances, wallet sessions, confidential provider payloads, and Trade signing or execution out of that public fallback.
- Exercise the outage before relying on the fallback. Force Durable Object startup errors on a fresh browser session and MCP client, verify they see the same last-good revision and source, then verify stale expiry and live recovery. Separately test a Workers-wide outage on the static status route. For Trade, verify safe rejection or abstention and reconcile delayed replay alarms before resuming. Record the outcome and read/write costs in [Verification](VERIFICATION.md).

**Remaining work.** Collect a full-day usage baseline and measure the scheduled paths at realistic retention alongside warm and cold public reads. Evaluate an independent last-known snapshot for other research views during an outage. Follow the [Alpha review plan](ALPHA-REVIEW.md#d1-paper-research-prototype) for paper outcome analysis. Verify query costs and projection lag before expanding production coverage. Keep raw activity windows and receipts with their authoritative owners.
