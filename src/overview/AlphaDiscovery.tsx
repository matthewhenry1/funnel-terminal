import type { listProfilesOutput } from "../research/profile-contract.js";
import { assetIdForAddress, assetProfilePath } from "../research/asset-identity.js";
import { solanaMainnetId } from "../onchain/network-ids.js";
import { useId, useState } from "react";
import type { ChangeEvent, MouseEvent, ReactNode } from "react";
import type { z } from "zod";
import type { alphaCandidatesOutput, curatedMarketDirectorySchema, launches } from "../mcp/contracts.js";
import type { alphaDiscoveryOutput } from "../onchain/alpha-discovery.js";
import { age, short, stamp, TokenGlyph } from "./AlphaActivity.js";
import { TokenArtwork } from "./TokenArtwork.js";
import { AlphaSources } from "./AlphaSources.js";
import { ColumnPicker, DataTable, DataTablePanel, TableFilterIcon } from "./DataTable.js";
import { RowSkeleton } from "./Skeleton.js";
import "./alpha-discovery.css";

type Discovery = z.infer<typeof alphaDiscoveryOutput>;
type Launches = z.infer<typeof launches>;
type Launch = Launches["launches"][number];
type Board = z.infer<typeof alphaCandidatesOutput>;
type Candidate = Board["candidates"][number];
type Publication = NonNullable<Board["recentPublications"]>[number];
type Markets = z.infer<typeof curatedMarketDirectorySchema>;
type Market = Markets["markets"][number];
type Network = "robinhood" | "solana" | "ethereum";
export type DiscoveryType = "" | "token" | "equity" | Network;
type Equities = z.infer<typeof listProfilesOutput>;
export type DiscoveryLabel = "" | "launch" | "recent" | "trending" | "tracked" | "signal" | "active" | "earlier";
type Feed<T> = { data: T | null; error: boolean; isFetching: boolean; refetch: () => Promise<unknown> };
type Token = Discovery["tokens"][number];
type ScopedToken = { token: Token; retrievedAt: number | null; delayed: boolean };
type Row = {
  key: string; address: string; network: Network | "equity"; equity?: Equities["issuers"][number];
  launch?: Launch; jupiter?: ScopedToken; market?: Market; candidate?: Candidate; publication?: Publication;
  labels: Set<DiscoveryLabel>;
};
const networks = { robinhood: "Robinhood Chain", solana: "Solana", ethereum: "Ethereum" };
const typeLabels: Record<DiscoveryType, string> = { "": "All assets", token: "Token", equity: "Equity",
  robinhood: "Robinhood Chain tokens", solana: "Solana tokens", ethereum: "Ethereum tokens" };
const labels = { launch: "Pons launch", recent: "First pool", trending: "Trending", tracked: "Tracked pool" };
const signalLabels: Record<Candidate["signal"], string> = {
  accelerating_buy_flow: "Volume acceleration", new_buy_flow: "New buying",
  early_buy_flow: "Launch buying", net_buying: "Net buying",
};
const columns = [
  ["symbol", "Asset"], ["type", "Type"], ["labels", "Labels"], ["marketCap", "Market cap"], ["change", "24h change"],
  ["volume", "24h volume"], ["liquidity", "Liquidity"], ["fdv", "Est. FDV"], ["signal", "Signal / research"],
] as const;
type Column = (typeof columns)[number][0];
type SortKey = Exclude<Column, "labels"> | "gross" | "net";
const labelOptions = [
  ["", "All labels"], ["signal", "Any signal"], ["active", "Active signals"], ["earlier", "Earlier signals"], ...Object.entries(labels),
];
const volumeOptions = [["", "Any volume"], ["100", "$100+"], ["1000", "$1K+"], ["10000", "$10K+"]];
const sortOptions = [
  ["marketCap", "Highest market cap"], ["change", "24h gainers"], ["change:asc", "24h losers"], ["volume", "Highest 24h volume"],
  ["liquidity", "Highest liquidity"], ["signal", "Newest signal"], ["signal:asc", "Oldest signal"], ["net", "Net ETH flow"], ["gross", "Gross ETH flow"], ["symbol:asc", "Asset A–Z"],
];
type Reading = { value: number | null; source?: string; scope?: "Pool" | "Token"; at?: number | null; stale?: boolean };
type Metrics = Record<"marketCap" | "change" | "volume" | "liquidity" | "fdv", Reading>;

