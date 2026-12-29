# Alpha signals and evidence

Alpha gives people and agents a short list of tokens that warrant investigation now. Each entry needs a concrete observation, a timestamp, and a link to the evidence. Open the token dossier to research the contract, market, and trading history. Use public chain data with zero API-service spend.

## Candidate board

- Keep the result small enough to review. Fifteen is an initial display budget. Qualifying evidence determines how many tokens appear. Use chain-qualified token IDs to keep one entry per token.
- Establish a baseline using finalized pool observations with receipt evidence. Define each signal with its coverage, size and time window. Compare trending activity against an earlier comparable window for the same pool. A zero baseline can support a first-activity signal. An unavailable baseline leaves acceleration unknown.
- Separate unusual buying, unusual selling and first observed activity. Look for underfollowed tokens through measurable proxies such as early activity or low observed participation. Label the proxy and its limits. Pool volume and swap counts establish activity. Market attention and beneficial wallet identity require separate evidence.
- Serve the same candidate records in the browser and MCP, including why each qualified, evidence links, freshness and coverage. Show an explicit quiet state when none qualify. Use the dossier for contract lookup and deeper research.

The pilot uses a named pool's latest complete 25-minute window within the last hour. It requires two counted buys and at least 0.001 ETH in net flow. Acceleration requires at least 50% more gross flow than a comparable, non-overlapping window for the same pool that ended within three minutes of the current window's start. These are initial thresholds. Before expanding the board, measure how many candidates qualify, how often the signals lead to useful outcomes, and whether another candidate adds enough evidence to review. Increase collection scope and display capacity independently.

## Network rollout

| Network | Initial live scope |
| --- | --- |
| Robinhood Chain | TENDIES/WETH on Uniswap v3, plus the Pons launch collector and verified Uniswap v4 pool activity. |
| Ethereum mainnet | PEPE/WETH on Uniswap v2. |
| Solana | TROLL/SOL on PumpSwap. Track the pool, mint and metadata account separately. |
| Base and Arbitrum | Extend the EVM collector for a verified venue on each network. Check deployment addresses and fee and finality assumptions independently. |
| BNB Chain and other networks | Expand based on covered relevant markets, reliable collection and comparable data within the budget. |

