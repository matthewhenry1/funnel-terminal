import { InMemoryServerEventBus } from "@modelcontextprotocol/server";
import { createQueries, resourceUris, semanticSnapshot } from "./queries.js";

async function resourceVersions(services) {
  const query = createQueries(services);
  const [overview, { quotes }, activity] = await Promise.all([
    query.overview(), query.quotes(), query.tokenActivity("TENDIES"),
  ]);
  return new Map([
    [resourceUris.overview, overview.revision],
    [resourceUris.quotes, semanticSnapshot({ quotes })],
    [resourceUris.news, semanticSnapshot(overview.wire)],
    [resourceUris.activity, semanticSnapshot(activity)],
    ...quotes.map(quote => [resourceUris.quote(quote.id), semanticSnapshot(quote)]),
  ]);
}

// Each listen request gets its own watcher. No stream, timer, or Worker I/O is shared
// across invocations. A client reconnects by listening again, then rereading its data.
export function snapshotEventBus(services, { pollMs = 60_000, lifetimeMs = 300_000, onExpire } = {}) {
  const events = new InMemoryServerEventBus();
  return {
    publish: event => events.publish(event),
    subscribe(listener) {
      const unsubscribe = events.subscribe(listener);
      let active = true;
      let previous;
      let timer;
      const expiry = setTimeout(() => {
        stop();
        onExpire?.();
      }, lifetimeMs);
      function stop() {
        if (!active) return;
        active = false;
        clearTimeout(timer);
        clearTimeout(expiry);
        unsubscribe();
      }
      async function read() {
        try {
          const versions = await resourceVersions(services);
          if (!active) return;
          for (const [uri, version] of versions) {
            if (previous?.has(uri) && previous.get(uri) !== version) events.publish({ kind: "resource_updated", uri });
          }
          previous = versions;
        } catch {
          // A transport or provider failure does not advance the comparison baseline.
        }
        if (active) timer = setTimeout(read, pollMs);
      }
      void read();
      return stop;
    },
  };
}
