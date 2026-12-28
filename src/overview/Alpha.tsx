import { useEffect, useState } from "react";

const tabs = ["Accumulating", "New", "Trending", "Wallets"] as const;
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
const examples: Record<Tab, { name: string; value: string; detail: string }> = {
  Accumulating: { name: "DEMO", value: "3 qualified clusters", detail: "Three example clusters increased net purchases within 25 minutes." },
  New: { name: "SAMPLE", value: "Pons v3 · 14 minutes old", detail: "An example direct launch and its same-transaction pool initialization." },
  Trending: { name: "DEMO", value: "3.2× volume", detail: "The example 15-minute volume is 3.2 times the preceding 15-minute volume." },
  Wallets: { name: "Example cluster", value: "8 of 12 completed outcomes", detail: "Each example outcome represents one wallet-token entry evaluated at six hours." },
};
const short = (id: string) => id.slice(0, 8) + "…" + id.slice(-4);

export function Alpha() {
  const [tab, setTab] = useState<Tab>("Accumulating");
  const [demo, setDemo] = useState(false);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [selected, setSelected] = useState<Launch | null>(null);
  const [page, setPage] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (demo) return;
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
        setSelected(current => current ? snapshot.launches.find(item => item.id === current.id) ?? null : null);
        setError(false);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted && !page) timer = setTimeout(refresh, 60_000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [demo, page]);

  const through = catalog?.coverage?.throughAt;
  const waiting = !catalog && !error;
  const pending = catalog?.reason === "pending_collection";
  const disconnected = catalog?.reason === "chain_launch_feed_not_connected";
  const gap = catalog && !["pending_collection", "chain_launch_feed_not_connected", "limited_protocol_coverage",
    "invalid_cursor", "cursor_expired"].includes(catalog.reason);
  return <main className="alpha-workspace" aria-labelledby="alpha-heading">
    <div className="alpha-heading">
      <div><h2 id="alpha-heading">Alpha</h2><p className="muted">Robinhood Chain</p></div>
      {import.meta.env.DEV && <button type="button" aria-pressed={demo} onClick={() => setDemo(value => !value)}>Synthetic preview</button>}
    </div>
    <nav className="alpha-tabs" aria-label="Alpha views">
      {tabs.map(item => <button key={item} type="button" aria-current={tab === item ? "page" : undefined} onClick={() => setTab(item)}>
        {item}
      </button>)}
    </nav>
    {demo ? <section className="alpha-detail" aria-label="Synthetic preview">
      <p className="muted">Synthetic example</p>
      <h3>{examples[tab].name}</h3><p>{examples[tab].value}</p><p>{examples[tab].detail}</p>
    </section> : <>
      <p className="alpha-coverage muted" role="status">{error ? "Couldn’t refresh the launch feed." : waiting ? "Reading launch coverage…" :
        pending ? "Waiting for the first scheduled chain scan." : disconnected ? "Launch collector unavailable." :
          through != null ? `Finalized Pons v3 launches through ${stamp.format(through)} · ${gap ? "Last known coverage" : "Partial chain coverage"}` :
            "Chain coverage unavailable."}</p>
      {tab === "New" ? <div className="alpha-columns">
        <section aria-label="Recent launches" className="alpha-launches">
          {catalog?.launches.length ? <table>
            <thead><tr><th scope="col">Contract</th><th scope="col">Launched</th><th scope="col">Pool</th></tr></thead>
            <tbody>{catalog.launches.map(launch => <tr key={launch.id}>
              <td><button type="button" aria-pressed={selected?.id === launch.id}
                aria-label={`Inspect ${launch.contract}`} onClick={() => setSelected(launch)}>{short(launch.contract)}</button></td>
              <td>{stamp.format(launch.launchedAt)}</td><td>{launch.pool ? "Uniswap v4" : "Unverified"}</td>
            </tr>)}</tbody>
          </table> : !waiting && <p className="muted">
            {catalog?.reason === "cursor_expired" ? "This page has expired. Return to the latest launches." : "No launches in the returned window."}
          </p>}
          {(page || catalog?.nextPage) && <div className="alpha-pages">
            {page && <button type="button" onClick={() => setPage(null)}>Latest</button>}
            {catalog?.nextPage && <button type="button" onClick={() => setPage(catalog.nextPage ?? null)}>Older</button>}
          </div>}
        </section>
        {selected && <aside className="alpha-detail" aria-label="Launch evidence">
          <h3>Launch evidence</h3>
          <dl>
            <dt>Token contract</dt><dd>{selected.contract}</dd>
            <dt>Launch submitter</dt><dd>{selected.deployer}</dd>
            <dt>Finalized block</dt><dd>{selected.block}</dd>
            {selected.pool && <><dt>Uniswap v4 pool ID</dt><dd>{selected.pool.id}</dd><dt>Hook</dt><dd>{selected.pool.hook}</dd></>}
          </dl>
          <a href={selected.sourceUrl} target="_blank" rel="noreferrer">View transaction on Blockscout</a>
        </aside>}
      </div> : <section className="alpha-detail"><h3>{tab}</h3><p className="muted">{
        tab === "Trending" ? "Volume rankings require verified swap coverage." :
          tab === "Wallets" ? "Wallet rankings require attributable trades and completed historical outcomes." :
            "Accumulation rankings require attributed swaps, qualified wallet history, and verified depth."
      }</p></section>}
    </>}
  </main>;
}
