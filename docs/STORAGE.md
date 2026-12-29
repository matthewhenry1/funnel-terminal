# Cloudflare storage budget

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

Cloudflare deployed hotfix commit `d0846cc` as Worker version `40724c71-c82b-4ddb-a61d-9fb9035219f8` on December 29. The release passed all 166 local tests, type checking and the production build. Hosted checks after deployment still showed unavailable Alpha data in the browser and MCP and HTTP 500 for NVDA history. Worker logs confirmed that failures still came from the Durable Objects free-tier row limit. Recovery after the quota reset was pending at the time of verification.

## Design and review

- Budget each query against a populated database at the intended retention horizon. Include empty results, oldest replay cursors, corrections, catch-up after outages and index construction on existing data. An output `LIMIT` caps returned rows. The index and predicate determine how many rows the engine has to visit.
- Use indexes that match the equality filters, time or cursor range, and ordering on repeated reads. Check `EXPLAIN QUERY PLAN` locally, then drain the Cloudflare SQL cursor and record `rowsRead` and `rowsWritten`. Check writes as well as reads when adding an index. For D1, capture `meta.rows_read` and `meta.rows_written`. [Durable Object cursor counters](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#sql-api) · [D1 index guidance](https://developers.cloudflare.com/d1/best-practices/use-indexes/)
- Estimate the UTC-day cost by summing rows per operation × executions across scheduled objects, browser polling, MCP reads, retries and backfill. Include the other Workers on the account in the available capacity. Start review with a proposed target of at most half the free daily allowance at expected peak traffic, leaving the rest for incident recovery and growth. Revisit the target using observed namespace totals.
- Give hot reads a bounded indexed window or a committed read model when repeated aggregation dominates. Serve the same observation and revision to browser and MCP. On retry, share work where possible. For large maintenance jobs, use indexed batches with a continuation point and budget them separately from live collection.
- After a storage release, check account-level and per-namespace reads and writes over a full UTC day. Compare idle scheduled cost and reads under traffic with the estimates. During an incident, capture the failing route and namespace totals, then inspect a retained snapshot with the deployed schema and realistic inputs. When the quota resets, verify a fresh Alpha collection, an NVDA history read, and Alpha parity between browser and MCP. An HTTP 200 can still carry unavailable or stale data. [Cloudflare Durable Object analytics](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/)

## Durable Objects and D1

Keep Durable Objects for ownership of collector checkpoints, ordered replay, deduplication, and paper execution state. Their per-object transaction boundary fits those workloads. Revisit D1 if account analytics still show meaningful contention from high-volume public research reads, or if a feature genuinely needs indexed queries across objects. D1 has its own free daily limits of 5 million reads and 100,000 writes. It also meters rows scanned, so the same inefficient query would consume its allowance. A D1 read path isolates public reads from a Durable Object startup failure only if it can serve the last committed snapshot without calling the object. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [Durable Object storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)

If a D1 prototype is justified, start with one public read model. Publish it from committed collector state using stable keys and idempotent writes. Preserve source, observation and retrieval times, coverage, and revision. Test browser and MCP parity, duplicate delivery, interrupted publication and stale snapshots during a collector outage. Measure both storage budgets and mirror lag before expanding. Keep the retained event and execution records with their owning Durable Objects.