const usd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumSignificantDigits: 3 });
const percent = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero", maximumFractionDigits: 2 });
const flow = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero", maximumSignificantDigits: 3 });

function marketNetwork(market: Market): Network {
  return market.chain === "eip155:1" ? "ethereum" : market.chain === "eip155:4663" ? "robinhood" : "solana";
}

function newestJupiter(previous: ScopedToken | undefined, current: ScopedToken) {
  if (!previous) return current;
  if (previous.delayed !== current.delayed) return previous.delayed ? current : previous;
  const observed = (reading: ScopedToken) => reading.token.updatedAt ?? reading.retrievedAt ?? 0;
  return observed(current) > observed(previous) ? current : previous;
}

function rowMetrics(row: Row): Metrics {
  const trackedSnapshot = row.market?.snapshot;
  const launchSnapshot = row.launch?.marketSnapshot;
  const jupiter = row.jupiter;
  const strategyPool = row.candidate?.poolId ?? row.publication?.poolId ?? row.launch?.pool?.id ?? row.market?.pool;
  // Keep a signal's swap statistics tied to its named pool. Token valuation can come from a token observation.
  const pool = row.launch?.pool?.id === strategyPool && launchSnapshot ? launchSnapshot :
    row.market?.pool === strategyPool ? trackedSnapshot : undefined;
  const fromPool = (value: number | null | undefined): Reading => ({
    value: value ?? null, scope: "Pool", source: pool?.source, at: pool?.observedAt ?? pool?.retrievedAt,
    stale: pool?.state !== "available",
  });
  const fromJupiter = (value: number | null | undefined): Reading => ({
    value: value ?? null, scope: "Token", source: jupiter && "Jupiter",
    at: jupiter?.token.updatedAt ?? jupiter?.retrievedAt, stale: jupiter?.delayed,
  });
  const jupiterCap = fromJupiter(jupiter?.token.marketCapUsd);
  const snapshot = pool?.marketCapUsd != null ? pool : trackedSnapshot ?? launchSnapshot;
  const poolCap: Reading = { value: snapshot?.marketCapUsd ?? null, scope: "Token", source: snapshot?.source,
    at: snapshot?.observedAt ?? snapshot?.retrievedAt, stale: snapshot?.state !== "available" };
  const marketCap = jupiterCap.value !== null && (!jupiterCap.stale || poolCap.value === null || poolCap.stale)
    ? jupiterCap : poolCap;
  return { marketCap,
    change: pool ? fromPool(pool.baseAssetMetrics === "provider_pair_reversed" ? null : pool.change24hPercent) :
      fromJupiter(jupiter?.token.change24hPercent),
    volume: pool ? fromPool(pool.volume24hUsd) : fromJupiter(jupiter?.token.volume24hUsd),
    liquidity: pool ? fromPool(pool.liquidityUsd) : fromJupiter(jupiter?.token.liquidityUsd),
    fdv: pool ? fromPool(pool.fdvUsd) : fromJupiter(jupiter?.token.fdvUsd),
  };
}

function metric(reading: Reading, isPercent = false, reason?: string) {
  const { value, at, source, scope, stale } = reading;
  const context = [source, scope, at == null ? null : stamp.format(at), stale && value !== null ? "Delayed" : null]
    .filter(Boolean).join(" · ");
  if (value === null) {
    const missing = reason ?? (source ? "Unavailable from " + source : "Unavailable");
    return <span className="muted" title={missing} aria-label={missing}>—</span>;
  }
  return <span title={context} className={isPercent && value !== 0 ? value > 0 ? "up" : "down" : undefined}>
    {isPercent ? percent.format(value) + "%" : usd.format(value)}
  </span>;
}