Start candidate selection with the Robinhood Chain launch collector. Use curated pools as research evidence. Add an adapter only after measuring lag, bounded backfill, identifiable gaps, request budgets and availability in the browser and MCP. Keep provider-specific collection out of table rendering. [Uniswap protocol docs](https://developers.uniswap.org/docs/protocols/v4/overview) · [Solana public RPC](https://solana.com/developers/docs/references/clusters)

Use network namespace, network ID and contract or mint as the token identity. A pool adds its canonical venue-specific address and quote asset. Match tickers for search only. Keep EVM address normalization and case-sensitive mint identity separate. Persist raw series in their native quote assets. Sort aggregated volume, depth and valuation across networks only with compatible coverage and timestamped conversion. Keep partial metrics visible with their denominators and withhold cross-network ranks when inputs are incomparable.

## Evidence presentation

- Lead with the signal and the token name, symbol and pool. Show observed price and activity inside the dossier. Use the chain-qualified contract as authoritative identity. Tokens with the same symbol remain separate. Contract lookup exposes address-only records in research.
- Use the token detail as a dossier. Show an observation chart, a concise view of trading activity, market and coverage context, and a way to inspect the underlying receipts. Add descriptions or project links when there is an attributable source with suitable reuse rights. Mark creator statements as claims and keep external strings inert.
- Report capitalization as price × verified circulating supply. With only total supply, report price × total supply as a fully diluted estimate. Keep each price, supply, quote currency and timestamp independently attributable. Amounts derived from different quote assets are incomparable without a time-aligned reference.
- Show verified per-pool observations and, when collected, separate buy and sell quotes at a named size. A v4 pool manager's aggregate holdings cannot establish one pool's reserves or an executable exit. Flag unknown depth and unsupported markets.
- Use verifiable launches and observed pool flow as inputs. Add buyer accumulation when economic attribution and historical outcomes support the research rules below.

## Coverage and evidence

The covered-pool adapter verifies the pool on its native chain. Ethereum and Robinhood Chain use finalized ERC-20 and factory reads plus up to ten recent decoded swap events from a bounded block range. Solana verifies the PumpSwap program, pool and vault accounts at a finalized slot and reads up to six transaction receipts from eight recent pool signatures. The EVM mark uses finalized Uniswap pool state. The PumpSwap mark uses the effective quote reserve, including the pool's signed virtual adjustment, divided by the base reserve. Each snapshot includes native units, observation and retrieval times, and explorer links. Pool balances, reserves and vault balances have different meanings. The swap sample provides individual observations. Rolling volume, executable liquidity and cross-network ranks require additional evidence. [PumpSwap effective quote reserves](https://github.com/pump-fun/pump-public-docs/blob/main/docs/NEGATIVE_VIRTUAL_QUOTE_RESERVES.md)

Token names, tickers and total supply come from the ERC-20 contract or Solana mint and matching Metaplex account. The curated market adapters expose a chain-stored metadata URI as a pointer. For verified Pons v3 launches, the same scheduled ERC-20 read captures creator-supplied project links and IPFS logo references. The browser can load logos from a fixed public IPFS gateway and uses a monogram if the asset is unavailable. The research read includes the safe block and source for these fields. [Uniswap v2 pair interface](https://github.com/Uniswap/v2-core/blob/master/contracts/interfaces/IUniswapV2Pair.sol) · [Metaplex metadata on Solana](https://solana.com/developers/docs/tokens/metaplex) · [Pons logo and socials fields](https://docs.ponsfamily.com/launch-api/launching)

The recent swaps table shows the verified time, direction, pool-side token and quote amounts, derived mark and receipt. Pons charges hook fees outside the pool math. Use the retained deltas for pool-side observations. Wallet-level costs and beneficiaries require transfer reconciliation. For AMM pools, open order book depth has no equivalent. A two-sided quote at a stated size can measure executable pool depth. [Pons swap fees and amounts](https://docs.ponsfamily.com/v3/trading)

On an Ethereum or Solana RPC availability error, the collector can retry once with a second public provider. It repeats chain, pool and finality checks and credits the provider that supplied the snapshot.

Start with finalized current Pons v3 launches and verified same-transaction Uniswap v4 pool mapping. Preserve launch submitter, token and quote contract, pool ID and hook. A launch submitter, actual creator and fee recipient can differ. Legacy Pons deployments and independent pools remain separately scoped. [Pons launch records](https://docs.ponsfamily.com/v3/reading-state)

Use bounded, scheduled public Robinhood RPC requests with a fallback only after validating chain and canonical anchor. Serve retained reads to both surfaces. Record the chain, block/hash, source, first receipt, coverage intervals, observed head, finality and lag. Mark late profile observations with the block where they were actually read. Retain immutable raw identity `chainId:blockHash:txHash:logIndex` and a logical action identity for retry deduplication. Commit new read models and replay entries with their checkpoints. Invalidate orphaned evidence and keep corrections replayable.

The activity baseline covers a bounded set of eligible native ETH pools. Pool-side flow is the signed ETH-side swap delta, with explicit excluded flows and coverage bounds. A short sample can still be useful if labeled partial. A receipt verifies the swap, while a routed account or transaction sender can differ from the economic beneficiary. Measure window completeness and head lag independently. The next collection step is bounded incremental scans per pool with replayable raw evidence, including verified no-trade ranges.

Pons documents project fields in its creator form. Its public launch API covers a subset of launches and metadata. [Pons launch API](https://docs.ponsfamily.com/launch-api/reference)

## Trending benchmark

DEX Screener ranks pairs using market activity, on-platform engagement, and token information and security signals. Paid Boosts multiply the score. The weights and historical score contributions are private. The public pair API returns reported price, volume, liquidity, transaction counts, and active Boosts when available. Treat these as optional comparison observations. [Trending methodology](https://docs.dexscreener.com/trending) · [Boosting](https://docs.dexscreener.com/boosting) · [Public pair API](https://docs.dexscreener.com/api/reference)

The Robinhood comparison includes mature Uniswap v3 pairs, v4 pools and other venues, with multiple pools for the same contract. Terminal presents one signal per chain and token contract and names the pool where it was observed. Keep each pool’s quote asset, market mark, and coverage separate in research. [TENDIES/WETH](https://dexscreener.com/robinhood/0x237609918f330add285b8bc5f8f2922283d1c4c5) · [AI/USDG](https://dexscreener.com/robinhood/0x7aebd80541bfaaf23dbb6e99ce13d4d31c1a84c91414f971eadbff7db5f85995) · [AI/WETH](https://dexscreener.com/robinhood/0x1e49a549e9fbbc09e95f7126dce2071511868ade)

Test three complete, nonoverlapping 25-minute windows for the same pool and quote asset. Apply the current minimum of two counted buys and 0.001 ETH net buying to each of the two most recent windows. Compare their mean gross flow to the older window. Test 1.5× the prior flow when the baseline is positive. Label a verified zero baseline as first activity and withhold the comparison when coverage is missing. These are experiment settings. Quiet prior onchain activity is a measurable baseline. Audience attention needs its own evidence.

Compare the rule against launch recency, absolute volume and the current signal at the same publication count. Evaluate each candidate at its first observation time and compare smaller quiet pools and established pools with comparable age and coverage. Include false positives, lead time, 1h and 6h markouts, missing follow-up prices and executable quotes, and public RPC calls per covered pool. Let measured quality and usable coverage inform the shortlist size.

Use the incremental Tendies candle collector as a reference for coverage and reuse the Markets chart. Publish comparable 5m or 1h price and volume only where the pool’s starting mark and scan bounds support the window. Chart retained marks with their actual timestamps when coverage is partial. Quote executable depth at a stated size on a verified route. Uniswap v4 exposes active liquidity per pool, which has different units from USD TVL. [Tendies candle collector](../src/events/tendies-candles.js) · [Uniswap v4 StateView](https://developers.uniswap.org/docs/protocols/v4/guides/state-view)

## Wallet attribution and evaluation

1. Reconcile a routed buy and sell to actual beneficiary token and quote movements. Isolate hooks, taxes, liquidity changes, protocol buybacks, creator activity and plain transfers. Keep unknown attribution and excluded volumes visible. A router, common exchange funder or launch submitter alone does not identify a beneficial wallet. [Pons swap economics](https://docs.ponsfamily.com/v3/trading)
2. Estimate one first eligible attributed entry per wallet and token using only information known then. Use a 30-day research lookback, at least ten completed distinct outcomes and at least five primary successes. The experimental qualification threshold is a Wilson lower bound of 0.25 on the success rate. Separate measured, illiquid and missing outcomes. Exclude the candidate token and future observations from the wallet score used on a candidate.
3. Compare covered 5m, 15m, 1h, 6h and 24h flow windows where measurable. A Trending baseline can compare adjacent 15-minute volumes. Treat a zero prior denominator as new activity. Track returning buyers, related clusters and exclusions separately. A starting convergence hypothesis is three distinct qualified clusters with positive aggregate buy flow in 25 minutes. Collapse well-supported related accounts and mark uncertain links. Test proposed noise floors of $25 per cluster and $100 combined only with verified conversions.
4. Publish immutable candidate episodes with first detection time, method version, feature values, qualifying transactions, price/depth basis and gaps. Preserve revisions and later outcomes separately. A fading signal is an observation, independent of any execution decision.
5. Evaluate time-ordered holdouts on the same eligible universe for new launches, volume acceleration, ordinary net buying and qualified convergence. The primary definition is a +25% six-hour markout, with 1h and 24h secondary horizons. Report lead time, downside, false positives, sample counts and missing or illiquid marks, including inactive tokens. Separately test a delayed $100 execution-feasibility probe when the evidence supports it. Publish the result even if a simple baseline wins.

## Browser and MCP

Browser reads and [research MCP](MCP.md#alpha-launch-pilot) use the same retained rows. Read the covered pools via `GET /api/alpha/markets` and `get_alpha_markets`, optionally scoped to a market ID. Link to an individual pool with `/alpha?pool=<id>`. The scheduled collector attempts a refresh every five minutes per pool. An outage can leave the last successful state and timestamps visible as stale. A curated pool response contains the latest retained snapshot per pool and its bounded swap sample. The Robinhood Chain launch and correction stream has its own ordered replay cursor and subscription wake-up.

Alpha can pass an asset and pool ID plus the exact observation or evidence revision and cursor to Trade. The execution service verifies route eligibility and independently fetches any quote. Discovered tokens do not automatically enter the trading catalog.

Test metadata failures, missing prices and nullable cap, revisions, same-symbol contracts, bounded collection, lag, reorg, reconnect and browser/MCP parity. Verify visual states on narrow screens and both themes. Measure public RPC requests per successful collection and actual rankable coverage before expanding.
