# Alpha review loop

Read [project plan](PLAN.md), [Alpha contract](ALPHA.md), [interface review brief](INTERFACE-PLAN.md#review-brief-from-the-interface-walkthrough), and the [source catalog](SOURCES.md). Start on the live [Alpha page](https://terminal.matthewhenry.dev/alpha) and use its browser and MCP surfaces as an independent researcher.

## The question to answer

Can I find a token in time, confirm what moved and why it matters, and demonstrate positive paper returns at a plausible size after costs? The answer must withstand point-in-time replay and forward observation. Retain the signal's first publication time, exact chain, token, pool, quote asset, source, and evidence that was available then. Measure later same-pool outcomes or a contemporaneously verified executable route. Treat unquoted, illiquid, and unobserved exits as distinct cases. Include fees, gas, slippage, decision delay, downside, and losing candidates. Compare to straightforward launch-recency, volume, and flow baselines on the same eligible universe. Report sample size, usable entry and exit coverage, and net return. Use read-only quotes, paper replay, or isolated testnet and fork execution. Live swaps, signing, and broadcasting are out of scope.

## Product compact

- The active product scope is Alpha, Trade, Portfolio, and shared search. Use Markets only for regression checks. Alpha is a way to find and investigate emerging trades. Keep exact covered pools, current discovery, independently sourced sentiment, qualifying signals, and attributable wallet activity clear. Keep a concise signal ticker close to the primary workspace. A curated or paid entry needs an explicit label.
- Use real, timestamped provider and chain data. Prefer supported APIs and publisher-native observations with a measurable reason to include them. Keep Terminal thin. Compare providers for actual network and pool coverage, update delay, free limits and credits, data quality, retention, and both display and MCP rights. Keep the browser and MCP reads on shared stored evidence. User refreshes may read the cache. Scheduled collectors own provider requests and credentials.
- Use [Fomo memecoins](https://fomo.family/crypto/memecoins) and [prices](https://fomo.family/prices) for approachable discovery, [DEX Screener](https://dexscreener.com/) for exact-pair comparison, [Jupiter Pulse](https://jup.ag/spot/top-traders) and [CoinMarketCap DexScan](https://dex.coinmarketcap.com/top-traders/all/) for wallet and market context, and [Hyperliquid](https://app.hyperliquid.xyz/trade/BTC) for fast, dense scanning. Use [Uniswap](https://app.uniswap.org/swap) as a benchmark for searching the exact TENDIES contract `0x45242320DBB855EeA8Fd36804C6487E10E97FCF9`. Use restrained glass on controls and overlays, aligned flat rows, one chart edge, native themes, and accessible keyboard and mobile interactions. Keep NFT art visible where available. Use the references to understand workflows and build Terminal's own interface.
- CoinMarketCap and CNN are source-native sentiment references. Jupiter, DexScan, Dune, and exact chain receipts answer different wallet questions. Keep verified pool flow separate from measured historical wallet performance. Avoid copied scoring, private endpoints, and redundant feeds that cannot improve a defined decision.

## Each pass

1. Open hosted Alpha and ask a concrete trade-research question. Inspect the corresponding MCP results. Record collection lag, missing fields, quote and depth availability, and where the UI obscures the answer. Start with the next question below.
2. Compare the closest primary sources and probe a representative exact pool or token. Choose a bounded improvement with a clear success condition. Record the source, contract or mint, the data provenance, and the reason for inclusion.
3. Implement the smallest complete change through the normal browser and MCP entry points. Run the relevant tests and the [Alpha probe](../scripts/probe-alpha.mjs). Review actual screen states at mobile and desktop, in light and dark modes, using keyboard navigation. Check that outages, stale observations and missing outcomes remain clear.
4. Commit each verified milestone to GitHub `main`, push, deploy the exact revision to Cloudflare through `cf` and `cloudflare.config.ts`, then repeat the hosted checks. Preserve unrelated working-tree changes. If a check fails, investigate and retry within scope. Leave the next question here and reproducible outcome evidence in [verification](VERIFICATION.md).

## Current checkpoint

CoinMarketCap covers all four exact pools when DEX Screener is throttled. The deployed fallback shares a collector between browser and MCP. Browser refreshes do not consume upstream credits. The quote pilot verified eight entry quotes on four recent signals. Three corresponding sells were unavailable. The five same-state round trips ranged from −2.35% to −9.58% before transaction gas. [Hosted checks and quote evidence](VERIFICATION.md#exact-pool-recovery-2026-12-29-1437-utc)

## Next questions

1. Can the agent verify the forward collector on the next eligible signal, including an on-time entry and a matched exit? The four point-in-time entry replays through the official public RPC were unavailable at both sizes even though earlier recent-state simulations quoted entries. Use one bounded forward paper cohort anchored to the immutable journal. Track exits at 5m, 15m, 1h, 6h and 24h. Recheck canonical hashes, track unquoted outcomes and measure router transaction costs. Compare peer liquidity and swap activity at the same time.
2. Is the selected research pool representative? Compare same-token pools by observed liquidity and recent turnover. The tracked FARTCOIN PumpSwap pool reported around $4.5K in liquidity versus about $3.9M at the observed Raydium FARTCOIN/SOL pool. Check temporally matched data and exact mint, then surface a stronger research venue as evidence while preserving the existing trade route.
