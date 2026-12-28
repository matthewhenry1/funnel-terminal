import { discoverySnapshot, discoveryWindow, loadDiscoveryIndex, loadDiscoveryMirror } from "../market/news-discovery.js";

const minute = 60_000;

export class NewsDiscoveryLog {
  constructor(state) {
    this.state = state;
    this.storage = state.storage;
    this.pending = null;
  }

  async collect(saved) {
    const now = Date.now();
    const pollIndex = now >= (saved.nextIndex ?? 0);
    const pollMirror = now >= (saved.nextMirror ?? 0);
    if (!pollIndex && !pollMirror) return saved;

    const [index, mirror] = await Promise.all([
      pollIndex ? loadDiscoveryIndex() : null,
      pollMirror ? loadDiscoveryMirror() : null,
    ]);
    const items = new Map();
    for (const item of [...saved.items, ...(index?.items ?? []), ...(mirror?.items ?? [])]) {
      if (item.observedAt < now - discoveryWindow) continue;
      const previous = items.get(item.id);
      items.set(item.id, { ...item, observedAt: Math.min(item.observedAt, previous?.observedAt ?? item.observedAt) });
    }
    const ordered = [...items.values()].sort((a, b) => b.observedAt - a.observedAt || a.id.localeCompare(b.id));
    const failures = index ? index.available ? 0 : (saved.failures ?? 0) + 1 : saved.failures;
    const next = {
      items: ["ap:", "reuters:"].flatMap(prefix => ordered.filter(item => item.id.startsWith(prefix)).slice(0, 45))
        .sort((a, b) => b.observedAt - a.observedAt || a.id.localeCompare(b.id)),
      retrievedAt: index?.available || mirror?.available ? now : saved.retrievedAt ?? null,
      indexAvailable: index?.available ?? saved.indexAvailable ?? false,
      mirrorAvailable: mirror?.available ?? saved.mirrorAvailable ?? false,
      failures,
      nextIndex: index ? Math.max(index.retryAt ?? 0, now + minute *
        (index.available ? 30 : Math.min(120, 5 * 2 ** Math.min(failures - 1, 5)))) : saved.nextIndex,
      nextMirror: mirror ? now + 10 * minute : saved.nextMirror,
    };
    await this.storage.put("discovery", next);
    return next;
  }

  async fetch(request) {
    // All Worker locations and cron ticks share the same upstream polling budget.
    const saved = await this.storage.get("discovery");
    const scheduled = new URL(request.url).pathname === "/collect";
    if (!this.pending && (!saved || (scheduled && Date.now() >= Math.min(saved.nextIndex, saved.nextMirror)))) {
      this.pending = this.collect(saved ?? { items: [] }).finally(() => { this.pending = null; });
    }
    if (saved && this.pending) this.state.waitUntil(this.pending.catch(() => {}));
    const state = saved ?? await this.pending;
    const items = state.items.filter(item => item.observedAt >= Date.now() - discoveryWindow);
    return Response.json(discoverySnapshot(items, state.retrievedAt ?? null, state.indexAvailable, state.mirrorAvailable));
  }
}
