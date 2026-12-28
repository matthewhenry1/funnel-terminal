# Alpha discovery across networks

Alpha is a research canvas. Help someone spot an unusual change, learn what a token represents, and inspect the evidence before making a judgment. A useful observation can warrant research even when it lacks enough history to rank. Start with zero incremental data cost and measure where the public chain data stops being sufficient.

## Discovery table

Use one table across networks. Open token research from its row and preserve the table's filters, sort and page on return. Network and execution venue belong to each market, with launch protocol, pair identity and source coverage in the detail. New lists launches. Pool activity compares observed swaps within the covered window.

The cross-chain design preview uses independent simulated figures and familiar markets, including PEPE on Ethereum and TROLL on Solana. Filter by network, search and minimum liquidity. Choose the 5m, 1h, 6h or 24h window for change, swaps and volume. Price, liquidity, market cap and FDV have separate columns and timestamped live inputs when available. The preview stays clearly labeled and separate from live evidence and rankings. On small screens keep token, network, change and volume easy to scan and expose other observations in detail. [DEX Screener market table](https://dexscreener.com/) · [PEPE on Ethereum](https://dexscreener.com/ethereum/0x6982508145454ce325ddbe47a25d4ec3d2311933) · [TROLL on Solana](https://dexscreener.com/solana/4w2cysotX6czaUGmmWg13hDpY4QEMG2CzeKYEQyK9Ama)

## Network rollout

| Network | Initial live scope |
| --- | --- |
| Robinhood Chain | Current Pons launch collector and verified Uniswap v4 pool activity. Preserve existing token links and stored observations. |
| Ethereum mainnet | Pilot a curated set of verified Uniswap pools, starting with named markets such as PEPE/WETH. Test bounded EVM log collection and replay before scanning factories more widely. |
| Solana | Pilot verified mints and pools such as TROLL/SOL. Validate program-specific swap and balance decoding, commitment and historical limits. Track the pool and mint separately. |
| Base and Arbitrum | Extend the EVM collector for a verified venue on each network. Check deployment addresses and fee and finality assumptions independently. |
| BNB Chain and other networks | Expand based on covered relevant markets, reliable collection and comparable data within the budget. |

Start with curated pools and public RPC. Add an adapter only after measuring lag, bounded backfill, identifiable gaps, request budgets and availability in the browser and MCP. Make the live network selector reflect verified coverage. Keep provider-specific collection out of table rendering. [Uniswap protocol docs](https://developers.uniswap.org/docs/protocols/v4/overview) · [Solana public RPC](https://solana.com/developers/docs/references/clusters)

Use network namespace, network ID and contract or mint as the token identity. A pool adds its canonical venue-specific address and quote asset. Match tickers for search only. Keep EVM address normalization and case-sensitive mint identity separate. Persist raw series in their native quote assets. Sort aggregated volume, depth and valuation across networks only with compatible coverage and timestamped conversion. Keep partial metrics visible with their denominators and withhold cross-network ranks when inputs are incomparable.

## Evidence presentation

- Lead discovery with token name, symbol, age, supported pool, price and recent activity where observed. Use the chain-qualified contract as authoritative identity. Tokens with the same symbol remain separate. The default directory requires a name or ticker. Contract lookup still exposes address-only records.
- Use the token detail as a dossier. Show an observation chart, a concise view of trading activity, market and coverage context, and a way to inspect the underlying receipts. Add descriptions or project links when there is an attributable source with suitable reuse rights. Mark creator statements as claims and keep external strings inert.
- Report capitalization as price × verified circulating supply. With only total supply, report price × total supply as a fully diluted estimate. Keep each price, supply, quote currency and timestamp independently attributable. Amounts derived from different quote assets are incomparable without a time-aligned reference.
- Show verified per-pool observations and, when collected, separate buy and sell quotes at a named size. A v4 pool manager's aggregate holdings cannot establish one pool's reserves or an executable exit. Flag unknown depth and unsupported markets.
- Use New for verifiable launches and Activity for observed pool flow. Add Trending when comparable trailing windows are complete. Add Accumulating and Wallets when economic attribution and historical outcomes support the research rules below.

## Coverage and evidence

Start with finalized current Pons v3 launches and verified same-transaction Uniswap v4 pool mapping. Preserve launch submitter, token and quote contract, pool ID and hook. A launch submitter, actual creator and fee recipient can differ. Legacy Pons deployments and independent pools remain separately scoped. [Pons launch records](https://docs.ponsfamily.com/v3/reading-state)

Use bounded, scheduled public Robinhood RPC requests with a fallback only after validating chain and canonical anchor. Serve retained reads to both surfaces. Record the chain, block/hash, source, first receipt, coverage intervals, observed head, finality and lag. Mark late profile observations with the block where they were actually read. Retain immutable raw identity `chainId:blockHash:txHash:logIndex` and a logical action identity for retry deduplication. Commit new read models and replay entries with their checkpoints. Invalidate orphaned evidence and keep corrections replayable.

The activity baseline covers a bounded set of eligible native ETH pools. Pool-side flow is the signed ETH-side swap delta, with explicit excluded flows and coverage bounds. A short sample can still be useful if labeled partial. A receipt verifies the swap, while a routed account or transaction sender can differ from the economic beneficiary. Measure window completeness and head lag independently. The next collection step is bounded incremental scans per pool with replayable raw evidence, including verified no-trade ranges.

Use DEX Screener as a discovery UX reference. Confirm terms before using its API for a competing product or exposing its records through a third-party API. Pons documents project fields in its creator form, while its public launch API covers only a subset of launches and metadata. Use verified chain name, symbol and supply first. [DEX Screener terms](https://docs.dexscreener.com/api/api-terms-and-conditions) · [Pons launch API](https://docs.ponsfamily.com/launch-api/reference)

## Wallet attribution and evaluation

1. Reconcile a routed buy and sell to actual beneficiary token and quote movements. Isolate hooks, taxes, liquidity changes, protocol buybacks, creator activity and plain transfers. Keep unknown attribution and excluded volumes visible. A router, common exchange funder or launch submitter alone does not identify a beneficial wallet. [Pons swap economics](https://docs.ponsfamily.com/v3/trading)
2. Estimate one first eligible attributed entry per wallet and token using only information known then. Use a 30-day research lookback, at least ten completed distinct outcomes and at least five primary successes. The experimental qualification threshold is a Wilson lower bound of 0.25 on the success rate. Separate measured, illiquid and missing outcomes. Exclude the candidate token and future observations from the wallet score used on a candidate.
3. Compare covered 5m, 15m, 1h, 6h and 24h flow windows where measurable. A Trending baseline can compare adjacent 15-minute volumes. Treat a zero prior denominator as new activity. Track returning buyers, related clusters and exclusions separately. A starting convergence hypothesis is three distinct qualified clusters with positive aggregate buy flow in 25 minutes. Collapse well-supported related accounts and mark uncertain links. Test proposed noise floors of $25 per cluster and $100 combined only with verified conversions.
4. Publish immutable candidate episodes with first detection time, method version, feature values, qualifying transactions, price/depth basis and gaps. Preserve revisions and later outcomes separately. A fading signal is an observation, independent of any execution decision.
5. Evaluate time-ordered holdouts on the same eligible universe for new launches, volume acceleration, ordinary net buying and qualified convergence. The primary definition is a +25% six-hour markout, with 1h and 24h secondary horizons. Report lead time, downside, false positives, sample counts and missing or illiquid marks, including inactive tokens. Separately test a delayed $100 execution-feasibility probe when the evidence supports it. Publish the result even if a simple baseline wins.

## Browser and MCP

Browser reads and [research MCP](MCP.md#alpha-launch-pilot) use the same retained rows and token IDs. A token URL can be shared independently of the list. Coverage, exclusions and observation times travel with the numbers. A read model revision identifies the result, and the ordered replay cursor identifies the launch and correction stream. A notification wakes a subscriber to replay its last cursor.

Alpha can pass an asset and pool ID plus the exact observation or evidence revision and cursor to Trade. The execution service verifies route eligibility and independently fetches any quote. Discovered tokens do not automatically enter the trading catalog.

Test metadata failures, missing prices and nullable cap, revisions, same-symbol contracts, bounded collection, lag, reorg, reconnect and browser/MCP parity. Verify visual states on narrow screens and both themes. Measure public RPC requests per successful collection and actual rankable coverage before expanding.
