import { useEffect, useState } from "react";
import { AlphaActivity } from "./AlphaActivity.js";
import "./alpha-activity.css";

const tabs = ["New", "Accumulating", "Trending", "Wallets"] as const;
type Tab = typeof tabs[number];
type Launch = {
  id: string; contract: string; protocol: string; deployer: string; launchedAt: number;
  block: number; sourceUrl: string; pool: { manager: string; id: string; hook: string } | null;
};
type Catalog = {
  state: "partial" | "unavailable"; launches: Launch[]; reason: string; nextPage?: string | null;
  coverage?: { throughBlock: number | null; throughAt: number | null; lastSuccessAt: number | null };
};
const stamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const launchTime = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const examples: Record<Tab, { name: string; value: string; detail: string }> = {
  Accumulating: { name: "DEMO", value: "3 qualified clusters", detail: "Three example clusters increased net purchases within 25 minutes." },
  New: { name: "SAMPLE", value: "Pons v3 · 14 minutes old", detail: "An example direct launch and its same-transaction pool initialization." },
  Trending: { name: "DEMO", value: "3.2× volume", detail: "The example 15-minute volume is 3.2 times the preceding 15-minute volume." },
  Wallets: { name: "Example cluster", value: "8 of 12 completed outcomes", detail: "Each example outcome represents one wallet-token entry evaluated at six hours." },
};
const short = (id: string) => id.slice(0, 8) + "…" + id.slice(-4);

export function Alpha() {
  const [tab, setTab] = useState<Tab>("New");
  const [liveTab, setLiveTab] = useState<"Activity" | "New">("Activity");
  const demo = import.meta.env.DEV && new URLSearchParams(window.location.search).get("alphaPreview") === "1";
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [page, setPage] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (demo || liveTab !== "New") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch("/api/alpha/launches" + (page ? "?" + new URLSearchParams({ page }) : ""), {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        });
        if (!response.ok) throw new Error("Launch request failed");
        const snapshot: Catalog = await response.json();
        if (controller.signal.aborted) return;
        setCatalog(snapshot);
        setError(false);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted && !page) timer = setTimeout(refresh, 60_000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [demo, liveTab, page]);

  const through = catalog?.coverage?.throughAt;
  const waiting = !catalog && !error;
  const pending = catalog?.reason === "pending_collection";
  const disconnected = catalog?.reason === "chain_launch_feed_not_connected";
  const gap = catalog && !["pending_collection", "chain_launch_feed_not_connected", "limited_protocol_coverage",
    "invalid_cursor", "cursor_expired"].includes(catalog.reason);
  const selected = catalog?.launches.find(item => item.id === selectedId) ?? catalog?.launches[0];

  function inspect(launch: Launch) {
    setSelectedId(launch.id);
    if (window.matchMedia("(max-width: 760px)").matches) {
      requestAnimationFrame(() => document.getElementById("alpha-evidence-heading")?.focus());
    }
  }

  return <main className="workspace alpha-workspace" aria-label="Alpha">
    {demo ? <>
      <nav className="alpha-tabs" aria-label="Alpha preview views">
        {tabs.map(item => <button key={item} type="button" aria-current={tab === item ? "page" : undefined} onClick={() => setTab(item)}>
          {item}
        </button>)}
      </nav>
      <section className="alpha-detail alpha-preview" aria-label="Synthetic preview">
        <p className="muted">Synthetic example</p>
        <h3>{examples[tab].name}</h3>
        <p>{examples[tab].value}</p>
        <p>{examples[tab].detail}</p>
      </section>
    </> : <>
      <nav className="alpha-tabs alpha-live-tabs" aria-label="Alpha views">
        {(["Activity", "New"] as const).map(item => <button key={item} type="button"
          aria-current={liveTab === item ? "page" : undefined} onClick={() => setLiveTab(item)}>{item}</button>)}
      </nav>
      {liveTab === "Activity" ? <AlphaActivity/> : <div className="alpha-columns">
        <section aria-labelledby="alpha-launch-heading" className="alpha-launches">
          <div className="section-head">
            <h2 id="alpha-launch-heading">Recent launches</h2>
            <span className="alpha-scope">Robinhood Chain · Pons v3</span>
          </div>
          {catalog?.launches.length ? <table>
            <thead><tr><th scope="col">Contract</th><th scope="col">Launched</th><th scope="col">Pool</th></tr></thead>
            <tbody>{catalog.launches.map(launch => <tr key={launch.id} className={selected?.id === launch.id ? "selected" : ""}>
              <th scope="row"><button type="button" className="alpha-row-action" aria-pressed={selected?.id === launch.id}
                aria-label={`Inspect ${launch.contract}`} onClick={() => inspect(launch)}>{short(launch.contract)}</button></th>
              <td><time dateTime={new Date(launch.launchedAt).toISOString()} title={stamp.format(launch.launchedAt)}>
                {launchTime.format(launch.launchedAt)}</time></td>
              <td>{launch.pool ? "Uniswap v4" : "Unverified"}</td>
            </tr>)}</tbody>
          </table> : catalog?.reason === "cursor_expired" ? <p className="muted">This page has expired.</p> :
            catalog?.state === "partial" && through != null && <p className="muted">No launches in this window.</p>}
          <p className="alpha-coverage" role="status">{error ? "Couldn’t refresh the launch feed." : waiting ? "Loading launches…" :
            pending ? "Waiting for the first scheduled chain scan." : disconnected ? "Launch collector unavailable." :
              through != null ? `Finalized through ${stamp.format(through)} · ${gap ? "Last known coverage" : "Partial coverage"}` :
                "Chain coverage unavailable."}</p>
          {(page || catalog?.nextPage) && <div className="alpha-pages">
            {page && <button type="button" onClick={() => setPage(null)}>Latest</button>}
            {catalog?.nextPage && <button type="button" onClick={() => setPage(catalog.nextPage ?? null)}>Older</button>}
          </div>}
        </section>
        {selected && <aside className="alpha-detail" aria-labelledby="alpha-evidence-heading">
          <div className="section-head">
            <h2 id="alpha-evidence-heading" tabIndex={-1}>Launch evidence</h2>
            <a href={selected.sourceUrl} target="_blank" rel="noreferrer">View transaction ↗</a>
          </div>
          <dl>
            <div><dt>Token contract</dt><dd><code>{selected.contract}</code></dd></div>
            <div><dt>Launch submitter</dt><dd><code>{selected.deployer}</code></dd></div>
            <div><dt>Launched</dt><dd>{stamp.format(selected.launchedAt)}</dd></div>
            <div><dt>Finalized block</dt><dd>{selected.block.toLocaleString()}</dd></div>
            {selected.pool && <>
              <div><dt>Uniswap v4 pool ID</dt><dd><code>{selected.pool.id}</code></dd></div>
              <div><dt>Hook</dt><dd><code>{selected.pool.hook}</code></dd></div>
            </>}
          </dl>
        </aside>}
      </div>}
    </>}
  </main>;
}
