import { useEffect, useState } from "react";
import type { MouseEvent } from "react";
import type { z } from "zod";
import type { alphaActivity, alphaToken, curatedMarketDirectorySchema, launches } from "../mcp/contracts.js";
import { AlphaResearchDetail, FlowValue, TokenGlyph, age, hasPoolFlow, short, stamp } from "./AlphaActivity.js";
import { CuratedMarketDetail, marketPrice } from "./CuratedMarketDetail.js";
import type { CuratedMarket } from "./CuratedMarketDetail.js";
import { activityWindows, previewMarkets } from "./alpha-preview.js";
import type { ActivityWindow, PreviewMarket } from "./alpha-preview.js";
import "./alpha-activity.css";

type Catalog = z.infer<typeof launches>;
type Activity = z.infer<typeof alphaActivity>;
type Token = z.infer<typeof alphaToken>;
type Flow = Activity["rows"][number];
type Tab = "Markets" | "New" | "Pool activity";

type View = Tab | "Preview";
type Column = "token" | "network" | "market" | "age" | "swaps" | "flow" | "price" | "change" | "volume" | "liquidity" | "marketCap" | "fdv" | "coverage";
type Sort = { column: Column; direction: "ascending" | "descending" };
type DirectoryRow = {
  id: string;
  contract?: string;
  identity?: Pick<NonNullable<Catalog["launches"][number]["identity"]>, "name" | "symbol"> | null;
  network: string;
  venue: string | null;
  launchedAt?: number;
  flow?: Flow;
  curated?: CuratedMarket;
  preview?: PreviewMarket;
};

const views = [["Markets", "Covered pools"], ["New", "New"], ["Pool activity", "Pool activity"], ["Preview", "Cross-chain preview"]] as const;
const curatedColumns: Column[] = ["token", "network", "market", "price", "swaps", "coverage"];
const liveColumns: Column[] = ["token", "network", "market", "age", "swaps", "flow"];
const previewColumns: Column[] = ["token", "network", "market", "price", "change", "swaps", "volume", "liquidity", "marketCap", "fdv"];
const labels: Record<Column, string> = {
  token: "Token", network: "Network", market: "Market", age: "Age", swaps: "Swaps", flow: "Net flow",
  price: "Price", change: "Change", volume: "Volume", liquidity: "Liquidity", marketCap: "Market cap", fdv: "FDV",
  coverage: "Finalized at",
};
const alphaMaxFinalityLagMs = 30 * 60_000;
const dollars = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumSignificantDigits: 5 });
const compactDollars = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });
const signedChange = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero", maximumFractionDigits: 2 });
const counts = new Intl.NumberFormat();
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const change = (value: number) => signedChange.format(value) + "%";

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

function coverageLabel(catalog: Catalog | null, activity: Activity | null, tab: View) {
  if (tab === "Pool activity") {
    if (!activity) return "Loading activity";
    if (activity.status === "stale") return "Last retained activity";
    if (activity.status === "unavailable") return "Activity unavailable";
    return activity.complete ? "Finalized activity" : "Partial activity";
  }
  if (!catalog) return "Loading launches";
  if (catalog.reason === "cursor_expired") return "Page expired";
  if (catalog.reason === "pending_collection") return "Waiting for the first scan";
  return catalog.state === "unavailable" ? "Launch data unavailable" : "Finalized launches";
}

function tokenLabel(row: DirectoryRow) {
  return row.identity?.name ?? row.identity?.symbol ?? (row.contract ? short(row.contract) : row.id);
}

function sortValue(row: DirectoryRow, column: Column, windowIndex: number) {
  const preview = row.preview;
  switch (column) {
    case "token": return tokenLabel(row);
    case "network": return row.network;
    case "market": return row.venue;
    case "coverage": return row.curated?.anchor?.at ?? null;
    case "age": return row.launchedAt === undefined ? null : -row.launchedAt;
    case "swaps": return preview ? preview.swaps[windowIndex] :
      hasPoolFlow(row.flow) ? row.flow.buys + row.flow.sells : null;
    case "flow": return hasPoolFlow(row.flow) ? BigInt(row.flow.netWei) : null;
    case "change":
    case "volume": return preview?.[column][windowIndex] ?? null;
    default: return preview?.[column] ?? null;
  }
}

