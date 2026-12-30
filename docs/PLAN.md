# Terminal product plan

Terminal helps a reader or agent answer what just moved, what was reported, how current the evidence is, and where the instrument can trade. A reader should be able to scan the answer in five seconds. An agent should recover the available evidence after a disconnect, identify gaps and decide whether to investigate or abstain.

## Surfaces

| Area | Purpose | Next proof |
| --- | --- | --- |
| Markets and Wire | A fast cross-market overview, instrument charts and attributable reporting across Markets, Tech, World and Crypto | Recover one NVDA or AAPL filing after a disconnect and reconstruct the evidence known at receipt. Compute the later equity move relative to SPY separately. |
| Alpha | Assets lists tokens and equities in one searchable table. Wallets groups trader rankings and observed wallet activity. Paper results holds the signal outcomes. | Check new paper outcomes every 30 minutes. Verify established-pool momentum and wallet-gated new pairs against fixed controls. |
| Trade | One protocol-facing quote and execution interface for browser users and agents | Run an independent Durable Object through a retained NVDA trigger, two paper fills and a restart. Read identical receipt IDs and balances through the browser and authenticated MCP. |
| Portfolio | Finalized balances for the connected wallet across supported networks and assets | Verify account isolation, wallet changes, and partial reads against public RPC. |

