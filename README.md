# funnel-terminal

Terminal is an MCP-first market research service for people and durable agents. It tracks what changed, when the observation became known, which sources can corroborate it, and where an asset actually trades.

- **Markets** combines cross-market prices, histories, a watchlist and an attributed Wire.
- **Alpha** is a Robinhood Chain research workspace for discovering and investigating token activity. Observed activity, candidate hypotheses and evaluated outcomes have separate evidence.
- **Trade** previews Robinhood Chain swaps and supports paper trading. Wallet connection is for account and network inspection. Real signing belongs in the user's wallet or an external, separately authorized signer.

Try the [hosted dashboard](https://terminal.matthewhenry.dev/) or connect a Streamable HTTP client to [research MCP](https://terminal.matthewhenry.dev/mcp). Start with [the project plan](docs/PLAN.md) for current scope and documentation.

## Local development

```sh
npm ci
npm run dev
```

Use the Worker URL printed by the server. [Setup](docs/PERSONAL-SETUP.md) covers provider entitlements and optional operator paper credentials. The root shows source-backed observations. `/api/overview?cursor=0` through cursor 3 serves deterministic fixtures.

```sh
npm test
npm run typecheck
npm run build
```

See [verification](docs/VERIFICATION.md) for research parity and replay checks and [project instructions](AGENTS.md) for deployment.