function compareRows(left: DirectoryRow, right: DirectoryRow, sort: Sort, windowIndex: number) {
  const a = sortValue(left, sort.column, windowIndex);
  const b = sortValue(right, sort.column, windowIndex);
  if (a === null) return b === null ? collator.compare(left.id, right.id) : 1;
  if (b === null) return -1;
  const order = typeof a === "string" && typeof b === "string" ? collator.compare(a, b) : a < b ? -1 : a > b ? 1 : 0;
  return order ? (sort.direction === "ascending" ? order : -order) : collator.compare(left.id, right.id);
}

function MarketCell({ row, column, windowIndex, now }: { row: DirectoryRow; column: Column; windowIndex: number; now: number }) {
  const preview = row.preview;
  const curated = row.curated;
  if (curated && column === "coverage") return <>{curated.anchor ? stamp.format(curated.anchor.at) : "—"}
    {curated.state === "stale" ? " · retained" : ""}</>;
  if (curated && column === "price") return curated.price ? <span title={stamp.format(curated.price.at)}>
    {marketPrice(curated.price.value, curated.quoteUnit)}</span> : "—";
  if (curated && column === "swaps") return curated.history?.scanned != null ? counts.format(curated.history.swaps.length) : "—";
  const value = sortValue(row, column, windowIndex);
  if (column === "flow") return <FlowValue flow={row.flow}/>;
  if (value === null) return <span className="muted">—</span>;
  if (column === "network") return row.network;
  if (column === "market") return <>{(curated || preview) && <span className="alpha-pair-quote">{curated?.quoteUnit ?? preview?.quote}</span>}{row.venue}</>;
  if (column === "age" && row.launchedAt !== undefined) return <time dateTime={new Date(row.launchedAt).toISOString()}
    title={stamp.format(row.launchedAt)}>{age(row.launchedAt, now)}</time>;
  if (typeof value !== "number") return null;
  if (column === "swaps") return <span title={row.flow ? `${row.flow.buys} buys / ${row.flow.sells} sells` : undefined}>{counts.format(value)}</span>;
  if (column === "change") return <span className={value > 0 ? "up" : value < 0 ? "down" : undefined}>{change(value)}</span>;
  return column === "price" ? dollars.format(value) : compactDollars.format(value);
}

