import { discoverySnapshot, discoveryWindow, loadArticleArchive, loadDiscoveryIndex, loadDiscoveryMirror, loadArticleList, articleListSnapshot } from "../market/news-discovery.js";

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

  async collectArticles(saved, seed) {
    const now = Date.now();
    const archiveAnchor = saved.archiveAnchor ?? Math.floor(now / (15 * minute)) * 15 * minute - 15 * minute;
    const offset = saved.archiveOffset ?? 0;
    const archive = seed && offset < 8 ? loadArticleArchive(
      archiveAnchor - Math.floor(offset / 2) * 15 * minute + (offset % 2 + 1) * minute, now).catch(() => []) : [];
    const result = await loadArticleList(saved, now).catch(error => {
      const match = /internal error|ssl|certificate|peer|tls|proxy|connection refused|network|unsupported|fetch failed|could not|disconnected|redirect|dns|no such host/i.exec(error?.message);
      console.warn("GDELT Article List", error.name, match?.[0]?.toLowerCase() ?? "request or response error");
      return { available: false };
    });
    const items = new Map((saved.items ?? []).filter(item => item.observedAt >= now - discoveryWindow)
      .map(item => [item.id, item]));
    for (const item of [...await archive, ...(result.items ?? [])]) {
      const prior = items.get(item.id);
      items.set(item.id, prior ? { ...prior, observedAt: Math.min(item.observedAt, prior.observedAt) } : item);
    }
    const counts = new Map();
    const retained = [...items.values()].sort((a, b) => b.observedAt - a.observedAt || a.id.localeCompare(b.id))
      .filter(item => {
        const publisher = item.id.split(":")[1];
        const count = counts.get(publisher) ?? 0;
        counts.set(publisher, count + 1);
        return count < 16;
      });
    const failures = result.available ? 0 : (saved.failures ?? 0) + 1;
    const next = { ...saved, items: retained, available: result.available, checkedAt: now,
      httpStatus: result.status ?? null, failures,
      eligible: result.items?.length ?? (result.available ? saved.eligible : null),
      ...(seed && offset < 8 && { archiveAnchor, archiveOffset: offset + 1 }),
      retrievedAt: result.available || result.items !== undefined ? now : saved.retrievedAt,
      ...(result.items !== undefined && { etag: result.etag, lastModified: result.lastModified }),
      nextPoll: Math.max(result.retryAt ?? 0, now + minute * (failures ? Math.min(30, 2 ** Math.min(failures, 5)) : 2)),
    };
    await this.storage.put("personal-discovery", next);
    return next;
  }

  async articleSnapshot(collect, seed) {
    const saved = await this.storage.get("personal-discovery");
    if (collect && !this.articlePending && (!saved || Date.now() >= saved.nextPoll)) {
      this.articlePending = this.collectArticles(saved ?? {}, seed).finally(() => { this.articlePending = null; });
    }
    if (saved && this.articlePending) this.state.waitUntil(this.articlePending.catch(() => {}));
    return Response.json(articleListSnapshot(saved ?? (collect ? await this.articlePending : undefined)));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/articles") return this.articleSnapshot(url.searchParams.has("collect"), url.searchParams.has("seed"));
    // All Worker locations and cron ticks share the same upstream polling budget.
    const saved = await this.storage.get("discovery");
    const scheduled = url.pathname === "/collect";
    if (!this.pending && (!saved || (scheduled && Date.now() >= Math.min(saved.nextIndex, saved.nextMirror)))) {
      this.pending = this.collect(saved ?? { items: [] }).finally(() => { this.pending = null; });
    }
    if (saved && this.pending) this.state.waitUntil(this.pending.catch(() => {}));
    const state = saved ?? await this.pending;
    const items = state.items.filter(item => item.observedAt >= Date.now() - discoveryWindow);
    return Response.json(discoverySnapshot(items, state.retrievedAt ?? null, state.indexAvailable, state.mirrorAvailable));
  }
}
