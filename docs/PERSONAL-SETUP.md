# Terminal setup

The dashboard and MCP use the same Alpaca configuration on the local URL and on Cloudflare. Start with one `.dev.vars` file at the repository root.

## Configure Alpaca

1. Run `npm ci`.
2. Generate an API key and secret in the Alpaca dashboard. Paper Trading credentials can be used for market-data reads. [Alpaca market data authentication](https://docs.alpaca.markets/us/docs/about-market-data-api)
3. Add the credentials to the ignored `.dev.vars` to connect market data and company headlines.

   ```dotenv
   ALPACA_API_KEY_ID=
   ALPACA_API_SECRET_KEY=
   ```

## Configure CoinMarketCap

Generate a free Basic API key in the CoinMarketCap developer portal. Save it as `CMC_PRO_API_KEY` in the same ignored `.dev.vars`. Restart local development after updating the file. The Cloudflare deployment command uploads the same setting as a Worker secret. Alpha displays the official reading once the scheduled collector receives it. [CoinMarketCap API setup](https://coinmarketcap.com/api/documentation/guides/authentication) · [API plans and use](https://coinmarketcap.com/api/pricing/)

Alpha Discover uses keyless Jupiter Token API calls at a bounded cadence. For dedicated production rate limits and usage tracking, add a free, server-side `JUPITER_API_KEY` scoped to Tokens in the same ignored file. [Jupiter key setup](https://developers.jup.ag/docs/portal/setup)

## Run Terminal

- **Local** runs with `npm run dev`. Open the URL printed by the server. Vite invokes the local Worker’s scheduled collectors at startup and once a minute, using the local Durable Objects. A fresh worktree fills progressively as the collectors complete. Restart the dev server after editing `.dev.vars`.
- **Cloudflare** uses the [deployment command in AGENTS.md](../AGENTS.md#run-and-deploy-terminal). It sets the custom domain and uploads the same file as Worker secrets. Keep the Alpaca bindings deployed while your entitlement covers distribution through the hosted dashboard and MCP. [Alpaca redistribution policy](https://alpaca.markets/support/redistribute-alpaca-api)

Hyperliquid market data is enabled by default in both environments. Pass `HYPERLIQUID_SPOT_DATA=0` to the dev or deployment command to disable the pilot. The browser refreshes perpetual snapshots about every 45 seconds and plots completed candles. Alpaca provides the listed-share and ETF history.

Connect a Streamable HTTP MCP client at `/mcp` on either URL.

With permission to serve Kraken data through the dashboard and MCP, add `KRAKEN_MARKET_DATA=1` to the same file. With the Hyperliquid pilot disabled, that selects Kraken for native BTC/USD, ETH/USD and SOL/USD spot charts. By default, Hyperliquid supplies recent spot candles for the configured USDC pairs. The chart source details link to the external TradingView chart. HYPE uses Hyperliquid spot in USDC and Tendies uses verified Uniswap swaps in WETH. [Kraken terms](https://www.kraken.com/legal/global-terms)

## Verify the feeds

- Select a listed equity such as NVDA and open the chart's **Data source** disclosure. Compare with `get_candles` using `{"id":"NVDA","range":"1D"}`. Choose **Alpaca SIP** when a venue selector is present. The API source is **Alpaca SIP (delayed)**. Terminal uses a 16-minute cutoff and completed bars. SPY and QQQ are ETF series.
- Call `get_quotes` with `{"ids":["NVDA","SPY","QQQ"]}`. Check the observation time. During the session the value can reflect the latest completed five-minute bar, with `intradayChange` measured against the previous close. The `change` field compares completed regular sessions.
- With Alpaca News configured, check **Company news** and call `get_news` with `{"instrumentId":"NVDA","publisher":"alpaca"}`. Both use ticker-filtered headlines from Fiscal.ai and Benzinga when Alpaca returns them. SEC reports appear under **Company filings**. [Alpaca News API](https://docs.alpaca.markets/us/reference/news-3)

Charts with open, high, low and close values can use candlesticks. SPY and QQQ default to a line of completed bar closes with candlesticks available. Spot gold uses the same date controls as other markets for its Chainlink reference history and links to OANDA candlesticks on TradingView. The published oil and Treasury series plot one observation per date.

See [Wire sources](WIRE-SOURCES.md) for preferred publishers and GDELT coverage.

## Operator paper execution

The linked paper ledger, independent replay runner and execution MCP use an optional Worker secret. Add it to the same ignored file. The object maps an account ID to a distinct bearer token of 32–128 URL-safe characters. Generate a random token and keep it in your credential manager. Vite reports the binding as missing when it's unset. Use browser-local paper mode in that configuration.

```dotenv
PAPER_EXECUTOR_ACCOUNTS='{"operator":"replace_with_a_random_url_safe_token"}'
```

In Trade, link the paper account using the token. The browser keeps it in memory. Use the same token in the `Authorization: Bearer …` header for the Streamable HTTP endpoint `/mcp/execution`. The account's paper records persist independently of a browser session. The browser-local paper workspace remains available. An injected wallet connection is separate from this operator credential.

## WalletConnect relay

Open Connect in the header to use an injected Ethereum wallet or a Solana Wallet Standard wallet. For WalletConnect QR sessions, create an app project in the [WalletConnect Dashboard](https://dashboard.walletconnect.com/). Allow `https://terminal.matthewhenry.dev` in the project configuration and put the public project ID in `.dev.vars` as `WALLETCONNECT_PROJECT_ID`. Point isolated local worktrees at the same ignored `.dev.vars` and restart the dev server after configuration changes. The picker shows QR pairing availability. Connect once to save your wallet choice for refresh. Terminal checks current account access before restoring the connection. [WalletConnect app setup](https://walletconnect.com/blog/how-to-add-a-connect-wallet-button-to-your-app-or-website)

Verify the NFT view with an Ethereum wallet holding ERC-721 and ERC-1155 assets. Open **Portfolio**, switch to **NFTs**, and inspect a collection and its finalized block link. NFT ownership discovery uses the public Routescan index and requires no API key. [Portfolio coverage](INTERFACE-PLAN.md#portfolio-coverage)

Use the [durable replay proof](TRADE-PLAN.md#durable-replay-proof) with a retained NVDA filing cursor from research MCP. The authenticated runner uses deterministic fixture prices. Its `POST /api/trade/paper-runs` accepts `{"cursor": 123}` with the actual retained cursor. Poll `GET /api/trade/paper-runs?id=<returned-id>` with the same account until the run settles. Read both receipt IDs on execution MCP and compare to the linked browser ledger in fixture NVDA mode.

## Alpha candidate board storage

Use one D1 database for the published Alpha candidate board. Apply the migration before enabling the binding. For a local instance, choose a local-only UUID and use the same ID for migration and development.

```sh
export ALPHA_BOARD_D1_ID=00000000-0000-4000-8000-000000000001
npx cf d1 migrations apply "$ALPHA_BOARD_D1_ID" --local
npm run dev
```

For routine hosted releases, use the existing `funnel-terminal-alpha` database. After confirming the intended account, export its UUID before running the [deployment command](../AGENTS.md#run-and-deploy-terminal).

```sh
ALPHA_BOARD_D1_ID=$(npx cf d1 list --name funnel-terminal-alpha | jq -er '.[] | select(.name == "funnel-terminal-alpha") | .uuid')
export ALPHA_BOARD_D1_ID
```

Apply pending migrations with `npx cf d1 migrations apply "$ALPHA_BOARD_D1_ID"` before deploying a schema change. The next scheduled Alpha pass publishes the board. An empty database reports pending collection. Omitting the binding is a deliberate rollback to the Durable Object board reader. See [architecture limits](ARCHITECTURE-LIMITS.md#4-the-alpha-storage-boundary).