function focusAfterUpdate(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

function plainClick(event: MouseEvent<HTMLAnchorElement>) {
  return !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
}

export function Alpha({ tokenId, onSelectToken }: { tokenId?: string | null; onSelectToken?: (id: string | null) => void }) {
  const [tab, setTab] = useState<View>(() =>
    tokenId ? "New" : new URLSearchParams(window.location.search).get("alphaPreview") === "1" ? "Preview" : "Markets");
  const [poolId, setPoolId] = useState(() => new URLSearchParams(location.search).get("pool"));
  const [page, setPage] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [network, setNetwork] = useState("");
  const [activeOnly, setActiveOnly] = useState(false);
  const [minLiquidity, setMinLiquidity] = useState(0);
  const [activityWindow, setActivityWindow] = useState<ActivityWindow>("1h");
  const [sort, setSort] = useState<Sort | null>(null);
  const [sampleId, setSampleId] = useState<string | null>(null);
  const demo = tab === "Preview" && !tokenId;
  const curated = tab === "Markets" && !tokenId;
  const marketRead = useAlphaData<z.infer<typeof curatedMarketDirectorySchema>>(curated ? "/api/alpha/markets" : null);
  const market = curated && poolId ? marketRead.data?.markets.find(item => item.id === poolId) : undefined;
  const windowIndex = activityWindows.indexOf(activityWindow);
  const pageQuery = "?" + new URLSearchParams({ limit: "100", ...(page ? { page } : {}) });
  const catalogResult = useAlphaData<Catalog>(demo || curated ? null : "/api/alpha/launches" + pageQuery, page ? 0 : 60_000);
  const activityResult = useAlphaData<Activity>(demo || curated ? null : "/api/alpha/activity");
  const { data: catalog } = catalogResult;
  const { data: activity } = activityResult;
  const flowById = new Map(activity?.rows.map(row => [row.token, row]));
  const launchesById = new Map(catalog?.launches.map(launch => [launch.id, launch]));
  const recent: DirectoryRow[] = catalog?.launches.map(launch => ({ id: launch.id, contract: launch.contract,
    identity: launch.identity, network: catalog.chain, venue: launch.pool ? "Uniswap v4" : null,
    launchedAt: launch.launchedAt, flow: flowById.get(launch.id) })) ?? [];
  const flows: DirectoryRow[] = [...(activity?.rows ?? [])].sort((left, right) =>
    (left.rank ?? Number.MAX_SAFE_INTEGER) - (right.rank ?? Number.MAX_SAFE_INTEGER) ||
    right.launchedAt - left.launchedAt || left.token.localeCompare(right.token)
  ).map(flow => ({ id: flow.token, contract: flow.contract, identity: flow.identity ?? launchesById.get(flow.token)?.identity,
    network: activity!.chain, venue: "Uniswap v4", launchedAt: flow.launchedAt, flow }));
  const samples: DirectoryRow[] = previewMarkets.map(preview => ({ id: preview.id,
    identity: { name: preview.name, symbol: preview.symbol },
    network: preview.network, venue: preview.venue, preview }));
  const covered: DirectoryRow[] = marketRead.data?.markets.map(item => ({ id: item.id, contract: item.token,
    identity: item.identity, network: item.network, venue: item.venue, curated: item })) ?? [];
  const source = demo ? samples : curated ? covered : tab === "Pool activity" ? flows : recent;
  const networks = [...new Set(demo || curated ? source.map(row => row.network) :
    [catalog?.chain, activity?.chain].filter(value => value !== undefined))].sort();
  const needle = filter.trim().toLowerCase();
  const addressFilter = /^(?:4663:)?(0x[0-9a-f]{4,40})$/.exec(needle)?.[1];
  const lookupId = !demo && !curated && addressFilter?.length === 42 ? `4663:${addressFilter}` : null;
  const rows = source.filter(row => {
    if (network && row.network !== network) return false;
    if (!demo && activeOnly && !(row.curated?.history?.swaps.length || row.flow?.buys || row.flow?.sells)) return false;
    if (demo && (row.preview?.liquidity ?? 0) < minLiquidity) return false;
    if (addressFilter) return row.contract?.startsWith(addressFilter);
    const names = [row.identity?.name, row.identity?.symbol];
    return (names.some(Boolean) || (curated && needle.length >= 8 && row.contract?.toLowerCase().startsWith(needle))) &&
      [...names, row.contract].some(value => value?.toLowerCase().includes(needle));
  });
  const activeSort: Sort | null = sort ?? (demo ? { column: "volume", direction: "descending" } :
    tab === "New" ? { column: "age", direction: "ascending" } : null);
  if (activeSort) rows.sort((a, b) => compareRows(a, b, activeSort, windowIndex));

  const selectedRow = tokenId ? [...recent, ...flows].find(row => row.id === tokenId) : undefined;
  const detail = useAlphaData<Token>(tokenId ? "/api/alpha/token?" + new URLSearchParams({ id: tokenId }) : null);
  const sample = demo && sampleId ? previewMarkets.find(row => row.id === sampleId) : undefined;
  const throughAt = tab === "Pool activity" ? activity?.throughAt : catalog?.coverage?.throughAt;
  const now = Date.now();
  const finalityDelayed = throughAt != null && now - throughAt > alphaMaxFinalityLagMs;
  const refreshDelayed = tab === "Pool activity" ? activityResult.error || activity?.status === "stale"
    : catalogResult.error || (catalog?.state === "partial" && catalog.reason !== "limited_protocol_coverage");
  const coverage = finalityDelayed ? "Finalized feed delayed" : refreshDelayed ? "Refresh delayed" : coverageLabel(catalog, activity, tab);
  const sampleMinutes = activity?.fromAt != null && activity.throughAt != null
    ? Math.round((activity.throughAt - activity.fromAt) / 60_000) : null;
  const retainedFlow = activity?.status === "stale" || (activity?.throughAt != null && now - activity.throughAt > alphaMaxFinalityLagMs);
  const columns = demo ? previewColumns : curated ? curatedColumns : liveColumns;

  useEffect(() => {
    function onHistory() {
      const url = new URL(location.href);
      const selected = url.searchParams.get("pool");
      setPoolId(selected);
      if (selected) setTab("Markets");
      else if (url.searchParams.get("alphaPreview") === "1") setTab("Preview");
    }
    window.addEventListener("popstate", onHistory);
    return () => window.removeEventListener("popstate", onHistory);
  }, []);

  function changeView(view: View) {
    if (view === tab) return;
    setNetwork("");
    setTab(view);
    setSort(null);
    setPoolId(null);
    const url = new URL(location.href);
    url.searchParams.delete("pool");
    if (view === "Preview") url.searchParams.set("alphaPreview", "1");
    else url.searchParams.delete("alphaPreview");
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  }

  function selectPool(id: string | null) {
    setPoolId(id);
    const path = id ? `/alpha?${new URLSearchParams({ pool: id })}` : "/alpha";
    if (id) history.pushState(history.state, "", path);
    else history.replaceState(history.state, "", path);
    focusAfterUpdate(id ? "alpha-token-title" : "alpha-filter");
  }

  function changeSort(column: Column) {
    const ascending = ["token", "network", "market", "age"].includes(column);
    const direction = activeSort?.column === column
      ? activeSort.direction === "ascending" ? "descending" : "ascending"
      : ascending ? "ascending" : "descending";
    setSort({ column, direction });
  }

  function inspect(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (!onSelectToken || !plainClick(event)) return;
    event.preventDefault();
    onSelectToken(id);
    focusAfterUpdate("alpha-token-title");
  }

  return <main className="workspace alpha-workspace alpha-research" aria-label="Alpha">
    <h1 className="visually-hidden">Alpha</h1>
    {tokenId || sample || (curated && poolId) ? <div className="alpha-detail-view">
      <nav className="alpha-detail-nav" aria-label="Discovery">
        {curated && poolId ? <a href="/alpha" onClick={event => {
          if (!plainClick(event)) return;
          event.preventDefault();
          selectPool(null);
        }}>← Covered pools</a> : sample ? <button type="button" onClick={() => { setSampleId(null); focusAfterUpdate("alpha-filter"); }}>← All tokens</button>
          : <a href="/alpha" onClick={event => {
            if (!onSelectToken || !plainClick(event)) return;
            event.preventDefault();
            onSelectToken(null);
            focusAfterUpdate("alpha-filter");
          }}>← All tokens</a>}
        {sample && <span>Simulated data</span>}
      </nav>
      {curated && poolId ? market ? <CuratedMarketDetail market={market}/> : <p className="alpha-empty" role="status">
        {marketRead.error ? "Couldn’t refresh the pool snapshot." : marketRead.data ? "This pool is outside the covered catalog." : "Loading chain evidence…"}</p>
        : sample ? <PreviewDetail market={sample} windowIndex={windowIndex}/> :
        <AlphaResearchDetail key={tokenId} token={detail.data} selected={selectedRow} error={detail.error} pending={!detail.data}/>}
    </div> : <section className="alpha-directory" aria-label="Discover tokens">
      <header className="alpha-directory-controls">
        <nav className="alpha-tabs" aria-label="Alpha views">
          {views.map(([view, label]) => <button key={view} type="button" aria-current={tab === view ? "page" : undefined}
            onClick={() => changeView(view)}>{label}</button>)}
        </nav>
        <div className="alpha-filters">
          <input id="alpha-filter" type="search" aria-label="Filter listed tokens" placeholder={demo ? "Name or ticker" : "Name, ticker or address"} value={filter}
            onChange={event => setFilter(event.target.value)}/>
          <select aria-label="Network" value={network} onChange={event => setNetwork(event.target.value)}>
            <option value="">All networks</option>
            {networks.map(value => <option value={value} key={value}>{value}</option>)}
          </select>
          {demo ? <select aria-label="Activity window" value={activityWindow} onChange={event => setActivityWindow(event.target.value as ActivityWindow)}>
            {activityWindows.map(item => <option key={item} value={item}>{item} window</option>)}
          </select> : <select aria-label="Pool activity filter" value={activeOnly ? "active" : ""} onChange={event => setActiveOnly(event.target.value === "active")}>
            <option value="">Any activity</option><option value="active">With swaps</option>
          </select>}
          {demo && <select aria-label="Minimum liquidity" value={minLiquidity} onChange={event => setMinLiquidity(Number(event.target.value))}>
            <option value={0}>Any liquidity</option><option value={100_000}>$100K+ liquidity</option>
            <option value={1_000_000}>$1M+ liquidity</option><option value={5_000_000}>$5M+ liquidity</option>
          </select>}
        </div>
      </header>
      {demo && <p className="alpha-preview-notice"><strong>Simulated data</strong></p>}
      <div className="alpha-table-wrap">
        {rows.length ? <table className={`alpha-directory-table ${demo ? "alpha-preview-table" : curated ? "alpha-curated-table" : ""}`}>
          <thead><tr>{columns.map(column => <th key={column} scope="col" className={`alpha-col-${column}`}
            aria-sort={activeSort?.column === column ? activeSort.direction : undefined}>
            {curated && column === "price" ? "Native price" : curated && column === "swaps" ? "Sampled swaps" :
              <button type="button" onClick={() => changeSort(column)}>
              {demo && ["change", "swaps", "volume"].includes(column) ? `${activityWindow} ${labels[column].toLowerCase()}` : labels[column]}
              {activeSort?.column === column && <span aria-hidden="true">{activeSort.direction === "ascending" ? "↑" : "↓"}</span>}
            </button>}
          </th>)}</tr></thead>
          <tbody>{rows.map(row => {
            const identity = <><TokenGlyph identity={row.identity} contract={row.contract ?? row.id}/>
              <span><strong>{tokenLabel(row)}</strong>
                <small>{[row.identity?.symbol && row.identity.symbol !== tokenLabel(row) ? row.identity.symbol : null,
                  row.contract && (row.identity?.name || row.identity?.symbol) ? short(row.contract) : null]
                  .filter(Boolean).join(" · ")}<span className="alpha-token-network">{row.network}</span></small></span></>;
            return <tr key={row.id}>
              <th scope="row">{row.curated ? <a className="alpha-token-link" href={`/alpha?${new URLSearchParams({ pool: row.id })}`}
                onClick={event => { if (plainClick(event)) { event.preventDefault(); selectPool(row.id); } }}>{identity}</a>
                : row.preview ? <button className="alpha-token-link" type="button"
                onClick={() => { setSampleId(row.id); focusAfterUpdate("alpha-token-title"); }}>{identity}</button>
                : <a className="alpha-token-link" href={`/alpha/${row.id}`} onClick={event => inspect(event, row.id)}>{identity}</a>}</th>
              {columns.slice(1).map(column => <td className={`alpha-col-${column}`} key={column}>
                <MarketCell row={row} column={column} windowIndex={windowIndex} now={now}/>
              </td>)}
            </tr>;
          })}</tbody>
        </table> : <p className="alpha-empty">
          {lookupId ? <a href={`/alpha/${lookupId}`} onClick={event => inspect(event, lookupId)}>Look up this contract</a>
            : needle || network || (demo ? minLiquidity > 0 : activeOnly) ? "No tokens match these filters."
            : curated && marketRead.data ? source.every(row => row.curated?.reason === "pending_collection")
              ? "Waiting for the first finalized pool snapshots." : "No named pools are available. Search by token address."
            : source.length ? "No named tokens in this view. Search by contract address."
            : curated ? marketRead.error ? "Couldn’t refresh the pool snapshots." : "Loading covered pools."
            : tab === "New" && catalog?.state === "partial" ? "No launches on this page." : coverage}</p>}
      </div>
      <footer className="alpha-directory-footer">
        <div className="alpha-result-context">
          <span>{rows.length} shown{!demo && tab === "New" && (page || catalog?.nextPage) ? " on this page" : ""}</span>
          {curated && <span role="status">{marketRead.error ? "Pool refresh delayed" : "Public RPC · Native units · Bounded swap samples"}</span>}
          {!demo && !curated && <span role="status">{coverage}{throughAt != null && <>
            {" · "}<time dateTime={new Date(throughAt).toISOString()} title={stamp.format(throughAt)}>
              {finalityDelayed ? age(throughAt, now) + " ago" : stamp.format(throughAt)}</time></>}</span>}
          {!demo && !curated && sampleMinutes !== null && <span>ETH pool flow · {sampleMinutes}m sample{retainedFlow ? " · last retained" : ""}</span>}
        </div>
        {!demo && tab === "New" && (page || catalog?.nextPage) && <div className="alpha-pages">
          {page && <button type="button" onClick={() => setPage(null)}>Latest</button>}
          {catalog?.nextPage && <button type="button" onClick={() => setPage(catalog.nextPage ?? null)}>Older</button>}
        </div>}
      </footer>
    </section>}
  </main>;
}

function PreviewDetail({ market, windowIndex }: { market: PreviewMarket; windowIndex: number }) {
  const window = activityWindows[windowIndex];
  return <article className="alpha-sheet" aria-labelledby="alpha-token-title">
    <header className="alpha-sheet-header">
      <TokenGlyph identity={market} contract={market.id}/>
      <div className="alpha-sheet-identity">
        <h2 id="alpha-token-title" tabIndex={-1}>{market.name}</h2>
        <p>{market.symbol} / {market.quote} · {market.network} · {market.venue}</p>
      </div>
    </header>
    <dl className="alpha-statline">
      <div><dt>Price</dt><dd>{dollars.format(market.price)}</dd></div>
      <div><dt>{window} volume</dt><dd>{compactDollars.format(market.volume[windowIndex])}</dd></div>
      <div><dt>Liquidity</dt><dd>{market.liquidity === null ? "—" : compactDollars.format(market.liquidity)}</dd></div>
      <div><dt>FDV</dt><dd>{market.fdv === null ? "—" : compactDollars.format(market.fdv)}</dd></div>
    </dl>
    <section className="alpha-sheet-section">
      <div className="alpha-section-head"><h3>Price change by window</h3><span>Simulated</span></div>
      <dl className="alpha-preview-windows">
        {activityWindows.map((item, index) => <div key={item}><dt>{item}</dt>
          <dd className={market.change[index] > 0 ? "up" : "down"}>{change(market.change[index])}</dd></div>)}
      </dl>
      <p className="alpha-preview-basis">Market cap {market.marketCap === null ? "—" : compactDollars.format(market.marketCap)}
        {" · "}{counts.format(market.swaps[windowIndex])} swaps in {window}</p>
    </section>
  </article>;
}
