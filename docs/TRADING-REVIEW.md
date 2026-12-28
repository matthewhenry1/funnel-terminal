# Could an MCP-only agent trade profitably?

**Run again** — Ask an agent to “Run the review in `docs/TRADING-REVIEW.md` against current main and production MCP. Compare with the last run and append the dated findings.”

## Standing question

Imagine you are a persistent cloud agent. Terminal MCP is your only source of market information. You can remember previous responses and submit trades through a separately authorized onchain executor. Assume no extra market data from that executor. Could you identify, enter, monitor and exit a trade with a repeatable positive return after costs and acceptable drawdown? Where would you have to abstain, and what single improvement would most change that answer?

Start with tokenized stocks on Robinhood Chain. Assess memecoins separately when reviewing that strategy. Solana is a v2 review under the [post-MVP trading sequence](PLAN.md#post-mvp-trading-sequence). Distinguish the ability to submit an order, the ability to manage a position and evidence of a profitable strategy. Keep Terminal read-only. This review authorizes research and paper tests only. Never sign or broadcast transactions.

## Review procedure

Use the [research MVP criteria](RESEARCH-MVP.md) to score evidence quality separately from trading readiness.
Use the [market data implementation checks](MARKET-DATA-IMPLEMENTATION.md#release-evidence) to record shared collection, coverage and point-in-time behavior when those changes ship.

1. Check Git status and sync main by fast-forward when safe. Read the README, project plan, agent readiness review and MCP contract. Record the commit and distinguish local changes, deployed behavior and proposals. Use repository evidence to audit the service. Only MCP-visible information counts toward the agent's decisions.
2. Discover tools at [production MCP](https://terminal.matthewhenry.dev/mcp). Repeat the baseline calls below and probe new capabilities. Record UTC time, inputs, identifiers, sources, observation and receipt times, freshness, gaps and errors. Mark inaccessible checks unverified. An unavailable feed cannot establish that nothing happened.
3. For the stock-token review, trace an NVDA filing while the stock market is closed and look for a two-way quote on the verified Robinhood Chain token. For a memecoin review, trace a newly launched token whose liquidity later falls. Treat these as hypothetical scenarios unless observed. At each step show the MCP evidence, the first missing fact and the decision it prevents. Separate reported facts from hypotheses about price moves.
4. Disconnect and resume. Can you recover the intervening events once each, including revisions and chain reorganizations? Reconstruct only what the agent could have known at decision time. Flag missing history and stale quotes.
5. Return a verdict for each chain and asset class reviewed. Rank blockers by the decision they prevent. Assign each to Terminal, the executor or the strategy evaluator. Compare with the previous run, append a short dated result and propose one measurable next test. Keep earlier failures visible. Do not expand MVP scope during review.

## Evidence required before risking capital

| Decision | What would support it |
| --- | --- |
| Identify a stock token | Verified chain and mint or contract, issuer, underlying share class, conversion ratio, holder rights, eligibility, redemption, corporate actions and market hours. Compare simultaneous token and underlying prices. A premium over Friday's close alone establishes no arbitrage. |
| Evaluate a memecoin | Verified mint or contract, pool and launch time, mint and freeze powers, transfer restrictions, holder concentration, liquidity changes, independent buyers and a simulated sale. Include failed and vanished tokens in the sample. |
| Price either trade | Timestamped buy and sell routes at the intended size, quote asset, expected output, minimum output, expiry, fees, price impact and network cost. Repeat at a larger size and after a realistic agent delay. Treat a missing exit as a blocker. |
| Manage exposure | Require the external executor to report balances, pending orders, confirmed fills, failures and finality. Enforce exposure and loss limits, duplicate protection and an emergency stop outside the model. With write-only access, an uncertain submission must halt retries until reconciled. |
| Demonstrate an edge | Predeclare the signal, sizing, exit, holding period, benchmark, sample requirement and loss budget. Run forward paper trades on unseen data. Include missed fills, failed transactions, latency, adverse execution and all fees without double counting. Report net return versus cash and a matched passive benchmark, sample size, drawdown and uncertainty. Repeat with higher costs. A successful data test alone leaves profitability unknown. |

For stock-token diligence, see the [SEC staff discussion of ownership models and third-party risk](https://www.sec.gov/newsroom/speeches-statements/corp-fin-statement-tokenized-securities-012826-statement-tokenized-securities).

## Review log

### 2026-12-28 · main `7ac3163`

The review compared Ethereum mainnet and Solana. Local main matched origin. The working tree contained separate pending changes. The following observations came from production independently of the checkout. This was a capability sample, without a reconnect drill or trading trial.

| MCP call | Observed evidence |
| --- | --- |
| `tools/list` | 12 tools. No size-specific route quote, wallet state or fill query. |
| `get_events({"ids":["NVDA"],"limit":1})` | SEC 8-K with publication and receipt times and a continuation cursor. This first page was historical. |
| `search_instruments({"query":"NVDA"})` and `get_quotes({"ids":["NVDA","SOL","ETH"]})` | Search returned the equity alone. NVDA used delayed Alpaca SIP. Neither establishes a token address or tradable token price. |
| `get_token_launches({})` and `get_token_activity({})` | Robinhood Chain launch feed disconnected. Activity accepted only TENDIES and returned partial pool data. |

**Verdict** — Abstain on both chains for both asset classes. Compared with the earlier agent readiness review, filing replay and delayed stock data improve research. Stock-token identity and target-chain launch coverage still block selection. No net edge has been measured.

**Next test** — For one independently verified NVDA-linked token on one supported target chain, record a filing receipt and the first subsequent two-way quote for a hypothetical $100 position. Replay after disconnect. Pass if the same event, token identity, time-stamped route outputs and estimated round-trip cost can be reconstructed without later data. Repeat with an expired quote and require abstention. If no verified mapping exists, record that failure first.
