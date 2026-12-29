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
