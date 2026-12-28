# Trade workspace

**First release** — Add a **Trade** tab beside Markets and Alpha for a paper buy and sell of one Robinhood Stock Token on Robinhood Chain. The first candidate is the issuer-listed NVIDIA token against USDG on chain `4663`. Use a deterministic fixture for the first walkthrough, then verify both contracts and measure real routes at the same size. The walkthrough uses 100 USDG as a test amount and labels it in USDG. Solana is v2. [Robinhood network configuration](https://docs.robinhood.com/chain/connecting/) · [Token contracts](https://docs.robinhood.com/chain/contracts/)

Trade is a post-MVP destination for the operator. Use a separate execution service for browser and agent calls when the shared paper service is ready. Terminal’s existing `/mcp` serves research. The hosted prototype and development build run the walkthrough with simulated balances and trades stored in each browser. Treat a hosted account ledger and every live capability as separate release decisions.

## Trade tab

Open Trade from the header with a **Paper trading** label visible throughout the flow. Reuse the Terminal shell, theme and focus styles. Keep Markets and Alpha selections when switching views.

| Surface | First release |
| --- | --- |
| Pair and context | Show Robinhood Chain, the issuer and the NVDA token / USDG pair. Link to the underlying NVIDIA instrument in Markets. Show the underlying reference price, its observation time and market session separately from the swap quote. |
| Swap ticket | Choose **Buy** or **Sell**, enter the exact input and request **Preview swap**. Show the pay and receive assets, expected output, minimum output when applicable, quoted venue, fees, estimated network cost, price impact and expiry. Invalidate the preview when the amount or direction changes or the quote expires. |
| Review | Use **Place paper trade** on a valid preview. Show the result and updated balances. Explain expired quotes, missing routes, insufficient balance and service outages in the ticket. For a paper buy, require a fresh exit preview for the expected token quantity and show the estimated round-trip cost. |
| Positions and activity | Show simulated balances, open token quantity, completed paper trades and rejected attempts. Show estimated sale proceeds only when a current exit quote is available. On mobile, stack context, ticket and activity in that order. |

The first walkthrough is **preview 100 USDG → place paper buy → preview sale of the acquired token quantity → place paper sell → inspect both receipts and resulting USDG balance**. Show simulated costs and persist the ledger across reloads. Use one fixture clock and include a missing exit and expired quote in the walkthrough.

## Observed ANT paper route

`/trade/ANT` previews the issuer ANT token against USDG through the verified Robinhood Chain Uniswap v3 pool and records paper fills in a browser ledger. The prior NVIDIA fixture remains at `/trade/NVDA`. Markets can show the listed share or Hyperliquid `xyz:ANT` perpetual as research context. The swap uses the pool's own price and liquidity. Each quote pins the block hash, validates the factory pool and token decimals, and records its expiry. The buy requires an exit preview. Selling the paper position requests a new quote for the actual token amount.

The initial accepted paper round trip bought **0.646117707790169814 ANT** for **100 USDG** at block [148544300](https://robinhoodchain.blockscout.com/block/0x62b9f1e414ff05ccc6a8eecc5409487970311860edfeef3c7a785a015da73b93) and sold that amount for **99.895967 USDG** on a new quote at block [148544317](https://robinhoodchain.blockscout.com/block/0x94a288e6162c0fef8ea1a35b68b06a0d04d014f00722bd1591833f3ee5ca3fcf). The paper balance moved from **1,000** to **999.895967 USDG** and returned to **0 ANT**. The **0.104033 USDG** difference reflects pool fees and the quoted pool prices. Gas is excluded. The Quoter estimates pool gas units, while an actual router transaction would also need allowance and transfer checks and could incur different fees. The paper buy and sell read unchanged public chain state. Both receipts are paper records. [Uniswap chain 4663 deployments](https://github.com/Uniswap/contracts/blob/main/deployments/4663.md) · [Robinhood token contracts](https://docs.robinhood.com/chain/contracts/)

The [read-only quote endpoint](../src/trade/robinhood-ant.js) accepts exact input for this single allowlisted pair. Owner authentication, a server-side paper ledger, agent order permissions and wallet signing remain separate milestones. The jurisdiction and issuer eligibility checks belong to the live pilot.

## Build order and acceptance

| Step | Deliverable | Done when |
| --- | --- | --- |
| 1 · Fixture Trade tab | Add the header entry in `src/overview/main.tsx` and a dedicated Trade component. Keep quote and ledger logic in a shared module. Use a local paper store behind that interface. | A reviewer can complete the walkthrough at desktop and phone widths using keyboard controls and either color scheme. Reload restores simulated balances and activity. An expired quote, a missing exit or repeated confirmation cannot create an extra fill. |
| 2 · Chain and quote adapter | Resolve the pair through issuer sources, check chain and token decimals through RPC, and capture two-way routes. Start with the 0x RWA price endpoint, subject to provider access. Record the source block, venue, quote inputs, response and timestamps for replay. | Capture or explicitly record unavailable entry and exit routes during regular market hours and a closed session. Measure the 100 USDG test and a larger configured size, then requote after a representative agent delay. Report route availability and all-in round-trip cost. A routing gap stays visible and blocks the buy. |
| 3 · Owner paper service and MCP | Put the paper ledger in a SQLite-backed Durable Object per account. Route the browser and an authenticated execution MCP server to one implementation. Retain quote snapshots, intent IDs, fills and any linked research event IDs. | The browser and a separate MCP client see the same intent, fill and balance records. Replayed requests and worker restarts produce one ledger update. Tests cover expired quotes, insufficient funds, provider errors and access to another account’s records. |
| 4 · Agent paper loop | Wake an agent Durable Object from retained events or an alarm. Persist its event cursor and a stable decision ID. Begin with a known filing replay and then run forward on unseen observations. | A replayed filing gives one decision and one paper intent at most. A restart reproduces which evidence and quotes the agent used. The run reports abstentions, rejected and missed fills, fees and slippage, net returns and drawdown against the baseline in the [trading review](TRADING-REVIEW.md). |
| 5 · Owner-signed live pilot | Fund a dedicated user-controlled wallet and require the user to sign each verified swap in that wallet. Capture receipts and finality. | Verify eligibility and venue terms, then demonstrate a single approved entry and exit, rejection after expiry or pause, and recovery from an uncertain submission. The user can revoke any allowance and move funds using their wallet with Terminal offline. |

Review the Trade walkthrough before connecting providers. For a future 0x comparison, record RWA access approval, rate limits and exact pair coverage. The first observed paper route uses Uniswap v3 QuoterV2. A later live pilot requires a firm quote for the specific taker. Track whether a paper fill used a synthetic fixture or a captured observation. Record assumptions and fees once, including when the route already reflects a fee. [0x RWA guide](https://docs.0x.org/rwa/rwa/guides/quickstart) · [0x supported chains](https://docs.0x.org/docs/introduction/supported-chains) · [Robinhood asset metadata](https://docs.robinhood.com/chain/stock-token-apis/)

The paper walkthrough is available on the hosted Terminal and in development. Its regular fixture buys 0.70091936 NVDA with 100 USDG, then sells the full position for 99.073231 USDG. The final simulated cash balance is 999.073231 USDG and both network fees are accounted for in the ETH balance. Use the fixture controls to test an expired preview or a missing exit.

## Reconcile the first full lifecycle

Use one retained NVIDIA filing and one verified NVDA-token/USDG pair on Robinhood Chain. Keep the first run in paper mode. The walkthrough should prove that a decision and its outcome can be reconstructed from evidence available at the time. A single successful run leaves the strategy's edge unmeasured.

| Stage | Record and verify |
| --- | --- |
| Observe | Source filing ID and revision, publication and first receipt times, replay cursor, and the equity and benchmark versions available at receipt. Preserve gaps and late amendments. |
| Decide | Strategy version, evidence cutoff, proposed order size and a stable decision ID. Record the reason for entry or abstention. A filing alone does not determine direction. |
| Quote | Verified contracts and share multiplier, exact input, venue, two-way output, costs, source block and expiry. Capture the quote actually available after the decision. Abstain if the exit is missing, the quotes are stale or the estimated costs exceed the strategy's limit. |
| Fill and exit | Link the paper entry and exit to their own timestamped quotes and the decision. Apply the predeclared exit rule. Keep delayed, missed, rejected and incomplete exits visible. Reconcile token, USDG and ETH balances, and account for fees once. |
| Recover and evaluate | Reconnect after a duplicate or restart and confirm both the decision and ledger updates are idempotent. Compare the outcome to cash and passive exposure on matched timestamps, with net return, drawdown, costs and abstentions. |

Before collecting performance results, choose which filing categories qualify, what market response would support the entry, and how long the signal stays eligible. Also choose the position and loss limits, holding period, exit rule, and benchmark. Treat after-hours token movement and divergence from the last stock close as research inputs. Test quote availability and trading costs during open and closed sessions before picking those limits. Use the recorded filing for the replay drill, then freeze the strategy and evaluate forward on unseen filings. Apply the same lifecycle later to Alpha candidates while evaluating wallet convergence against the onchain baselines. [Trading readiness review](TRADING-REVIEW.md) · [Alpha research](ALPHA-RESEARCH.md)

## Shared execution contract

Use exact-input swaps first. Represent amounts as integer strings in token base units. Identify each asset by network and contract, with a link to the issuer and underlying security. Record the share multiplier and when it was effective. Keep the quote currency, ETH network fees and any USD estimate separately attributed. Use UTC Unix milliseconds for application timestamps and preserve block or slot identifiers alongside them.

| Paper operation | Request and result |
| --- | --- |
| `quote_swap` | Pair, direction and exact input. Returns a quote ID, input, expected output, minimum output when available, fees with units, venue, source, observation and expiry timestamps, and an exit preview for buys. Distinguish fixture quotes from observed indicative prices. |
| `submit_paper_swap` | Quote ID and idempotency key. Returns a stable intent ID and simulated fill or structured rejection. Scope the key to the account, reject reuse with a different request, and consume the quote once. Commit the intent, fill and balances together. |
| `get_positions` | Simulated cash and token quantities, with estimate provenance when present. |
| `get_trade_status` / `list_trades` | Account-scoped status by intent ID and paginated activity. Include amounts, costs, quote and evidence IDs and recorded timestamps. |

Use explicit errors for quote unavailable, exit unavailable, quote expired, insufficient balance, invalid pair and duplicate request conflicts. Return the original intent on an identical retry. Authorize every browser and MCP call against the same account. Authenticate hosted agents independently from people and give the paper credential paper permissions. For agents hosted on Cloudflare, use a private service binding and resolve the agent grant at the execution service. Use audience-bound MCP authorization for external clients. Apply the repository’s `cf` and `cloudflare.config.ts` workflow. [Cloudflare service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/) · [Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) · [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)

## Live release gate

The owner-signed pilot requires an explicit release decision. Verify investor and venue eligibility for the named product. Robinhood’s current stock-token terms restrict offers, sales and delivery in the United States and to U.S. persons. Keep paper mode available when live eligibility cannot be established. [Robinhood Stock Token terms and eligibility](https://robinhood.com/int/en/crypto/wallet/stock-tokens/)

Use a fresh, wallet-specific firm quote. The executor validates the chain, exact token pair, recipient, approved router and spender, input, minimum output, gas budget, allowance and expiry. Require a route that enforces minimum output and a transaction deadline onchain. Simulate and inspect the exact transaction before presenting it to the user. Require a new review when any approved term changes. Treat an exact or bounded allowance as its own approval. Keep token approval targets distinct from swap entry points. [0x contract and allowance rules](https://docs.0x.org/docs/core-concepts/contracts)

Persist the intent before requesting a signature. Track submitted, confirmed, finalized, reverted and unknown outcomes, with receipts and chain evidence. Reconcile an unknown transaction by wallet, nonce and hash before allowing a replacement. A pause stops new requests for approval while pending attempts continue to reconcile. Test a wrong-chain wallet, changed quote, failed simulation, duplicate submission, expired quote and provider outage. [Robinhood transaction finality](https://docs.robinhood.com/chain/transaction-finality/)

Evaluate unattended live delegation after the owner-signed pilot. Require expiring and revocable authority, a dedicated funded wallet, onchain swap restrictions, spend and exposure limits, a pause and a recovery drill. Review measured paper results and legal obligations before allowing enrolled users to trade. Solana, memecoin execution, wallet provisioning and public enrollment are separate milestones.
