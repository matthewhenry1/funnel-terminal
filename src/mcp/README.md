# Market data MCP

Connect a Streamable HTTP client to `/mcp` on the same host as the dashboard. The SDK serves 2026-07-28 clients with `server/discover` and older clients with the 2025 stateless initialization flow. Quote and history calls use the market queries that serve the browser. Requests with an Origin header must match the endpoint origin.

| Capability | Scope |
| --- | --- |
| Overview, instrument search, quotes | Live observations, coverage gaps, source references and Unix millisecond timestamps |
| History | Sampled oracle and swap observations, plus published daily observations |
| Company valuations | Dated issuer disclosures for Anthropic, OpenAI and Stripe, separate from stock quotes |
| Candles | Equity OHLCV requires an entitled Massive feed. Other instruments return an explicit gap |
| Movers | Ranked only within the same comparison basis, unit, start and end timestamps |
| News | Markets by default. Request World or Tech separately. Supported company queries default to SEC 8-K and 8-K/A filings. World can include GDELT discoveries with unknown publication time |
| Robinhood Chain activity | Tendies pool quote, estimated pool value and rolling 24-hour volume, a history link, and explicit coverage gaps |
| Robinhood Chain launches | Explicit coverage gap until launch events are ingested |

The Tendies snapshot uses the on-chain Uniswap adapter in MCP. Pool value estimates value both token balances in USD. Volume sums the absolute WETH amount once per swap over 24 hours and converts the total at the snapshot's ETH/USD reference. The comparison field states whether the price change uses USD estimates or the TENDIES/WETH pair. Approved news records preserve publisher attribution and applicable license details. Both interfaces use the same stable instrument identifiers. Watchlist order is local to the browser. Pass `trackedIds` to query a different list.

The `market://overview`, `market://quotes`, `market://quotes/{id}`, `market://wire` and `market://robinhood/tokens/TENDIES` resources support change notifications over the 2026 subscription stream. Each open stream checks the current read model once per minute and closes after five minutes. It emits updates only for resources whose source data changed. Changes in retrieval time alone do not trigger updates. Legacy clients can read the same resources and tools through their supported protocol.

The wire subscription covers the default Markets query. It does not monitor separate World, Tech, company filing or valuation queries. A notification tells the client to reread a resource. Intermediate changes can disappear between polls. See the [agent readiness review](../../AGENT-READINESS.md) for the proposed recovery contract.

Subscribe and then read a resource. After reconnecting, open a new subscription and reread the resources you need. History and launch coverage resources support on-demand reads. The overview revision is an opaque content identifier. Ordered event cursors, durable checkpoints and lossless replay remain part of the event delivery design. They require a shared ingest log with provider event or observation identities, persisted snapshots and a defined retention window.

References: [MCP HTTP SDK](https://ts.sdk.modelcontextprotocol.io/v2/serving/web-standard), [resource change notifications](https://ts.sdk.modelcontextprotocol.io/v2/servers/notifications).