export function AlphaDiscovery({ robinhood, recent, trending, pools, equities, board, boardError, type, label, onType, onLabel,
  tokenId, poolId, inspect, inspectToken, inspectPool, onAssetProfile, onCompanyProfile, inspectPublication, discoverActive, sourcesId }: {
  robinhood: Feed<Launches>; recent: Feed<Discovery>; trending: Feed<Discovery>; pools: Feed<Markets>; equities: Feed<Equities>;
  board: Board | null; boardError: boolean; type: DiscoveryType; label: DiscoveryLabel;
  onType: (value: DiscoveryType) => void; onLabel: (value: DiscoveryLabel) => void;
  onCompanyProfile: (id: string, trigger: HTMLElement) => void;
  tokenId?: string | null; poolId?: string | null;
  inspect: (event: MouseEvent<HTMLAnchorElement>, candidate: Candidate) => void;
  inspectToken: (event: MouseEvent<HTMLAnchorElement>, id: string) => void;
  inspectPool: (event: MouseEvent<HTMLAnchorElement>, market: Market) => void;
  onAssetProfile: (id: string, trigger: HTMLElement) => void;
  inspectPublication: (cursor: number) => void;
  discoverActive: boolean; sourcesId: string;
}) {
  const [search, setSearch] = useState("");
  const [minVolume, setMinVolume] = useState("");
  const filterPanelId = useId();
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({ key: "marketCap", ascending: false });
  const now = Date.now();
  const rows = new Map<string, Row>();
  function coin(chain: Network, address: string) {
    const key = chain + ":" + (chain === "solana" ? address : address.toLowerCase());
    let row = rows.get(key);
    if (row === undefined) {
      row = { key, address, network: chain, labels: new Set() };
      rows.set(key, row);
    }
    return row;
  }
  for (const launch of robinhood.data?.launches ?? []) {
    const row = coin("robinhood", launch.contract);
    if (!row.launch || launch.launchedAt > row.launch.launchedAt) row.launch = launch;
    row.labels.add("launch");
  }
  for (const [kind, feed] of [["recent", recent], ["trending", trending]] as const) {
    for (const token of feed.data?.tokens ?? []) {
      const row = coin("solana", token.mint);
      row.jupiter = newestJupiter(row.jupiter, { token, retrievedAt: feed.data?.retrievedAt ?? null,
        delayed: feed.error || feed.data?.state === "stale" });
      row.labels.add(kind);
    }
  }
  for (const market of pools.data?.markets ?? []) {
    const row = coin(marketNetwork(market), market.token);
    row.market ??= market;
    row.labels.add("tracked");
  }
  if (board?.status === "observed" && !boardError) {
    for (const candidate of board.candidates) {
      const row = coin("robinhood", candidate.contract);
      row.candidate ??= candidate;
      row.labels.add("signal");
      row.labels.add("active");
    }
  }
  for (const publication of board?.recentPublications ?? []) {
    const row = coin("robinhood", publication.id.split(":")[1]);
    if (!row.publication || publication.publishedAt > row.publication.publishedAt) row.publication = publication;
    row.labels.add("signal");
    row.labels.add("earlier");
  }
  for (const equity of equities.data?.issuers ?? []) {
    const key = "equity:" + equity.instrumentId;
    rows.set(key, { key, equity, network: "equity", address: equity.instrumentId, labels: new Set() });
  }
  const visible = [...rows.values()].filter(row => {
    const matchesType = !type || row.network === type || (type === "token" && row.network !== "equity");
    return matchesType && (!label || row.labels.has(label));
  })
    .map(row => {
      const token = row.jupiter?.token;
      const identity = row.candidate?.identity ?? row.launch?.identity ?? row.publication?.identity;
      const symbol = row.equity?.instrumentId || identity?.symbol || token?.symbol || row.market?.symbol || short(row.address);
      const name = row.equity?.name || identity?.name || token?.name || row.market?.identity?.name || "";
      const activeThrough = label === "earlier" ? null : row.candidate?.window.throughAt;
      const signalAt = activeThrough ?? row.publication?.publishedAt ?? null;
      return { ...row, symbol, name, icon: identity?.imageUrl ?? token?.icon, metrics: rowMetrics(row), signalAt };
    })
    .filter(row => {
      const query = search.trim().toLowerCase();
      const addresses = [row.address, row.market?.pool, row.launch?.pool?.id, row.candidate?.poolId, row.publication?.poolId];
      if (![row.symbol, row.name].some(value => value.toLowerCase().includes(query)) &&
          !addresses.some(value => row.network === "solana" ? value?.includes(search.trim()) : value?.toLowerCase().includes(query))) return false;
      return !minVolume || (!row.metrics.volume.stale && row.metrics.volume.value !== null && row.metrics.volume.value >= Number(minVolume));
    })
    .sort((a, b) => {
      let order;
      switch (sort.key) {
        case "symbol": order = a.symbol.localeCompare(b.symbol); break;
        case "type":
          order = (a.equity ? "Equity" : "Token").localeCompare(b.equity ? "Equity" : "Token") ||
            typeLabels[a.network].localeCompare(typeLabels[b.network]);
          break;
        case "signal":
          if (a.signalAt === null || b.signalAt === null) return Number(a.signalAt === null) - Number(b.signalAt === null);
          order = a.signalAt - b.signalAt;
          break;
        case "gross":
        case "net": {
          const field = sort.key === "gross" ? "grossWei" : "netWei";
          const leftValue = a.candidate?.[field] ?? (field === "netWei" ? a.publication?.netWei : null);
          const rightValue = b.candidate?.[field] ?? (field === "netWei" ? b.publication?.netWei : null);
          if (leftValue == null || rightValue == null) return Number(leftValue == null) - Number(rightValue == null);
          order = Number(BigInt(leftValue) - BigInt(rightValue));
          break;
        }
        default: {
          const left = a.metrics[sort.key];
          const right = b.metrics[sort.key];
          const x = left.value;
          const y = right.value;
          if (x === null || y === null) {
            return Number(x === null) - Number(y === null) || (b.signalAt ?? 0) - (a.signalAt ?? 0);
          }
          if ((sort.key === "volume" || sort.key === "liquidity") && left.scope !== right.scope) {
            return left.scope === "Pool" ? -1 : 1;
          }
          order = x - y;
        }
      }
      return order * (sort.ascending ? 1 : -1);
    });

  const launchThrough = robinhood.data?.coverage?.throughAt ?? null;
  const ponsStatus = robinhood.error || robinhood.data?.state === "unavailable" ? "Unavailable" : !robinhood.data ? "Checking…" :
    launchThrough === null ? "Partial coverage" : now - launchThrough > 30 * 60_000 ? "Delayed" : null;
  const boardIssue = boardError || board?.status === "unavailable" ? "Unavailable" :
    board?.status === "stale" ? "Delayed" : board?.status === "partial" ? "Partial scan" : null;
  const boardStatus = boardIssue ?? (!board ? "Checking…" :
    board.candidates.length ? `${board.candidates.length} active` : "No active signals");
  const jupiterStatus = (feed: Feed<Discovery>) => feed.error ? "Unavailable" : feed.data?.state === "stale" ? "Delayed" :
    feed.data?.reason === "rate_limited" ? "Rate limited" :
    !feed.data || feed.data.reason === "pending_collection" ? "Checking…" : feed.data.state === "unavailable" ? "Unavailable" : null;
  const launchMarketCoverage = robinhood.data?.marketCoverage;
  const launchMetricsStatus = launchMarketCoverage?.reason === "no_matching_pools" ? "No matched pools" :
    launchMarketCoverage?.reason === "rate_limited" ? "Rate limited" :
    launchMarketCoverage?.reason === "source_denied" ? "Provider denied access" :
    launchMarketCoverage?.reason === "pending_collection" ? "Checking…" :
    launchMarketCoverage?.state === "stale" ? "Delayed" : launchMarketCoverage?.state === "unavailable" ? "Unavailable" : null;
  const showRobinhood = !type || type === "token" || type === "robinhood";
  const showSolana = !type || type === "token" || type === "solana";
  const showEquities = !type || type === "equity";
  const feeds = [...(type !== "equity" ? [pools] : []), ...(showRobinhood ? [robinhood] : []),
    ...(showSolana ? [recent, trending] : []), ...(showEquities ? [equities] : [])];
  const failedFeeds = feeds.filter(feed => feed.error);
  const loading = discoverActive && feeds.some(feed => feed.isFetching && !feed.data && !feed.error);
  const filtersActive = Boolean(search || type || label || minVolume);

  const searchControl = <label className="alpha-filter-search">
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="8.2" cy="8.2" r="4.9"/><path d="m12 12 4 4" strokeLinecap="round"/>
    </svg>
    <input type="search" aria-label="Search assets by name, symbol or address" placeholder="Find an asset" spellCheck={false}
      value={search} onChange={event => setSearch(event.currentTarget.value)}/>
  </label>;

  const sortValue = sort.key + (sort.ascending ? ":asc" : "");
  function selectSort(value: string) {
    const [key, direction] = value.split(":") as [SortKey, string?];
    setSort({ key, ascending: direction === "asc" });
  }

  const typeFilter = {
    "aria-label": "Asset type", value: type,
    onChange: (event: ChangeEvent<HTMLSelectElement>) => {
      const next = event.currentTarget.value as DiscoveryType;
      if (next === "equity") {
        setMinVolume("");
        onLabel("");
      }
      onType(next);
    },
  };
  const labelFilter = {
    "aria-label": "Discovery label", value: label,
    onChange: (event: ChangeEvent<HTMLSelectElement>) => onLabel(event.currentTarget.value as DiscoveryLabel),
  };
  const volumeFilter = {
    "aria-label": "Minimum 24-hour volume in USD", value: minVolume,
    onChange: (event: ChangeEvent<HTMLSelectElement>) => setMinVolume(event.currentTarget.value),
  };
  const typeChoices = Object.entries(typeLabels).map(([value, name]) => <option key={value} value={value}>{name}</option>);
  const labelChoices = labelOptions.map(([value, name]) => <option key={value} value={value}>{name}</option>);
  const volumeChoices = volumeOptions.map(([value, name]) => <option key={value} value={value}>{name}</option>);
  const signalSort = ["net", "gross", "signal", "signal:asc"].includes(sortValue) ? sortValue : "";
  const columnControls: Partial<Record<Column, ReactNode>> = {
    symbol: <>
      <div className="alpha-inline-search">{searchControl}</div>
      <button type="button" className="alpha-filter-toggle" popoverTarget={filterPanelId} aria-label="Search and filter assets"
        data-active={filtersActive || undefined} title="Search and filter assets"><TableFilterIcon/></button>
    </>,
    type: <ColumnPicker {...typeFilter} className="alpha-inline-filter is-icon" trigger={<TableFilterIcon/>}
      data-active={Boolean(type) || undefined} title={type ? typeLabels[type] : "Filter asset type"}>
      {typeChoices}
    </ColumnPicker>,
    labels: <ColumnPicker {...labelFilter} className="alpha-inline-filter" trigger="Labels"
      data-active={Boolean(label) || undefined} title={labelOptions.find(([value]) => value === label)?.[1]}>
      {labelChoices}
    </ColumnPicker>,
    volume: <ColumnPicker {...volumeFilter} className="alpha-inline-filter is-icon" trigger={<TableFilterIcon/>}
      data-active={Boolean(minVolume) || undefined} title={minVolume ? volumeOptions.find(([value]) => value === minVolume)?.[1] : "Filter volume"}>
      {volumeChoices}
    </ColumnPicker>,
    signal: <ColumnPicker aria-label="Sort by signal activity" value={signalSort}
      trigger={signalSort === "net" ? "Net flow" : signalSort === "gross" ? "Gross flow" : "Signal / research"}
      title={sortOptions.find(([value]) => value === signalSort)?.[1]} onChange={event => selectSort(event.currentTarget.value)}>
      <option value="" disabled>Signal</option><option value="signal">Newest signal</option>
      <option value="signal:asc">Oldest signal</option>
      <option value="net">Net ETH flow</option><option value="gross">Gross ETH flow</option>
    </ColumnPicker>,
  };

  return <DataTablePanel className="alpha-discovery" aria-label="Assets">
    <AlphaSources id={sourcesId}>
      {showRobinhood && <li><a href="https://robinhoodchain.blockscout.com/" target="_blank" rel="noreferrer">Pons launches ↗</a>
        {ponsStatus && " · " + ponsStatus}
        {launchThrough !== null && <> · Through <time dateTime={new Date(launchThrough).toISOString()}>{stamp.format(launchThrough)}</time></>}
      </li>}
      {showRobinhood && launchMetricsStatus && <li>Pons market data · {launchMetricsStatus}
        {launchMarketCoverage?.retryAt && <> · Next attempt after {stamp.format(launchMarketCoverage.retryAt)}</>}</li>}
      {showSolana && <li><a href="https://jup.ag/pulse" target="_blank" rel="noreferrer">Jupiter ↗</a>
        {jupiterStatus(recent) && ` · First pools ${jupiterStatus(recent)?.toLowerCase()}`}
        {jupiterStatus(trending) && ` · Trending ${jupiterStatus(trending)?.toLowerCase()}`}
      </li>}
      {showEquities && <li>Equity profiles{equities.error ? " · Unavailable" : !equities.data ? " · Checking…" : ""}</li>}
      {type !== "equity" && <li>Tracked pools{pools.error ? " · Unavailable" : !pools.data ? " · Checking…" : ""}</li>}
      {showRobinhood && <li>Robinhood signals · {boardStatus}</li>}
      {(sort.key === "volume" || sort.key === "liquidity") && <li>Sorted within pool or token scope.</li>}
    </AlphaSources>
    {failedFeeds.length > 0 && <div className="alpha-discovery-error">
      <p role="status">Some asset feeds are temporarily unavailable.</p>
      <button type="button" className="glass-control" disabled={failedFeeds.some(feed => feed.isFetching)}
        onClick={() => { for (const feed of failedFeeds) void feed.refetch(); }}>Retry</button>
    </div>}
    <DataTable aria-label="Alpha assets">
      <thead><tr>{columns.map(([key, caption]) => <th key={key} scope="col" data-col={key} aria-label={caption}
        aria-sort={sort.key === key ? sort.ascending ? "ascending" : "descending" :
          key === "signal" && signalSort ? "other" : undefined}>
        <div className="alpha-discovery-column-heading">
          {key !== "labels" && key !== "signal" && <button type="button" className="watch-sort" onClick={() => setSort(current => ({
            key, ascending: current.key === key ? !current.ascending : key === "symbol" || key === "type",
          }))}>{caption}{sort.key === key && <span aria-hidden="true">{sort.ascending ? " ↑" : " ↓"}</span>}</button>}
          {columnControls[key]}
        </div>
      </th>)}</tr></thead>
      <tbody>{visible.map(row => {
        if (row.equity) return <tr key={row.key} data-inspectable onClick={event => {
          if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.target instanceof Element && !event.target.closest("a, button")) {
            event.currentTarget.querySelector<HTMLAnchorElement>("a.alpha-company-identity")?.click();
          }
        }}>
          <th scope="row" data-col="symbol">
            <a className="alpha-discovery-identity alpha-company-identity" aria-haspopup="dialog"
              href={"/alpha?company=" + encodeURIComponent(row.symbol)} title={"Open research for " + row.name}
              onClick={event => {
                if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                onCompanyProfile(row.symbol, event.currentTarget);
              }}>
              <TokenGlyph identity={{ symbol: row.symbol, name: row.name }} contract={row.symbol}/>
              <span><strong>{row.symbol}</strong><small>{row.name}</small><small className="alpha-discovery-mobile">Equity</small></span>
            </a>
          </th>
          <td data-col="type">Equity</td>
          {columns.slice(2, -1).map(([key]) => <td key={key} data-col={key}>{metric({ value: null })}</td>)}
          <td data-col="signal"><span className="alpha-company-research">Research ↗</span></td>
        </tr>;
        const chain = row.network;
        if (chain === "equity") return null;
        const robinhoodId = "4663:" + row.address.toLowerCase();
        const mintProfile = !row.market && row.network === "solana" ? assetIdForAddress(solanaMainnetId, row.address) : null;
        const primaryLink = row.market ? `/alpha?pool=${encodeURIComponent(row.market.id)}` : row.network === "robinhood" ?
          `/alpha/${robinhoodId}` : mintProfile ? assetProfilePath(mintProfile) : `https://jup.ag/tokens/${row.address}`;
        const selected = (!!poolId && row.market?.id === poolId) || (row.network === "robinhood" && robinhoodId === tokenId);
        const rowLabels = [...row.labels].filter(key => key in labels).map(key => labels[key as keyof typeof labels]);
        const candidate = label === "earlier" ? undefined : row.candidate;
        const publication = row.publication;
        const signal = candidate ?? publication;
        const signalTimestamp = candidate?.window.throughAt ?? publication?.publishedAt;
        const launchAt = row.launch?.launchedAt ?? row.jupiter?.token.firstPoolAt ?? row.candidate?.launchedAt;
        const changeReason = row.metrics.change.scope === "Pool" && row.market?.snapshot?.baseAssetMetrics === "provider_pair_reversed" ?
          `CoinMarketCap reports the 24-hour change for ${row.market.quoteUnit} on this pair.` : undefined;
        const inspectable = Boolean(row.market || mintProfile) || row.network === "robinhood";
        return <tr key={row.key} data-selected={selected || undefined} data-inspectable={inspectable || undefined} onClick={inspectable ?
          event => {
            if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            if (event.target instanceof Element && !event.target.closest("a, button")) {
              event.currentTarget.querySelector<HTMLAnchorElement>(".alpha-discovery-identity")?.click();
            }
          } : undefined}>
          <th scope="row" data-col="symbol">
            <a className="alpha-discovery-identity" id={row.market ? `pool-row-${row.market.id}` : `alpha-row-${row.network === "robinhood" ? robinhoodId : row.key}`}
              href={primaryLink} title={row.address} aria-current={selected || undefined}
              aria-haspopup={mintProfile ? "dialog" : undefined} rel="noreferrer"
              onClick={row.market ? event => inspectPool(event, row.market!) :
                row.network === "robinhood" ? event => inspectToken(event, robinhoodId) : mintProfile ? event => {
                  if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                  event.preventDefault();
                  onAssetProfile(mintProfile, event.currentTarget);
                } : undefined}>
              {row.market ? <TokenArtwork chain={row.market.chain} address={row.address} symbol={row.symbol}/> :
                <TokenGlyph identity={{ symbol: row.symbol, name: row.name }} contract={row.address} imageUrl={row.icon}/>}
              <span><strong>{row.symbol}</strong><small>{row.name || short(row.address)}</small>
                <small className="alpha-discovery-mobile">Token · {networks[chain]}</small></span>
            </a>
          </th>
          <td data-col="type">Token<small>{networks[chain]}</small></td>
          <td data-col="labels">
            {row.launch ? <a href={row.launch.sourceUrl} target="_blank" rel="noreferrer">Pons launch ↗</a> : null}
            {rowLabels.filter(value => value !== "Pons launch").map(value => <span key={value}>{value}</span>)}
            {launchAt != null && <small><time dateTime={new Date(launchAt).toISOString()} title={stamp.format(launchAt)}>
              {age(launchAt, now)} ago</time></small>}
          </td>
          <td data-col="marketCap">{metric(row.metrics.marketCap)}
            {row.metrics.marketCap.value !== null && row.metrics.marketCap.stale && <small>Delayed</small>}
            <small className="alpha-discovery-mobile alpha-discovery-compact-metric">{row.metrics.liquidity.value !== null && <>Liq. {metric(row.metrics.liquidity)}</>}</small>
          </td>
          <td data-col="change">{metric(row.metrics.change, true, changeReason)}
            {row.metrics.change.value !== null && row.metrics.change.stale && <small>Delayed</small>}
            <small className="alpha-discovery-mobile alpha-discovery-compact-metric">{row.metrics.volume.value !== null && <>Vol. {metric(row.metrics.volume)}</>}</small>
          </td>
          <td data-col="volume">{metric(row.metrics.volume)}{row.metrics.volume.value !== null && <small>{row.metrics.volume.scope}{row.metrics.volume.stale && " · Delayed"}</small>}</td>
          <td data-col="liquidity">{metric(row.metrics.liquidity)}
            {row.metrics.liquidity.value !== null && row.metrics.liquidity.stale && <small>Delayed</small>}
          </td>
          <td data-col="fdv">{metric(row.metrics.fdv)}
            {row.metrics.fdv.value !== null && row.metrics.fdv.stale && <small>Delayed</small>}
          </td>
          <td data-col="signal">{signal ? <>
            {candidate ? <a className="alpha-discovery-tag" href={`/alpha/${candidate.id}`}
              onClick={event => inspect(event, candidate)} title={candidate.poolId}>{signalLabels[signal.signal]}</a> :
              publication && <button type="button" className="alpha-discovery-tag" onClick={() => inspectPublication(publication.cursor)}
                title={publication.poolId}>Earlier · {signalLabels[signal.signal]}</button>}
            <small>{flow.format(Number(signal.netWei) / 1e18)} ETH
              {signalTimestamp != null && <> · <time dateTime={new Date(signalTimestamp).toISOString()} title={stamp.format(signalTimestamp)}>
                {age(signalTimestamp, now)} ago</time></>}
            </small>
          </> : <span className="muted">—</span>}</td>
        </tr>;
      })}</tbody>
    </DataTable>
    <div className="alpha-filter-panel" popover="auto" id={filterPanelId} role="dialog" aria-label="Asset filters"
      onToggle={event => {
        if (event.currentTarget.matches(":popover-open")) event.currentTarget.querySelector("input")?.focus();
      }}>
      <div className="alpha-filter-panel-head">
        <strong>Search and filter</strong>
        <button type="button" className="surface-picker" popoverTarget={filterPanelId} popoverTargetAction="hide">Done</button>
      </div>
      {searchControl}
      <div className="alpha-discovery-controls">
        <label>Type<select className="surface-picker" {...typeFilter}>{typeChoices}</select></label>
        <label>Labels<select className="surface-picker" {...labelFilter}>{labelChoices}</select></label>
        <label>24h volume<select className="surface-picker" {...volumeFilter}>{volumeChoices}</select></label>
        <label>Sort<select className="surface-picker" aria-label="Sort assets" value={sortValue}
          onChange={event => selectSort(event.currentTarget.value)}>
          {sortOptions.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          {!sortOptions.some(([value]) => value === sortValue) &&
            <option value={sortValue}>{columns.find(([key]) => key === sort.key)?.[1]} {sort.ascending ? "↑" : "↓"}</option>}
        </select></label>
      </div>
    </div>
    {visible.length === 0 && (loading ? <RowSkeleton label="Loading assets"/> :
      <p className="alpha-empty" role="status">{rows.size ? "No assets match these filters." : "No asset rows available yet."}</p>)}
  </DataTablePanel>;
}
