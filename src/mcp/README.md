# Market data MCP

Connect a Streamable HTTP client to `/mcp` on the same host as the dashboard. The SDK serves 2026-07-28 clients with `server/discover` and older clients with the 2025 stateless initialization flow. Quote and history calls use the market queries that serve the browser. Requests with an Origin header must match the endpoint origin.

| Capability | Scope |
| --- | --- |
| Overview, instrument search, quotes | Live observations, coverage gaps, source references and Unix millisecond timestamps |
| History | Sampled oracle and swap observations, plus published daily observations |
| Company valuations | Dated issuer disclosures for Anthropic, OpenAI and Stripe, separate from stock quotes |
| Candles | Explicit coverage gap until trade-derived OHLC is connected |
| Movers | Ranked only within the same comparison basis, unit, start and end timestamps |
| News | Chronological publisher records, filterable by publisher, editorial metadata, instrument identifiers explicitly supplied by the source, and publication time |
| Robinhood Chain activity | Verified Tendies pool quote and history link, with unavailable volume, buyer and liquidity fields called out |
| Robinhood Chain launches | Explicit coverage gap until launch events are ingested |

MCP excludes DEX Screener quote and liquidity fields. The Tendies snapshot uses the on-chain Uniswap adapter. Approved news records preserve publisher attribution and applicable license details. Both interfaces use the same stable instrument identifiers. Watchlist order is local to the browser. Pass `trackedIds` to query a different list.

The `market://overview`, `market://quotes`, `market://quotes/{id}`, `market://wire` and `market://robinhood/tokens/TENDIES` resources support change notifications over the 2026 subscription stream. Each open stream checks the current read model once per minute and closes after five minutes. It emits updates only for resources whose source data changed. Changes in retrieval time alone do not trigger updates. Legacy clients can read the same resources and tools through their supported protocol.

Subscribe and then read a resource. After reconnecting, open a new subscription and reread the resources you need. History and launch coverage resources support on-demand reads. The overview revision is an opaque content identifier. Ordered event cursors, durable checkpoints and lossless replay remain part of the event delivery design. They require a shared ingest log with provider event or observation identities, persisted snapshots and a defined retention window.

References: [MCP HTTP SDK](https://ts.sdk.modelcontextprotocol.io/v2/serving/web-standard), [resource change notifications](https://ts.sdk.modelcontextprotocol.io/v2/servers/notifications).
