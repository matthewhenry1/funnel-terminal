# funnel-terminal

**What is happening in financial markets right now, and what information might explain it?**

A market overview for people and agents. The browser and MCP clients will use the same observations, source timestamps and service methods.

The MVP covers 19 core instruments, Robinhood Chain and one chronological newswire. The repository name is provisional.

## First milestone

Design a working Overview with representative mock data. Put the interactive chart and wire first. A reader should be able to identify the main market moves, see potentially relevant headlines and tell how fresh the observations are within five seconds.

See [PLAN.md](./PLAN.md) for milestones and [AGENTS.md](./AGENTS.md) for engineering conventions.

## Local development

Run `npm ci`, then `npm run dev` to start the Cloudflare Worker with cf and Vite.
Open the root route to inspect the synthetic session. Use Play session to replay a quote change,
a wire headline and a token launch. The browser and `GET /api/overview?cursor=0` share
the same query. Cursors 0 through 3 select deterministic snapshots. `GET /health` checks the Worker.

Run `npm test`, `npm run typecheck` and `npm run build` before deployment.
After confirming authentication with `npx cf auth whoami`, set `OVERVIEW_HOSTNAME` to
the intended Cloudflare custom hostname when running `npx cf deploy`.

## Planned event delivery

Start with deterministic replay. When ingestion begins, use Cron Triggers for polling
and Queues for retries. A Durable Object can serialize updates, retain a replay cursor
in SQLite and notify browser and MCP subscribers after committing each change.
Use D1 for historical queries if needed. No resources are provisioned by this scaffold.
