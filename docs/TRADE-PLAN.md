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
- **Routes.** Use exact-input ETH to USDC through Uniswap v2, SOL to USDC through Raydium AMM v4, and the pinned NEET/SOL and FARTCOIN/SOL PumpSwap pools in both directions. The PumpSwap adapter uses the official SDK to quote and build v2 instructions, checks the exact mints and vaults, and verifies the wallet output from the finalized token transfer. The SOL output is unwrapped to the signing wallet in the same transaction. The quoted minimum output is a floor. Prepare verifies the current chain, route, recipient and expiry and requires a successful simulation. A transaction ID is evidence of submission. A matching finalized receipt and verified output to the wallet establish settlement. Alpha discovery remains separate from the supported Trade route catalog.

### Sepolia test route

The browser route picker includes **ETH → USDC · Sepolia testnet**. Start with faucet test ETH for input and gas. The router returns Circle’s Sepolia test USDC. Terminal checks the network, router, factory, canonical pair and token at the quoted block. It uses the same unsigned preparation and receipt verification as the Ethereum route, with the Sepolia chain ID on the request and receipt checks. The route uses public Sepolia RPC and is available on the hosted and local apps. [Sepolia test ETH faucets](https://ethereum.org/developers/docs/networks/#sepolia) · [Uniswap v2 deployments](https://developers.uniswap.org/docs/protocols/v2/deployments) · [Circle USDC contracts](https://developers.circle.com/stablecoins/usdc-contract-addresses)

### Wallet picker

The top-right **Connect** button opens a wallet picker across the app. Show Robinhood Wallet, Coinbase Wallet (formerly Base App), MetaMask and Phantom, with connection options based on each detected provider. Open MetaMask or Phantom through their documented mobile links where available. Use WalletConnect for phone pairing. Once connected, the header shows the shortened address and opens wallet management. Trade shares the session and clears prepared quotes on account, chain or wallet changes.

The picker uses the installed Ethereum and Solana wallet standards and loads the relay adapter when the user chooses phone pairing. Wallet compatibility depends on the selected network and the provider capabilities on that device. [MetaMask mobile links](https://docs.metamask.com/metamask-connect/evm/guides/metamask-exclusive/use-deeplinks/) · [Phantom mobile links](https://docs.phantom.com/phantom-deeplinks/deeplinks-ios-and-android) · [Relay setup](PERSONAL-SETUP.md#walletconnect-relay)

### Agent tools

Connect to `/mcp/trade` with [`connectWalletMcpTrade`](../src/trade/wallet-mcp-client.js). Provide `serverUrl` and a signer with `chain`, `address` and `signMessage`. The connector accepts an Ethereum signature as hex or a Solana signature as bytes. It refreshes the execution session as needed. The browser uses the same service through `/api/trade/onchain`.

| Tool | Purpose |
| --- | --- |
| `list_trade_routes` | List supported chains, input limits and asset decimals. |
| `quote_swap` | Get an exact-input quote, minimum output and expiry. |
| `prepare_swap` | Bind the quoted terms to the wallet and return a simulated, unsigned transaction and an intent ID. |
| `get_swap_status` | Verify a transaction ID against that intent and report finality and output. |

Amounts are integer strings in token base units. Set `slippageBps` to an integer from 1 through 100. Ethereum `value` is a hexadecimal JSON-RPC quantity. Solana returns a base64 transaction and the recent blockhash lifetime. The connector's `runWalletMcpSwap` helper takes an external `signAndBroadcast` callback and a durable `record` callback. Persist the signed transaction ID before submitting when the signer allows it. On an uncertain response, query that intent and transaction ID before signing a replacement.

### Verification

One exact-input swap per chain settled on a localhost mainnet fork. Anvil verified 0.001 ETH into 1.568952 USDC and Surfpool verified 0.001 SOL into 0.059799 USDC. Both used temporary wallets and the same receipt verification as the app. Browser wallet tests use mock signers. The hosted release can read and simulate both mainnet routes, with funds moving only when an external wallet submits a signed transaction.

## Tokenized equities on Solana

Track the current status, outstanding evidence, and release checklist in the [U.S. equities milestone](US-EQUITIES-MILESTONE.md).

### Execution and venue research

Terminal is a thin MCP and browser interface over an existing venue. The venue owns the quote, permission rules, execution and settlement. The wallet owner or their agent chooses the instrument, side and size. Terminal checks eligibility, passes through venue quotes and unsigned transactions, and verifies receipts. The external wallet controls the keys, signs and submits. Assets stay in the wallet or move through the venue's settlement path.

Use the existing wallet connection for both the browser and autonomous MCP. The investor completes required onboarding with the issuer or venue and registers the exact wallet the signer will use. The provider owns onboarding records and any required consent. Terminal uses the wallet address as the account identity. The target workflow is unattended buy and sell for a venue-authorized signer without a Terminal account.

At quote and preparation, check current eligibility for the connected wallet, exact mint, venue and buy or sell side. Prefer the issuer or venue's documented onchain permission state when it establishes trade eligibility. Use a supported machine-readable endpoint when the venue requires a separate decision. Require current eligibility and an open market before returning an unsigned transaction. [Securitize Stocks](https://securitize.io/stocks) · [Securitize Markets Terms](https://securitize.io/legal/terms-markets)

Securitize’s public SDK reads a test AAPL/USDC market on Solana devnet and prepares the investor transaction. The venue operator fills or refunds separately. Our mainnet review matched the issuer’s canonical AAPL mint to two existing public receipts from the same third-party wallet. Both swap instructions included two signers and used a different program from the public devnet sample. A mainnet trade through Terminal remains pending. [AAPL issuer feed](https://public-feed.securitize.io/asset-info?symbol=AAPL) · [Mainnet buy](https://explorer.solana.com/tx/5EjZsCQvSCnrfUSee1NBwgBvBQg1RXx56EYXhbU3ozPywSMTpEBfdfNrVekuLTF4kK6qtFEVVfApMqLMgVqQj8Vz) · [Mainnet sell](https://explorer.solana.com/tx/3LdJeT6pp3Gd2mvSTMmxqLw6m7VJeQJ2KCfFkwPYh1upSDtWdnPVaVjtJ4rTc3aEchukgT9vxymv51xjH47YTyCg) · [Devnet market](https://explorer.solana.com/address/8Gj36Qy2DikteMMjfjH5UgjZkNV7GtG8T7pSUccGHAN5?cluster=devnet)

The Securitize ATS manual describes programmatic RFQ with subscriber-managed keys for its documented self-custody flow. The Entitlement Token Disclosure requires affirmative acknowledgment at order entry before submission. The Solana receipts establish settlement. The quote API, exact product and side eligibility, order-entry acknowledgment for a delegated agent, and way to obtain the second signature for the Solana route remain unverified. Use an authorized sandbox trace of both sides from a pre-onboarded, investor-controlled signer to verify those steps. Test a matching browser eligibility result and a venue denial for an ineligible or revoked wallet. [ATS Subscriber Manual](https://cdn.prod.website-files.com/6aedb7a67513df461ac64eff/6b1077cf2f6e515eaabd350f_securitize-markets-ats-subscriber-manual-v2.pdf#page=8) · [Entitlement Token Disclosure](https://cdn.prod.website-files.com/6aedb7a67513df461ac64eff/6b1077d0645b9f06f2a2ebc7_securitize-entitlement-token-disclosure.pdf#page=3)

Superstate’s onchain allowlists establish issuer permissions for covered mints. Verify venue-specific eligibility and quoting separately. Formation describes direct programmatic access for eligible participants and lists its venue as prelaunch. OKXICE has a live US venue on X Layer, with its own onboarding and wallet rules. External unattended quoting and submission are unverified. [Superstate allowlist](https://docs.superstate.com/investors/smart-contracts#svm-allowlist) · [Formation notice](https://formationsecurities.com/notice.pdf#page=4) · [Formation status](https://formationsecurities.com/) · [OKXICE notice](https://www.okx.com/cdn/assets/okfe/web3-activities/okxicetsv/notices/OKXICE_Tokenized_Securities_Venue_Public_Notice_26.11.05.pdf#page=9)
