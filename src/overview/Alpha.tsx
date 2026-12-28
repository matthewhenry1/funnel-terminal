import { useEffect, useState } from "react";
import type { MouseEvent } from "react";
import type { z } from "zod";
import type { alphaActivity, alphaToken, launches } from "../mcp/contracts.js";
import { AlphaResearchDetail, FlowValue, TokenGlyph, age, short, stamp } from "./AlphaActivity.js";
import "./alpha-activity.css";

type Catalog = z.infer<typeof launches>;
type Activity = z.infer<typeof alphaActivity>;
type Token = z.infer<typeof alphaToken>;
type Flow = Activity["rows"][number];
type Tab = "New" | "Pool activity";

const previewTabs = ["New", "Accumulating", "Trending", "Wallets"] as const;
const previewRecords = {
  New: "SAMPLE · Pons v3 launch 14 minutes ago",
  Accumulating: "DEMO · Three example clusters bought on net within 25 minutes",
  Trending: "DEMO · 3.2× volume in two consecutive 15-minute windows",
  Wallets: "Example cluster · Eight of 12 completed six-hour outcomes",
};
const alphaMaxFinalityLagMs = 30 * 60_000;

export function useAlphaData<T>(key: string | null, interval = 60_000) {
  const [snapshot, setSnapshot] = useState<{ key: string; data: T } | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch(key!, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) });
        if (!response.ok) throw new Error("Alpha response unavailable");
        const data: T = await response.json();
        if (!controller.signal.aborted) {
          setSnapshot({ key: key!, data });
          setErrorKey(null);
        }
      } catch {
        if (!controller.signal.aborted) setErrorKey(key);
      } finally {
        if (interval && !controller.signal.aborted) timer = setTimeout(refresh, interval);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [key, interval]);
  return { data: snapshot?.key === key ? snapshot?.data ?? null : null, error: key != null && errorKey === key };
}

function coverageLabel(catalog: Catalog | null, activity: Activity | null, tab: Tab) {
  if (tab === "Pool activity") {
    if (!activity) return "Loading activity";
    if (activity.status === "stale") return "Last retained activity";
    if (activity.status === "unavailable") return "Activity unavailable";
    return activity.complete ? "Finalized target window" : "Partial activity window";
  }
  if (!catalog) return "Loading launches";
  if (catalog.reason === "cursor_expired") return "Page expired";
  if (catalog.reason === "pending_collection") return "Waiting for the first scan";
  return catalog.state === "unavailable" ? "Launch data unavailable" : "Pons v3 coverage";
}

