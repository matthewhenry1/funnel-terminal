# Market data MCP

Connect a Streamable HTTP client to `/mcp` on the dashboard's local or hosted URL. Both use the same provider settings. See [Terminal setup](PERSONAL-SETUP.md). The SDK serves 2026-07-28 clients with `server/discover` and older clients with the 2025 stateless initialization flow. Quote and history calls use the market queries that serve the browser. Requests with an Origin header must match the endpoint origin.

The client calls Terminal. Provider adapters run in the Worker collectors, which own credentials, retries and polling budgets. MCP tools and subscriptions read the same stored observations as the dashboard. A request for an uncached range or company can register interest with the scheduled collector. The first response reports available coverage, and a later read can return newly ingested data. No MCP read calls a provider directly.

| Capability | Scope |
| --- | --- |
| Overview, instrument search, quotes | Live observations, coverage gaps, source references and Unix millisecond timestamps |
| History | Sampled oracle and swap observations, plus published daily observations |
| Company valuations | Dated issuer disclosures for Anthropic, OpenAI and Stripe, separate from stock quotes |
| Candles | Delayed Alpaca SIP for supported equities and ETFs, Hyperliquid HYPE/USDC spot, and finalized Tendies pool trades in WETH. Kraken USD spot bars are available when entitled. A browser embed supplies no records to this tool |
| Movers | Ranked only within the same comparison basis, unit, start and end timestamps |
| News | Markets by default. Request World or Tech separately. Supported company queries include SEC 8-K and 8-K/A filings and optional Fiscal.ai and Benzinga headlines through the configured Alpaca News feed. Date-only releases carry `publishedOn` and keep `publishedAt` empty |
| Robinhood Chain activity | Tendies pool quote, estimated pool value and rolling 24-hour volume, a history link, and explicit coverage gaps |
| Robinhood Chain launches | Retained Pons v3 launch receipts, pool mappings and replay cursors |
| Alpha candidates | Shortlist derived from covered Robinhood Chain pool activity, with a qualifying signal and receipt evidence for each token |
| Covered Alpha pools | Finalized identities, native pool marks and bounded swap samples for selected Ethereum, Solana and Robinhood Chain pools |

The Tendies snapshot uses the on-chain Uniswap adapter in MCP. Pool value estimates value both token balances in USD. Volume sums the absolute WETH amount once per swap over 24 hours and converts the total at the snapshot's ETH/USD reference. The comparison field states whether the price change uses USD estimates or the TENDIES/WETH pair. Approved news records preserve publisher attribution and applicable license details. Both interfaces use the same stable instrument identifiers. Watchlist order is local to the browser. Pass `trackedIds` to query a different list.

The `market://overview`, `market://quotes`, `market://quotes/{id}`, `market://wire` and `market://robinhood/tokens/TENDIES` resources support change notifications over the 2026 subscription stream. Each open stream checks the current read model once per minute and closes after five minutes. It emits updates only for resources whose source data changed. Changes in retrieval time alone do not trigger updates. Legacy clients can read the same resources and tools through their supported protocol.

The Wire has separate subscribable resources for Markets (`market://wire`), Tech (`market://wire/tech`), World (`market://wire/world`) and Crypto (`market://wire/crypto`). Use `get_news` with `{"channel":"crypto","timeBasis":"observed"}` to filter the shared news snapshot by discovery time. A notification tells the client to reread that channel. Intermediate changes can disappear between polls. The SEC filing log supports replay. See the [verification guide](VERIFICATION.md) for the recovery contract.

Subscribe and then read a resource. After reconnecting, open a new subscription and reread the resources you need. History and launch coverage resources support on-demand reads. The overview revision is an opaque content identifier. Ordered event cursors, durable checkpoints and lossless replay remain part of the event delivery design. They require a shared ingest log with provider event or observation identities, persisted snapshots and a defined retention window.

