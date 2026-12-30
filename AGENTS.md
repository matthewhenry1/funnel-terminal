# Project instructions

Read [docs/PLAN.md](docs/PLAN.md) first. It defines scope and links to the active technical references. Update the plan when scope changes. Keep durable decisions in one relevant document and delete superseded drafts once their useful context has moved.

**What is happening in financial markets right now, and what information might explain it?** Every MVP feature should answer this through the browser, MCP or both. Distinguish reported observations from hypotheses. A headline near a move does not establish causation.

## Product rules

- Markets is for fast scanning and instrument research. Use a large chart, compact macro strip, sortable watchlist and chronological Wire. Keep instrument details reusable across asset classes. Preserve keyboard navigation, visible focus, responsive layouts, native light and dark modes and reduced-motion preferences.
- Alpha is a cross-network research workspace. Live coverage starts with Robinhood Chain. Favor a sortable discovery table, sourced context, attributable evidence and experiments with measurable outcomes. Start with bounded public chain reads and target zero incremental data cost. Follow the [Alpha contract](docs/ALPHA.md).
- Trade is a protocol interface. Label simulated quotes, balances and fills. Follow the [Trade contract](docs/TRADE-PLAN.md) for paper execution and the external-wallet boundary. Keep wallet signing material outside Terminal.
- Show lists of the same entity in one table with shared columns. Put search, sort, and filters in the table header beside their column labels. Follow the Alpha Assets header pattern and use a single compact filter popover opened from that row on narrow layouts. Keep fills, evidence, and other supporting records in their own activity view or detail panel. Reuse the Watchlist table and picker styles for comparable controls and data rows across views. Use network, venue, status, and time range as filterable fields. Keep search, active filters, and result counts with the table. Keep sorting available from the headers where appropriate, and retain the source, period, and unit of each measurement.
- Follow the [design guide](docs/DESIGN.md) for every tab. Reuse Markets components and shared CSS for controls, data surfaces and interaction states. Keep the interface unbranded. Funnel is a codename and the repository slug stays `funnel-terminal`.

## Data and MCP

- Keep Terminal thin. Use maintained provider APIs and published indicators with their original units, scope, timestamps and attribution. Display independent indicators together. Ask before creating a composite, custom score, or new data pipeline when an existing source can answer the question.
- Share instrument IDs, domain services and stored observations between browser and MCP. Keep display formatting out of those services. Use source metadata, UTC Unix milliseconds, explicit observation and retrieval times, freshness and coverage. Keep stale values timestamped and missing values null. Label fixtures and make outage states visible.
- Keep actual benchmarks distinct from ETF proxies, daily observations distinct from intraday quotes, and yields in percentages with changes in basis points. Rank within the supported comparison universe and state periods and units. Never silently substitute sources or pool currencies.
- Use the read-only [MCP contract](docs/MCP.md) for stored research and replay. Collectors own provider credentials, polling and backfill. A cold read may queue collection and return only stored coverage. Keep tool inputs, errors and outputs structured. Test browser/MCP parity, discovery, duplicate delivery and reconnects. Preserve attributable chain events, collection times and correction evidence.
- Keep Wire chronological and attributable. Link original articles and explicit related instruments. Display only permitted fields and keep discovery time distinct from publication. No generated news summaries.

## AI invocation

- Start AI work only on explicit request by default. This includes research generation, model inference, classification and extraction. A deliberate UI action, an authorized MCP tool call or an operator command may queue a one-time job. Page views, profile reads and incoming data do not start AI work.
- Run recurring AI work only when the engineer specifically instructs it. A requested job may use one-time queue alarms to finish or recover that job.

## Engineering workflow

- Follow [Architecture limits](docs/ARCHITECTURE-LIMITS.md) for database, collection and polling changes. Measure rows read and written on representative retained data. Keep public reads bounded and check the shared Cloudflare budget before expanding scheduled work.
- Respect the requested scope and preserve unrelated changes. Inspect branch, status, remotes and diff before changes. Use native Git, repository-relative paths in tracked files and focused commits with explicit staging. Check remote head before any authorized shared history rewrite.
- Run the same app and prototype features locally and on the hosted domain. Keep provider selection independent of request hostname. Label simulated data and behavior where it appears.
- Run applicable checks. For UI changes check desktop, mobile, keyboard and both color schemes. Report local tests, GitHub publication and Cloudflare deployment separately.

### Run and deploy Terminal

Use the [setup guide](docs/PERSONAL-SETUP.md) for one ignored `.dev.vars` file. Local development and the Cloudflare Worker use the same provider configuration. Keep credentials and generated output out of Git. Hosted Alpaca use requires entitlements for the dashboard and MCP.

Deploy only when requested. Use `cf` exclusively with `cloudflare.config.ts`. Verify the intended account with `npx cf auth whoami` before account operations. Run the applicable checks before deployment and verify the hosted result.

```sh
OVERVIEW_HOSTNAME=terminal.matthewhenry.dev \
  OVERVIEW_WORKER_NAME=funnel-terminal \
  ALPHA_BOARD_D1_ID="${ALPHA_BOARD_D1_ID:?Set the production Alpha D1 ID from docs/PERSONAL-SETUP.md}" \
  npx cf deploy --secrets-file .dev.vars
```
