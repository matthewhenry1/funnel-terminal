# Trade and wallet execution

Trade is a shared interface to verified protocol routes. The Robinhood Chain workspace records simulated fills. The onchain workspace prepares unsigned Ethereum and Solana swaps and records independently verified receipts. Wallet keys and signing stay with external wallets or signers.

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

- **Manual.** Open Trade to choose a swap route and use the shared Connect picker for an existing wallet. Open a supported equity from Markets to reach its labeled paper ticket. WalletConnect QR sessions use the Universal Provider when the deployment has a public relay project ID. The app simulates the exact transaction for the connected account, invalidates it when the wallet, account or network changes, and asks the external wallet to sign. [Ethereum wallet discovery](https://eips.ethereum.org/EIPS/eip-6963) · [Solana Wallet Standard](https://github.com/anza-xyz/wallet-standard) · [WalletConnect](https://docs.reown.com/cloud/relay)
- **Agent.** Configure the MCP URL and an existing signer. The chain-qualified wallet address is the account identity. Before connecting, the wallet-aware connector signs a single-use challenge bound to Terminal's HTTPS origin and execution endpoint. It supplies the resulting short-lived token through the MCP SDK's transport auth provider and renews it automatically with a fresh challenge. Wallet challenge handling is a feature of the connector. The app quotes and prepares the swap. The agent signs and broadcasts through its signer and returns the transaction ID for onchain verification. [Sign-In with Ethereum](https://eips.ethereum.org/EIPS/eip-4361) · [Sign-In with Solana](https://solana.com/developers/docs/frontend/messages-and-auth) · [MCP transport authentication](https://ts.sdk.modelcontextprotocol.io/v2/clients/machine-auth)
- **Signer setup.** Wallet provisioning, key storage and owner delegation to a hosted agent are a separate product. The agent uses the resulting signer through the same connection flow.
- **Routes.** The browser and agent can quote and prepare only Sepolia ETH → USDC. The intent store applies the same restriction before it looks up or prepares an intent. Retained receipt lookups can still reconcile earlier transactions with the account and network that submitted them. Mainnet adapters remain available for isolated adapter tests and receipt verification. Alpha research and the paper ledger are separate services.

### Sepolia test route

The swap ticket uses Uniswap V2 Router02, the canonical WETH/test-USDC pair and Circle’s Sepolia USDC. Terminal checks chain ID 11155111, the router’s factory and WETH, the factory’s pair, token ordering and decimals on one canonical block. It simulates the unsigned swap for the wallet before handing it to the signer. A matching finalized receipt and amount received establish settlement. Use test ETH for input and gas when exercising the public network. [Uniswap V2 deployments](https://developers.uniswap.org/docs/protocols/v2/deployments) · [Circle USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) · [Sepolia faucets](https://ethereum.org/developers/docs/networks/#sepolia)

### Full execution test on a local fork

With Foundry Anvil and Node 22 installed, run `node scripts/probe-sepolia-swap.mjs`. Pass the reported Sepolia block number as the first argument for a replay, or use `ANVIL_BIN` to select a local Anvil binary. The runner pins the block, starts an Anvil node on loopback with zero unlocked accounts, generates a fresh in-memory key and credits test ETH within the fork. The Worker uses in-memory auth and intent SQLite objects. The agent signs the Sepolia challenge, lists its one route, quotes 0.001 ETH, prepares and validates the exact unsigned swap, signs locally, and submits to the fork. It mines locally, verifies the receipt through MCP, and matches the received amount to the test wallet’s token balance change. The runner prints the block, public wallet address, amounts, gas and local transaction ID. It exits without persisting a signing key. [Anvil fork testing](https://www.getfoundry.sh/anvil/index.html) · [Viem contract simulation](https://viem.sh/docs/contract/simulateContract)

Use this test to exercise real router and receipt mechanics and the agent’s signing boundary. Use the paper ledger for simulated positions and journaled outcomes. Keep fork receipts separate from paper returns. For a public Sepolia smoke test, use a separately generated, test-only wallet in an external signer and fund its public address through a faucet. Pass the agent a signing interface. Keep the key in that signer and validate the chain, router, calldata, amount, recipient and expiry before signing. [Sepolia application testing](https://ethereum.org/developers/docs/networks/#sepolia)

### Wallet picker

The top-right **Connect** button opens a wallet picker across the app. Show Robinhood Wallet, Coinbase Wallet (formerly Base App), MetaMask and Phantom, with connection options based on each detected provider. Open MetaMask or Phantom through their documented mobile links where available. Use WalletConnect for phone pairing. Once connected, the header shows the shortened address and opens wallet management. Trade shares the session and clears prepared quotes on account, chain or wallet changes.

The picker uses the installed Ethereum and Solana wallet standards and loads the relay adapter when the user chooses phone pairing. Wallet compatibility depends on the selected network and the provider capabilities on that device. [MetaMask mobile links](https://docs.metamask.com/metamask-connect/evm/guides/metamask-exclusive/use-deeplinks/) · [Phantom mobile links](https://docs.phantom.com/phantom-deeplinks/deeplinks-ios-and-android) · [Relay setup](PERSONAL-SETUP.md#walletconnect-relay)

### Agent tools

Connect to `/mcp/trade` with [`connectWalletMcpTrade`](../src/trade/wallet-mcp-client.js). Provide `serverUrl` and a signer with `chain: "ethereum"`, `network: "eip155:11155111"`, `address` and `signMessage`. The signer returns an Ethereum message signature as hex. It refreshes the execution session as needed. The browser uses the same service through `/api/trade/onchain`.

| Tool | Purpose |
| --- | --- |
| `list_trade_routes` | List supported chains, input limits and asset decimals. |
| `quote_swap` | Get an exact-input quote, minimum output and expiry. |
| `prepare_swap` | Bind the quoted terms to the wallet and return a simulated, unsigned transaction and an intent ID. |
| `get_swap_status` | Verify a transaction ID against that intent and report finality and output. |

Amounts are integer strings in token base units. Set `slippageBps` to an integer from 1 through 100. The unsigned Sepolia transaction carries chain ID 11155111 and an Ethereum `value` as a hexadecimal JSON-RPC quantity. The connector's `runWalletMcpSwap` helper takes an external `signAndBroadcast` callback and a durable `record` callback. Persist the signed transaction ID before submitting when the signer allows it. On an uncertain response, query that intent and transaction ID before signing a replacement.

### Earlier adapter verification

Earlier localhost forks verified 0.001 ETH into 1.568952 USDC on Anvil and 0.001 SOL into 0.059799 USDC on Surfpool using temporary wallets and the app’s receipt verifiers.

## Tokenized equities on Solana

Track the current status, outstanding evidence, and release checklist in the [U.S. equities milestone](US-EQUITIES-MILESTONE.md).

### Execution and venue research

Terminal is a thin MCP and browser interface over an existing venue. The venue owns the quote, permission rules, execution and settlement. The wallet owner or their agent chooses the instrument, side and size. Terminal checks eligibility, passes through venue quotes and unsigned transactions, and verifies receipts. The external wallet controls the keys, signs and submits. Assets stay in the wallet or move through the venue's settlement path.

Use the existing wallet connection for both the browser and autonomous MCP. The investor completes required onboarding with the issuer or venue and registers the exact wallet the signer will use. The provider owns onboarding records and any required consent. Terminal uses the wallet address as the account identity. The target workflow is unattended buy and sell for a venue-authorized signer without a Terminal account.

At quote and preparation, check current eligibility for the connected wallet, exact mint, venue and buy or sell side. Prefer the issuer or venue's documented onchain permission state when it establishes trade eligibility. Use a supported machine-readable endpoint when the venue requires a separate decision. Require current eligibility and an open market before returning an unsigned transaction. [Securitize Stocks](https://securitize.io/stocks) · [Securitize Markets Terms](https://securitize.io/legal/terms-markets)

Securitize’s public SDK reads a test AAPL/USDC market on Solana devnet and prepares the investor transaction. The venue operator fills or refunds separately. Our mainnet review matched the issuer’s canonical AAPL mint to two existing public receipts from the same third-party wallet. Both swap instructions included two signers and used a different program from the public devnet sample. A mainnet trade through Terminal remains pending. [AAPL issuer feed](https://public-feed.securitize.io/asset-info?symbol=AAPL) · [Mainnet buy](https://explorer.solana.com/tx/5EjZsCQvSCnrfUSee1NBwgBvBQg1RXx56EYXhbU3ozPywSMTpEBfdfNrVekuLTF4kK6qtFEVVfApMqLMgVqQj8Vz) · [Mainnet sell](https://explorer.solana.com/tx/3LdJeT6pp3Gd2mvSTMmxqLw6m7VJeQJ2KCfFkwPYh1upSDtWdnPVaVjtJ4rTc3aEchukgT9vxymv51xjH47YTyCg) · [Devnet market](https://explorer.solana.com/address/8Gj36Qy2DikteMMjfjH5UgjZkNV7GtG8T7pSUccGHAN5?cluster=devnet)

The Securitize ATS manual describes programmatic RFQ with subscriber-managed keys for its documented self-custody flow. The Entitlement Token Disclosure requires affirmative acknowledgment at order entry before submission. The Solana receipts establish settlement. The quote API, exact product and side eligibility, order-entry acknowledgment for a delegated agent, and way to obtain the second signature for the Solana route remain unverified. Use an authorized sandbox trace of both sides from a pre-onboarded, investor-controlled signer to verify those steps. Test a matching browser eligibility result and a venue denial for an ineligible or revoked wallet. [ATS Subscriber Manual](https://cdn.prod.website-files.com/6aedb7a67513df461ac64eff/6b1077cf2f6e515eaabd350f_securitize-markets-ats-subscriber-manual-v2.pdf#page=8) · [Entitlement Token Disclosure](https://cdn.prod.website-files.com/6aedb7a67513df461ac64eff/6b1077d0645b9f06f2a2ebc7_securitize-entitlement-token-disclosure.pdf#page=3)

Superstate’s onchain allowlists establish issuer permissions for covered mints. Verify venue-specific eligibility and quoting separately. Formation describes direct programmatic access for eligible participants and lists its venue as prelaunch. OKXICE has a live US venue on X Layer, with its own onboarding and wallet rules. External unattended quoting and submission are unverified. [Superstate allowlist](https://docs.superstate.com/investors/smart-contracts#svm-allowlist) · [Formation notice](https://formationsecurities.com/notice.pdf#page=4) · [Formation status](https://formationsecurities.com/) · [OKXICE notice](https://www.okx.com/cdn/assets/okfe/web3-activities/okxicetsv/notices/OKXICE_Tokenized_Securities_Venue_Public_Notice_26.11.05.pdf#page=9)