export function Alpha({ tokenId, onSelectToken }: { tokenId?: string | null; onSelectToken?: (id: string) => void }) {
  const [tab, setTab] = useState<Tab>("New");
  const [preview, setPreview] = useState<typeof previewTabs[number]>("New");
  const [page, setPage] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const demo = new URLSearchParams(window.location.search).get("alphaPreview") === "1";
  const pageQuery = page ? "?" + new URLSearchParams({ page, limit: "25" }) : "?limit=25";
  const catalogResult = useAlphaData<Catalog>(demo ? null : "/api/alpha/launches" + pageQuery, page ? 0 : 60_000);
  const activityResult = useAlphaData<Activity>(demo ? null : "/api/alpha/activity");
  const { data: catalog } = catalogResult;
  const { data: activity } = activityResult;
  const flowById = new Map(activity?.rows.map(row => [row.token, row]));
  const launchesById = new Map(catalog?.launches.map(launch => [launch.id, launch]));
  const recent = catalog?.launches.map(launch => ({ id: launch.id, contract: launch.contract,
    identity: launch.identity, launchedAt: launch.launchedAt, flow: flowById.get(launch.id) })) ?? [];
  const flows = [...(activity?.rows ?? [])].sort((left, right) => {
    if (left.rank !== null && right.rank !== null) return left.rank - right.rank;
    if (left.rank !== null) return -1;
    if (right.rank !== null) return 1;
    return right.launchedAt - left.launchedAt || left.token.localeCompare(right.token);
  }).map(flow => ({ id: flow.token, contract: flow.contract,
    identity: flow.identity ?? launchesById.get(flow.token)?.identity, launchedAt: flow.launchedAt, flow }));
  const source = tab === "New" ? recent : flows;
  const needle = filter.trim().toLowerCase();
  const addressFilter = /^(?:4663:)?(0x[0-9a-f]{4,40})$/.exec(needle)?.[1];
  const rows = source.filter(row => {
    if (addressFilter) return row.contract.startsWith(addressFilter);
    const names = [row.identity?.name, row.identity?.symbol];
    return names.some(Boolean) && [...names, row.contract].some(value => value?.toLowerCase().includes(needle));
  });
  const contractId = addressFilter?.length === 42 ? `4663:${addressFilter}` : null;
  const selected = contractId ?? tokenId ?? rows[0]?.id ?? null;
  const selectedRow = source.find(row => row.id === selected);
  const detail = useAlphaData<Token>(!demo && selected ? "/api/alpha/token?" + new URLSearchParams({ id: selected }) : null);
  const throughAt = tab === "New" ? catalog?.coverage?.throughAt : activity?.throughAt;
  const displayAgeAt = Date.now();
  const finalityDelayed = throughAt != null && displayAgeAt - throughAt > alphaMaxFinalityLagMs;
  const refreshDelayed = tab === "New"
    ? catalogResult.error || (catalog?.state === "partial" && catalog.reason !== "limited_protocol_coverage")
    : activityResult.error || activity?.status === "stale";
  const label = finalityDelayed ? "Finalized feed delayed" : refreshDelayed ? "Refresh delayed" : coverageLabel(catalog, activity, tab);
  const observed = throughAt != null && !finalityDelayed && !refreshDelayed && (tab === "New" || activity?.complete);

  function inspect(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (!onSelectToken || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    onSelectToken(id);
    if (window.matchMedia("(max-width: 760px)").matches) {
      requestAnimationFrame(() => document.getElementById("alpha-token-title")?.focus());
    }
  }

  if (demo) return <main className="workspace alpha-workspace alpha-research" aria-label="Alpha">
    <header className="alpha-masthead"><h1 className="visually-hidden">Alpha</h1><p>Synthetic preview</p></header>
    <nav className="alpha-tabs" aria-label="Alpha preview views">
      {previewTabs.map(item => <button type="button" key={item} aria-current={preview === item ? "page" : undefined}
        onClick={() => setPreview(item)}>{item}</button>)}
    </nav>
    <p className="alpha-empty">{previewRecords[preview]}</p>
  </main>;

  return <main className="workspace alpha-workspace alpha-research" aria-label="Alpha">
    <header className="alpha-masthead">
      <h1 className="visually-hidden">Alpha</h1>
      <p>Robinhood Chain · Pons v3</p>
      <div className="alpha-network" aria-label="Discovery coverage" role="status">
        <strong><span data-state={observed ? "observed" : "partial"}/>{label}</strong>
        <span>{throughAt ? <>Finalized through <time dateTime={new Date(throughAt).toISOString()}>{stamp.format(throughAt)}</time>
          {finalityDelayed && <> · {age(throughAt, displayAgeAt)} ago</>}</> : "Robinhood Chain · 4663"}</span>
      </div>
    </header>
    <div className="alpha-research-grid">
      <section className="alpha-directory" aria-label="Discover tokens">
        <div className="alpha-directory-controls">
          <nav className="alpha-tabs" aria-label="Alpha views">
            {(["New", "Pool activity"] as const).map(item => <button key={item} type="button"
              aria-current={tab === item ? "page" : undefined} onClick={() => setTab(item)}>{item}</button>)}
          </nav>
          <label className="alpha-search"><span className="visually-hidden">Filter listed tokens</span>
            <input type="search" placeholder="Name, ticker or address" value={filter} onChange={event => setFilter(event.target.value)}/>
          </label>
        </div>
        <div className="alpha-table-wrap">
          {rows.length ? <table className="alpha-directory-table">
            <thead><tr><th scope="col">Token</th><th scope="col">Age</th><th scope="col">Net pool flow</th>
              <th scope="col" className="alpha-table-swaps">Buys / sells</th></tr></thead>
            <tbody>{rows.map(row => <tr key={row.id} className={row.id === selected ? "selected" : undefined}>
              <th scope="row"><a href={"/alpha/" + row.id} onClick={event => inspect(event, row.id)}
                aria-current={row.id === selected ? "page" : undefined} className="alpha-token-link">
                <TokenGlyph identity={row.identity} contract={row.contract}/>
                <span><strong>{row.identity?.name ?? row.identity?.symbol ?? short(row.contract)}</strong>
                  <small>{row.identity?.symbol && row.identity.name && row.identity.symbol !== row.identity.name ? row.identity.symbol + " · " : ""}
                    {row.identity?.name || row.identity?.symbol ? short(row.contract) : "Contract"}</small></span>
              </a></th>
              <td><time dateTime={new Date(row.launchedAt).toISOString()} title={stamp.format(row.launchedAt)}>{age(row.launchedAt, displayAgeAt)}</time></td>
              <td><FlowValue flow={row.flow}/></td>
              <td className="alpha-table-swaps">{flowCount(row.flow)}</td>
            </tr>)}</tbody>
          </table> : <p className="alpha-empty">{contractId ? "See the token details for this contract."
            : needle && (catalog || activity) ? "No listed token matches this filter."
            : source.length ? "No named tokens in this view. Search by contract address."
            : tab === "New" && catalog?.state === "partial" ? "No launches in this page."
            : tab === "Pool activity" && activity?.status === "unavailable" ? "Waiting for covered pool activity."
            : refreshDelayed ? "Couldn’t refresh this feed." : label}</p>}
        </div>
        <footer className="alpha-directory-footer">
          <span>{rows.length ? `${rows.length} shown` : "Robinhood Chain"}
            {tab === "Pool activity" && activity?.fromAt && activity.throughAt
              ? ` · ${Math.round((activity.throughAt - activity.fromAt) / 60_000)}m sample` : ""}</span>
          {tab === "New" && (page || catalog?.nextPage) && <div className="alpha-pages">
            {page && <button type="button" onClick={() => setPage(null)}>Latest</button>}
            {catalog?.nextPage && <button type="button" onClick={() => setPage(catalog.nextPage ?? null)}>Older</button>}
          </div>}
        </footer>
      </section>
      <AlphaResearchDetail key={selected ?? "empty"} token={detail.data} selected={selectedRow} error={detail.error} pending={Boolean(selected && !detail.data)}/>
    </div>
  </main>;
}

function flowCount(flow: Flow | undefined) {
  return flow?.buys || flow?.sells ? `${flow.buys} / ${flow.sells}` : flow?.unrankedReason && flow.unrankedReason !== "incomplete_window"
    && flow.unrankedReason !== "stale_window" && flow.unrankedReason !== "ambiguous_flow" ? "0 / 0" : "—";
}
