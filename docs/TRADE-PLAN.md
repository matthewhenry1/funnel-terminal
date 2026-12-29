# Trade and wallet execution

Trade is a shared interface to a verified protocol route. Browser users can preview and paper trade manually. An agent can use the same operation contract through authenticated MCP. Terminal records decisions and simulated fills. Wallet keys and signing stay with external wallets or signers.

## Quote and paper execution

- The Robinhood Chain adapter pins an exact-input Uniswap v3 quote to a canonical block and verifies pool and token decimals against the configured stock-token pair. It quotes an indicative exit for a buy, and an actual paper exit needs a fresh quote for the acquired amount. Amounts are integer strings in token base units. The listed underlying, issuer token and quote asset are separately identified.
- Distinguish observed prices, deterministic fixtures and simulated fills. An observed pool quote includes its pool fee. Quoter gas units are indicative, and the observed paper fill excludes gas. Keep unavailable cost and price impact visible. An executed router transaction requires additional taker-specific checks.
- The default browser-local ledger lets anyone use the hosted and local paper prototype. A linked operator account uses one SQLite ledger for the browser and authenticated `/mcp/execution`. The account is selected by the configured bearer credential. Pair and fixture/observed namespaces carry explicit labels. See [operator setup](PERSONAL-SETUP.md#operator-paper-execution).
- Research tools stay on the public read-only `/mcp`. Both authenticated paper transports use the same exact-input contract.

| Operation | Purpose |
| --- | --- |
| `quote_swap` | Capture a quote by ticker, fixture or observed mode, direction, exact input and stable request ID. Include optional run, filing, cursor and decision references. |
| `submit_paper_swap` | Generate one simulated outcome for a quote and idempotency key. Replay the same key and input after an uncertain response. Reusing it for a different quote returns a conflict. |
| `get_positions` | Read account-scoped balances and recent activity by pair and mode. |
| `get_trade_status` | Read the recorded outcome by intent ID. |

The observed NVDA route has completed a browser paper round trip against two independently quoted blocks. A 100 USDG entry and exact-token exit returned 99.894887 USDG before gas. Those were paper records against unchanged chain state. [Entry block](https://robinhoodchain.blockscout.com/block/0xcf78e923a353591300ea6ae51f39b86b4cddc37a3700a2ec04010b58c28762c2) · [Exit block](https://robinhoodchain.blockscout.com/block/0xe2261440b831e519984b862365deb81bc524b41c7e3d57597d16e613cce4947e)

## Durable replay proof

An authorized operator can start a deterministic NVDA/USDG paper run with a retained NVDA filing cursor. A separate Durable Object takes each action via an alarm and resumes from the persisted step, stable request ID and receipt. The filing is a replay trigger. Fixture prices are independent of the filing date.

The run records filing ID and revision, decision and strategy version, captured quote and receipt IDs, source or fixture basis, and timestamps and attempts per stage. Compare entry and exit receipts and balance deltas through browser and MCP. Inject a lost acknowledgment after the executor commits, restart the agent and recover one recorded fill by retrying the same key. Treat unusable quotes and missing exits as explicit abstentions or blocked exits.

For a later forward shadow run, preserve the evidence and quotes actually available at decision time. Measure ingest-to-wake latency, quote latency and age, duplicate calls and failures, reconciliation time, fees, slippage, abstentions and missed exits. Compare net outcomes to cash and a matched passive exposure only after a strategy and exit rule are frozen. A replay proves delivery and accounting.

## External wallet boundary

- **Manual.** Use Reown AppKit with WalletConnect and Solana Wallet Standard. Simulate the exact transaction for the connected account, invalidate it on account or network changes and prompt in the external wallet. [AppKit network support](https://docs.reown.com/appkit/networks/overview)
- **Agent.** Configure the MCP URL and an existing signer. The chain-qualified wallet address is the account identity. Before connecting, the wallet-aware connector signs a single-use challenge bound to Terminal's HTTPS origin and execution endpoint. It supplies the resulting short-lived token through the MCP SDK's transport auth provider and renews it automatically with a fresh challenge. Wallet challenge handling is a feature of the connector. The app quotes and prepares the swap. The agent signs and broadcasts through its signer and returns the transaction ID for onchain verification. [Sign-In with Ethereum](https://eips.ethereum.org/EIPS/eip-4361) · [Sign-In with Solana](https://solana.com/developers/docs/frontend/messages-and-auth) · [MCP transport authentication](https://ts.sdk.modelcontextprotocol.io/v2/clients/machine-auth)
- **Signer setup.** Wallet provisioning, key storage and owner delegation to a hosted agent are a separate product. The agent uses the resulting signer through the same connection flow.
- **Pilot.** Prove one same-chain swap each on Ethereum and Solana using forks or testnets. Check automatic reconnection after a restart and session expiry, ambiguous broadcast recovery, and receipt finality. Verify issuer, participant and venue eligibility before a separate live pilot. [Robinhood disclosures](https://robinhood.com/us/en/support/articles/robinhood-chain-mainnet/)
