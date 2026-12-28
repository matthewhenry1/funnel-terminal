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