References: [MCP HTTP SDK](https://ts.sdk.modelcontextprotocol.io/v2/serving/web-standard), [resource change notifications](https://ts.sdk.modelcontextprotocol.io/v2/servers/notifications).

For listed stocks, `change` compares two completed regular sessions when both are available. Alpaca's `intradayChange` compares the latest completed five-minute regular-session bar with the previous regular-session close. Fallback moves carry their original basis in `referenceChange`.

## Filing event pilot

One scheduled Worker invocation polls SEC submissions for the nine tracked issuers. NVDA and AAPL have a one-minute cadence. Other issuers have a five-minute cadence. It commits 8-K and 8-K/A accession metadata and per-issuer checkpoints to SQLite. The log retains events for 90 days from collection and backfills up to 90 days of publication history from the SEC recent submissions window. A failed request leaves the last successful checkpoint and retained evidence available. Coverage reports pending or unavailable collection, the last successful poll, and any detected gap where the SEC window started after the previous successful poll.

- Call `get_filing_snapshot` with `ids: ["NVDA"]` to get a bounded newest-first snapshot and its `nextCursor`. Use `asOf` to recover the latest filings known through an earlier cursor. Coverage fields describe current collection health. Amendment accessions have their own events. SEC submissions do not identify the original accession, so `amendsAccession` is null.
- Call `get_events` with `ids: ["NVDA"]` and `after: <saved cursor>` to read the next page in ingestion order. An omitted cursor starts at zero. Store `nextCursor` after processing and use the same issuer list when resuming. A cursor can advance past other issuers' events. An expired cursor returns `cursor_expired`, the earliest replayable cursor and the collection time through which events were discarded. Use the snapshot to resync and record that interval as missing. Event IDs are stable across retries.
- Modern clients can subscribe to `market://filings` for a wake-up while connected. Subscribe and replay from the last persisted cursor on every reconnect. Existing quote, history and news calls return their usual current data. Only filing evidence supports an ingestion cursor in this pilot.
- For an offline wake-up, configure a single HTTPS receiver and bearer token via the Worker secrets `FILING_WEBHOOK_URL` and `FILING_WEBHOOK_TOKEN`. The first configured successful NVIDIA poll sets the delivery baseline. Historical records remain available via MCP. Each POST contains up to ten NVIDIA events with `after` and `nextCursor`. The receiver should persist processed event IDs and acknowledge with HTTP 2xx only after committing the batch. Failures retry on subsequent cron ticks with exponential backoff up to 64 minutes. Acknowledged cursors are persisted, and failures and expired delivery cursors are logged. On expiration, recover through MCP and contact the deployment operator to reset the receiver checkpoint. Redirects are disabled.

The pilot uses [SEC EDGAR submissions](https://www.sec.gov/search-filings/edgar-application-programming-interfaces), [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) and [SQLite-backed Durable Objects](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).

## Alpha launch pilot

Use `get_alpha_sentiment` or `GET /api/alpha/sentiment` for published indicators in Alpha with native values, source, scope, observation time and freshness. Reads use retained observations. [Published indicators](ALPHA.md#published-indicators)

Use `get_alpha_discovery` or `GET /api/alpha/discovery?mode=trending` for the retained Jupiter Solana token lists. Select `trending` for the provider’s one-hour ranking or `recent` for tokens ordered by first-pool creation. The response includes upstream observation times where available, the shared retrieval time, and the upstream meme tag.

Call `get_alpha_candidates` or `GET /api/alpha/candidates` for the same board shown in Alpha. The optional `limit` defaults to 15 and accepts 1–30. The response includes the method version, pools reviewed, qualifying count, latest window and coverage status. Each candidate carries its signal basis, comparison window when available, native ETH amounts and swap receipt references. Coverage is limited to observed launch pools. Reads use the same stored board as the browser and make no provider RPC calls. When the Alpha board D1 binding is enabled, both readers use it directly. [Candidate criteria](ALPHA.md#candidate-board)

`get_token_launches` accepts an optional `limit` up to 100, launch-time bounds `since` and `until` in Unix milliseconds, and the opaque `page` from `nextPage`. Time bounds refer to the launch block's timestamp. The old no-argument call still works. The returned catalog is partial because the collector scans the current Pons v3 factory only. It provides the finalized block and transaction, launch submitter, token and quote addresses, and the v4 pool and hook when verified against the launch receipt. Ethereum's native currency sentinel is the all-zero quote address. A launch submitter does not establish creator or fee-recipient identity.

Read the latest page at `market://robinhood/launches`. A resource update is a wake-up. Call `get_alpha_events` with `after` and optional `limit` to recover launch and reorg correction records through `nextCursor`. Pass `includeSignals: true` to replay journaled qualifying episodes and their corrections. Cursors apply only to this event log. After expiration use a current catalog and resume at its `revision`. The launch page cursor binds the time filters and event revision. Collection coverage in a paged response describes the current collector. The catalog and replay are also available at `GET /api/alpha/launches` and `GET /api/alpha/events`. Reads serve storage. They do not scan the chain.

Use `get_alpha_wallet_leaders` or `GET /api/alpha/wallet-leaders` for the same retained Solana Top Wallets snapshot. It exposes the PumpData source, lifetime window, native SOL flow basis, retrieval time and up to 12 ranked wallet nominations. Reads use one stored point lookup. The separate `get_alpha_wallets` tool still serves exact Robinhood activity and receipt attribution.

Use `get_alpha_paper_history` or `GET /api/alpha/paper-history` to review stored paper quotes by publication. The default page size is 20, the maximum is 25, and `before` is an exclusive publication cursor. Follow `nextBefore` for older pages. Each row identifies the publication, token and exact pool with its evidence-window end and correction time. A retained sample includes the scheduled and actual quote anchors. Horizon results return nullable `profitable` and `returnPercent` fields in native ETH terms. A finalized matched quote includes pool fees and price impact with transaction gas and extra slippage excluded. Unavailable, provisional, missed, illiquid and corrected cases retain distinct states. This endpoint has no provider calls.

Use `get_alpha_activity` with empty arguments or `GET /api/alpha/activity` for the same retained pool-flow window. The baseline covers up to eight recently launched Pons v3 pools quoted in native ETH. It returns covered buy and sell counts, quote flows in wei, exclusions, receipt links and the scanned block and time bounds. A partial or stale sample may contain evidence with every rank withheld. The read has no wallet-qualification or execution semantics. [Alpha research criteria](ALPHA.md)

Use `get_alpha_wallets` or `GET /api/alpha/wallets` for the same wallet activity shown in Alpha. Optionally provide a chain-qualified token `id` and an exact `poolId`. The latest complete Pons window includes attributable ETH pool-side activity, exact-token receipt references, excluded and unresolved swaps, and explicit freshness. The tool reads retained observations. [Wallet attribution](ALPHA.md#wallet-attribution-and-evaluation)

Use `get_alpha_token` with a chain-qualified token ID such as `4663:0x418ca7d3ba43e810ea3b8297a580f77dcded5f39`. Its browser counterpart is `GET /api/alpha/token?id=...`. Both expose the retained profile, launch, covered pool observations, freshness and evidence. Profile and activity can be collected at different blocks. The launch replay cursor and the research snapshot revision have distinct meanings.

Use `get_alpha_tape` with the same token ID for recent receipt-backed swaps from the verified native-ETH pool. The browser polls `GET /api/alpha/tape?id=...` every 12 seconds while the pool is selected in a visible tab. MCP returns the shared cached sample and can queue a refresh. Coverage includes the provider, block range and retrieval time. `observed` with zero swaps means the sampled range was quiet. Recent rows are provisional and can change before finality. Finalized signal evidence remains available through `get_alpha_candidates` and `get_alpha_token`.

Call `get_alpha_markets` or `GET /api/alpha/markets` for the same retained snapshots of selected pools. Pass `id` as `pepe-ethereum`, `fartcoin-solana`, `neet-solana` or `tendies-robinhood` to select a single pool. Snapshots include finalized block or slot, contract or mint identity, a native-quote price, explicit history sample bounds and RPC source. A chain-stored URI is inert text. Sampled receipts are distinct from the Pons launch replay and carry no launch replay cursor. [Covered pool evidence](ALPHA.md#coverage-and-evidence)

Call `get_alpha_pool_tape` or `GET /api/alpha/pool-tape?id=<id>` for the same retained finalized transaction coverage. The result includes the actual indexed interval, through block or slot, source, check time, state, total retained rows and up to 50 latest trades. A quiet verified interval has zero trades. The browser uses `/api/alpha/pool-tape-live` to queue a shared advance when viewing a pair. MCP reads retained evidence without polling providers.

## Authenticated paper execution

Connect authorized paper clients to `/mcp/execution`. The [Trade contract](TRADE-PLAN.md#quote-and-paper-execution) defines its operations and the [setup guide](PERSONAL-SETUP.md#operator-paper-execution) defines operator credentials. The execution server serves simulations.

## Onchain trade

Use the [wallet MCP connector](../src/trade/wallet-mcp-client.js) to connect an Ethereum or Solana signer to `/mcp/trade`. The connector exchanges a wallet signature for a short-lived execution session and renews it without manual credentials. It exposes route discovery, quotes, unsigned preparation and receipt verification. The signer broadcasts the transaction. [Trade and wallet execution](TRADE-PLAN.md#agent-tools)

## Equity research profiles

- `list_company_profiles` lists covered watchlist companies with an optional `query` matching ticker or issuer name. Each row carries coverage, latest revision and its publication time.
- `get_company_profile` accepts `instrumentId` and optional `asOf` in UTC Unix milliseconds. It returns the last reviewed revision available at that time, filing-attributed claims, annual financial observations, and explicit missing or partial coverage.
- `list_company_profile_revisions` accepts `instrumentId`, optional `before` and optional `limit`. Use the returned `nextBefore` to page through prior revisions and their publication times to replay a profile.
- `search_company_exposures` accepts a `query` and optional `instrumentId` and `asOf`. It matches normalized phrases in retained exposure subjects and terms, with up to 50 matches and issuer coverage. Matches include claim, revision and filing evidence.
- `market://companies/{instrumentId}/profile` resolves the latest published profile or its coverage state. Re-read after reconnect. Profile revisions are published with the app build.

The corresponding browser APIs are `GET /api/company-profiles`, `GET /api/company-profile`, `GET /api/company-profile-history` and `GET /api/company-exposures` with the same fields. They share stored revisions and perform no collection. [Equity profile plan](EQUITY-PROFILES.md)


### Profile generation

Use `/mcp/research` for profile generation. It accepts local loopback requests in development and requires an operator Bearer token over HTTPS when hosted. Public `/mcp` continues to serve reviewed research with read-only tools.

- `generate_company_profile` accepts an eligible `instrumentId` and requests the first draft when no reviewed profile exists. It returns the retained status on duplicate calls.
- `get_company_profile_generation` uses the same input and returns timestamps, status and the generated draft when available. A draft contains exact filing excerpts and awaits review. The browser displays this same record.

The app and MCP share one queue and make a single attempt per issuer after paid classification begins. Drafts remain in Worker storage across reconnects and restarts. See the [equity profile runbook](EQUITY-PROFILES.md#generate-a-first-profile).

## Trader Intelligence

The read-only trader tools use the same D1 projections as Alpha → Wallets → Rankings. The live cohorts cover Hyperliquid and DexTrading’s filtered samples on Robinhood Chain, Solana and Ethereum. One indexed query loads selected provider lanes. Reads never call an upstream trader data provider.

| Tool | Inputs and result |
| --- | --- |
| `get_top_traders` | Optional `network`, `source`, `timeframe`, `basis`, exact `market`, and `limit` per group. Defaults to 30-day account-level groups. Returns rankings and historical positive-snapshot counts within comparable cohorts. |
| `get_trader_profile` | Chain-qualified wallet `id` and optional `source`. Returns attributable labels and the covered history. |
| `get_trader_positions` | Wallet `id`, optional `source` and bounded `limit`. Returns the source's holdings and exposure. |
| `get_trader_activity` | Wallet `id`, optional `source` and bounded `limit`. Returns chronological recent fills and selected receipt evidence. |
| `get_smart_money_flows` | Optional `network`, `source`, exact `market`, `timeframe` and `limit`. Returns scoped provider totals and attributable address overlap without pooling methodologies, markets or currencies. |

Network keys are `robinhood`, `solana`, `eth` and `hyperliquid`. A wallet ID uses the network key and exact address separated by a colon. EVM addresses are lowercase. Market IDs qualify the native venue instrument or contract, for example `hyperliquid:perp:BTC`. Each response gives a D1 revision and coverage including cold, disabled, stale, quota and outage states. Use `retrievedAt` for the recorded collection time when the source does not supply `observedAt`.

Opt in with `includeTraders: true` in `get_alpha_events` or `includeTraders=true` on `/api/alpha/events`. The existing cursor and 30-day retention apply. Keep the same opt-in flags across reconnects. `trader.activity` publishes the provider event once. `trader.activity_verified` updates receipt evidence under the same stable evidence ID when a later sample verifies it. Venue fills without a chain block carry a null block. A cursor gap requires a fresh snapshot. A reader can compare the event receipt with the corresponding stored portfolio snapshot using the stable evidence ID and timestamps.

## Digital asset profiles

| Tool | HTTP GET equivalent | Input |
| --- | --- | --- |
| `get_asset_profile` | `/api/research/asset-profile` | `id`, optional `sections` and UTC millisecond `asOf` |
| `get_asset_evidence` | `/api/research/asset-evidence` | `id`, optional `revision`, `claimId`, `page` and `limit` |
| `get_asset_profile_events` | `/api/research/asset-events` | `id`, optional `after` and `limit` |

Use native instrument IDs for BTC, ETH, SOL and HYPE. Use `4663:<contract>` for Robinhood Chain contracts, `eip155:1:<contract>` for Ethereum contracts, and `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:<mint>` for Solana mints. EVM contracts are case-normalized. Solana mints retain exact case. The HTTP section filter is comma separated. MCP uses an array. Unknown or cold IDs return structured coverage states.

Snapshot `nextCursor` is the latest accepted event in that revision. Replay starts exclusively after the supplied cursor in ascending order, at most 50 events per page. Use `nextCursor` for the next page. A `cursor_expired` or `invalid_cursor` result requires resnapshot. Use the snapshot revision to pin evidence pagination (20 default, 50 maximum). A thin read service serves both surfaces without calling providers. Existing Alpha token and market routes retain their contracts. [Profile contract](DIGITAL-ASSET-PROFILES.md)

The read-only `market://research/assets/{id}` resource returns the current shared profile. Use the event tool for durable replay. Live profile wake-ups remain outside the pilot.


Authorized agents use the equity research credential at `/mcp/research` to call `generate_asset_profile({ id })` and `get_asset_profile_generation({ id })`. Generation reserves one asset job and returns its state. Its evidence-backed draft is separate from the published read surface. Only an explicit request starts work. [Review workflow](DIGITAL-ASSET-PROFILES.md#publication-and-collection)