The executable Trade route swaps test ETH for test USDC on Ethereum Sepolia. The browser and authenticated agent MCP use the same route gate. The simulated NVDA/USDG round trip remains available from its instrument ticket. Humans connect a wallet on Sepolia, and agents authenticate with a Sepolia signer. Verify transaction mechanics on a localhost fork before using a separately funded public test wallet. See the [execution plan](TRADE-PLAN.md#sepolia-test-route).

The [U.S. equities milestone](US-EQUITIES-MILESTONE.md) is open. The first release requires one venue-authorized buy and sell of a tokenized U.S. equity on Solana for an eligible U.S. investor, with the same wallet eligibility check in the browser and MCP.

Portfolio shows finalized balances for a configured asset list across Ethereum, Optimism, Base, Robinhood Chain and Ink for a connected EVM address. Solana shows SOL and canonical USDC. The NFT view discovers Ethereum ERC-721 and ERC-1155 holdings and checks ownership at a finalized block. Broader indexed token coverage and sourced NFT valuations remain open. See the [interface plan](INTERFACE-PLAN.md#portfolio-coverage).

The browser polish pass covers all four views. Follow the [design guide](DESIGN.md) for skeleton loading, the mobile Markets scroll, Alpha’s scanner, the swap ticket and wallet holdings.

Alpha is expanding to persistent research coverage for listed companies in the Markets watchlist. Start with the Markets overlay and the Apple rare-earth exposure case, then reuse the same evidence in Alpha and MCP. Eligible issuers can queue a one-time first draft from the profile overlay or authenticated research MCP. See the [equity profile plan](EQUITY-PROFILES.md).

Markets and Alpha share source-backed digital asset profiles with MCP. The pilot covers established assets and one bounded recent Solana mint. See the [digital asset profile contract](DIGITAL-ASSET-PROFILES.md).

## Shared contract

- Use `Instrument`, `Quote`, `Candle`, `NewsItem`, `ChainEvent` and `Watchlist` as the domain primitives. Derive rankings and dashboards from source records. One registry maps instruments to venues and feeds. Browser and MCP queries share services and return matching IDs, values, timestamps, units and coverage.
- Store timestamps as UTC Unix milliseconds. Keep source, observation time, optional publication time, receipt time, freshness (`live`, `delayed`, `daily`) and staleness. Preserve the original observation on provider failure. Label verified empty windows, missing coverage and simulations separately.
- Resolve candles only from trade-derived OHLCV with venue, interval and completion state. Keep daily macro data, oracle points, spot trades and fund marks as separate series. Support 1D, 1W and 1M where available and return actual coverage. Use completed regular-session bars for comparable equity moves.
- Keep SPX, NDX and other exact benchmarks distinct from ETFs. Show yields as percentages and yield changes in basis points. Valuation metrics disclose supply or reported basis, price source and date. Onchain asset identity uses chain and contract, and pool identity uses its venue's canonical address or ID.

## Event delivery

Collect once on a schedule, bound work and queue cold misses. Commit accepted events and read models before notifying clients. Preserve event identity, schema version, an ordered cursor and correction history. Handle duplicate delivery, partial failure, reorg and cursor expiration. Resource notifications are wake-ups. Durable clients resume from the retained cursor and resnapshot on an explicit gap.

For parity, compare a browser snapshot and MCP at the same revision. Replay a duplicate and reconnect after a later observation or correction. The two readers should converge on IDs, values, timestamps and freshness, with unrelated subscriptions quiet. See [verification](VERIFICATION.md) for the retained filing and Alpha drills.

## Coverage and sequencing

- The tracked market universe includes major equity indexes and separate SPY/QQQ ETF series, seven core US equities plus catalogued additions, gold, oil, Treasury yields, DXY, VIX, and BTC, ETH, SOL and HYPE. Exact benchmark gaps stay visible. OpenAI and Stripe use sourced private-company valuations and individually identified secondary or fund marks.
- Use the configured providers in the [source catalog](SOURCES.md). Verify actual coverage, delay, cadence, rights for browser display and MCP redistribution, and retention before activation. The [Wire registry](WIRE-SOURCES.md) covers official and discovery feeds plus direct Reuters and AP decisions. News keeps original links, publisher and source-supplied context. Discovery time does not stand in for publication.
- Retained SEC filing replay and selected point-in-time listed bars are the foundation for the first research proof. Broader market and Wire replay, verified direct breaking-news feeds and exact benchmark coverage are separate gaps.
- Keep Alpha on a zero incremental data-cost path. Research coverage starts with Robinhood Chain, with Ethereum mainnet and Solana as the next candidates. Alpha links Ethereum wallet research and shows source-ranked Solana research while independently verified rolling wallet qualification is evaluated. Add further networks through verified adapters and a shared identity and window contract. Measure calls, coverage and lag before expanding. Prefer free scheduled collection and bound storage and RPC budgets. Paid market or publisher feeds require a separate scope and rights decision. The existing budget ceiling is $20 per month for paid data and infrastructure combined.
- Research additional Alpha strategies with bounded data. Activate a strategy only when its evidence, exact-market coverage and paper workflow are reproducible. Defer general screening, expansion beyond the bounded trader cohorts, prediction markets and bridging.

## Active references

| Document | Owns |
| --- | --- |
| [Interface plan](INTERFACE-PLAN.md) | Shared Markets components and rollout across Alpha, Trade and Portfolio |
| [Design](DESIGN.md) | Shared visual language, tab layouts, interaction and accessibility |
| [Alpha](ALPHA.md) | Research scope, onchain discovery, collection order, attribution and evaluation |
| [Digital asset profiles](DIGITAL-ASSET-PROFILES.md) | Dossiers, source provenance, bounded collection, and revision replay |
| [Equity profiles](EQUITY-PROFILES.md) | Watchlist company coverage, sourcing, exposure evidence and event replay |
| [Alpha strategies](ALPHA-STRATEGIES.md) | Research hypotheses, coin identification, source choices and the proposed strategy read model |
| [Alpha review loop](ALPHA-REVIEW.md) | User intent, reference products, paper-profitability criteria and milestone release checks |
| [Trade](TRADE-PLAN.md) | Quote, paper execution, audit and external-wallet boundaries |
| [U.S. equities milestone](US-EQUITIES-MILESTONE.md) | Investor eligibility, venue evidence, and release criteria |
| [MCP](MCP.md) | Public research tools, resources, subscriptions and replay |
| [Sources](SOURCES.md) and [Wire](WIRE-SOURCES.md) | Provider mapping, rights and current coverage gaps |
| [Verification](VERIFICATION.md) | Reproducible checks and release evidence |
| [Architecture limits](ARCHITECTURE-LIMITS.md) | Cloudflare limits, storage boundaries, budgets and incident evidence |
| [Setup](PERSONAL-SETUP.md) | Local configuration and secrets |
