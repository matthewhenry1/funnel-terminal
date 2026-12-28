# What Alpha is meant to find

**Research question** — On Robinhood Chain, does buying by independently attributable wallets with informative prior entries identify candidates earlier or more reliably than new launches, accelerating volume or ordinary net buying?

A launch is a discovery event. Net buying is a description of what happened over a stated window. A qualified convergence signal is a hypothesis about what might happen next. Its value must be measured prospectively or on held-out history. The [Alpha implementation plan](../ALPHA-PLAN.md) defines the candidate rules and exclusions.

## What DEX Screener can contribute

DEX Screener says it builds its market data by indexing raw logs directly from the chains it tracks. Its automatic listing follows pool creation and at least one transaction. Descriptive token metadata can also come from external token lists. Its documented pair API exposes token identities, pair addresses, transaction counts, volume, reported liquidity and price changes. These are useful for finding a known token's pools and cross-checking venue and market data. The documented responses do not expose the beneficial wallet for each trade, a replayable wallet history or two-way execution at a specified size. DEX Screener's API terms also restrict direct competition. Check the terms and permitted display and MCP use before adding a product dependency. [Indexing FAQ](https://docs.dexscreener.com/) · [Token listing](https://docs.dexscreener.com/token-listing) · [Pair API](https://docs.dexscreener.com/api/reference) · [API terms](https://docs.dexscreener.com/api/api-terms-and-conditions)

On 28 December 2026, one request to the documented batch token endpoint returned a Uniswap pair for each of the four retained Alpha launches and TENDIES. Each returned 5m, 1h, 6h and 24h buy/sell count windows. Three of the four launch pairs had no reported USD liquidity. The four launch pairs were quoted in ETH or BUN, and TENDIES in WETH. This small lookup establishes coverage for those addresses at that sample time. It establishes neither completeness of the launch universe nor executable depth. [Robinhood Chain Uniswap view](https://dexscreener.com/robinhood/uniswap) · [Batch token endpoint](https://docs.dexscreener.com/api/reference)

## What Terminal should measure

| Layer | Output and evidence |
| --- | --- |
| Discovery | A verified launch or pool initialization, stable token and pool IDs, launch time and a receipt link. Keep failed or inactive launches in the research universe. |
| Ordinary accumulation | Signed token and quote flows from attributable swaps over a complete, declared window. Show buyers and sellers, asset units, excluded activity and the coverage watermark. Assess ETH, WETH and other quote assets on their verified bases. A pool worth estimate is not an executable exit. |
| Qualified convergence | At least three eligible wallet clusters buying on net in 25 minutes, under the initial Alpha policy. Qualify wallets using matured outcomes known before the signal and exclude the current token from their scoring history. Identify the receipts and reasons behind the result. |
| Evaluation | Compare qualified convergence with launches, volume acceleration and ordinary accumulation using the same eligible token universe and clock. Measure 1h, 6h and 24h markouts, time to the target, downside, missing exits and denominators. Keep execution-feasibility estimates separate and charge documented costs where the evidence supports them. |

Begin with an ordinary-accumulation baseline and inspect a routed buy and sell. If a wallet cannot be attributed, the event stays visible as excluded evidence. If a market has incomplete coverage, its ranking stays withheld and the reason stays visible. Compare the four methods on held-out history before treating a ranking as predictive. A measured edge may still be too small or illiquid to trade.
