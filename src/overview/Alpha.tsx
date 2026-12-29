import { QueryClient, QueryClientProvider, skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import type { z } from "zod";
import type { alphaCandidatesOutput, alphaTape, alphaToken, alphaWalletsOutput, curatedMarketDirectorySchema, launches } from "../mcp/contracts.js";
import { AlphaResearchDetail, SwapReceipts, TokenGlyph, age, formatSwapCount, short, stamp } from "./AlphaActivity.js";
import type { marketSentimentSchema } from "../market/sentiment-schema.js";
import type { alphaDiscoveryOutput } from "../onchain/alpha-discovery.js";
import { AlphaDiscovery, AlphaLaunchDiscovery } from "./AlphaDiscovery.js";
import { AlphaSentiment } from "./AlphaSentiment.js";
import { AlphaWallets } from "./AlphaWallets.js";
import { RowSkeleton, Skeleton } from "./Skeleton.js";
import { TokenArtwork } from "./TokenArtwork.js";
import { CuratedMarketDetail, type CuratedMarket, type PoolTape, type UsdReference } from "./CuratedMarketDetail.js";
import { usePanel } from "./PanelHandle.js";
import "./alpha-activity.css";

type Board = z.infer<typeof alphaCandidatesOutput>;
type Candidate = Board["candidates"][number];
type Token = z.infer<typeof alphaToken>;
type Tape = z.infer<typeof alphaTape>;
const counts = new Intl.NumberFormat();
const precision = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 4 });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
const signals: Record<Candidate["signal"], string> = {
  accelerating_buy_flow: "Volume acceleration",
  new_buy_flow: "Net buying after a quiet window",
  early_buy_flow: "Launch-window net buying",
  net_buying: "Net buying in the window",
};

function useAlphaData<T>(key: string | null, interval: number | false = 60_000, paused = false) {
  const { data, isError, isFetching, refetch } = useQuery<T>({
    queryKey: ["alpha", key],
    enabled: key !== null && !paused,
    queryFn: key === null ? skipToken : async ({ signal }) => {
      const response = await fetch(key, { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
      if (!response.ok) throw new Error("Alpha response unavailable");
      return response.json();
    },
    refetchInterval: interval,
    refetchOnWindowFocus: interval !== false && interval < 60_000,
  });
  return { data: data ?? null, error: isError, isFetching, refetch };
}

function eth(raw: string, signed = false) {
  const value = Number(raw) / 1e18;
  const sign = signed && value > 0 ? "+" : "";
  return value && Math.abs(value) < 0.000001 ? `${sign}${precision.format(value * 1e9)} nETH` : `${sign}${precision.format(value)} ETH`;
}

function windowDuration(window: Candidate["window"]) {
  return `${Math.round((window.throughAt - window.fromAt) / 60_000)}m`;
}

function windowInterval(window: Candidate["window"]) {
  return `${stamp.format(window.fromAt)}–${stamp.format(window.throughAt)}`;
}

function signalContext(candidate: Candidate) {
  if (candidate.signal === "accelerating_buy_flow" && candidate.comparison) {
    return `${eth(candidate.grossWei)} vs ${eth(candidate.comparison.grossWei)} prior gross flow`;
  }
  if (candidate.signal === "new_buy_flow") return `Prior window had no counted swaps`;
  if (candidate.signal === "early_buy_flow") return `Window ended ${age(candidate.launchedAt, candidate.window.throughAt)} after launch`;
  return `${eth(candidate.buyWei)} in · ${eth(candidate.sellWei)} out`;
}

function swapCounts(candidate: Candidate) {
  return `${formatSwapCount(candidate.buys, "buy")} · ${formatSwapCount(candidate.sells, "sell")}`;
}

function focusAfterUpdate(id: string, otherwise = "alpha-board-title", reveal = false) {
  requestAnimationFrame(() => {
    const target = document.getElementById(id) ?? document.getElementById(otherwise);
    target?.focus({ preventScroll: true });
    if (target && reveal && matchMedia("(max-width: 959px)").matches) {
      const box = target.getBoundingClientRect();
      const headerBottom = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
      if (box.top < headerBottom || box.bottom > innerHeight) target.scrollIntoView({ block: "start" });
    }
  });
}

function plainClick(event: MouseEvent<HTMLElement>) {
  return !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
}

const statusCopy: Record<Board["status"], string> = {
  observed: "Finalized evidence", partial: "Partial scan", stale: "Scan delayed", unavailable: "Coverage unavailable",
};

function Criteria({ criteria, reason }: { criteria?: Board["criteria"]; reason?: string | null }) {
  return <details className="alpha-criteria" onKeyDown={event => {
    if (event.key === "Escape" && event.currentTarget.open) {
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector("summary")?.focus();
    }
  }}>
    <summary aria-label="Signal coverage and criteria" title="Signal coverage and criteria">ⓘ</summary>
    <dl>
    {reason === "rpc_rate_limited" && <div><dt>Scan delay</dt><dd>The Robinhood Chain provider is limiting requests. Ranking resumes after a verified scan.</dd></div>}
    {reason === "receipt_verification_pending" && <div><dt>Partial scan</dt><dd>The collector is verifying receipts in batches. Signals use the complete window once verification finishes.</dd></div>}
    {reason === "coverage_budget" && <div><dt>Partial scan</dt><dd>The 25-minute window exceeded the collector’s request budget. Ranking resumes when the collector verifies a complete window.</dd></div>}
    {reason === "log_window_failed" && <div><dt>Scan delay</dt><dd>The collector could not verify a complete block of launch logs. Ranking resumes after a verified scan.</dd></div>}
    <div><dt>Eligible pools</dt><dd>Named Pons v3 pools quoted in native ETH. The latest observed window must be complete, unambiguous and end
      within the last hour. {criteria ? `The pilot requires ${criteria.minCountedBuys} counted buys and ${eth(criteria.minNetWei)} net inflow.` : "The pilot requires counted buys and material net inflow."}</dd></div>
    <div><dt>Acceleration</dt><dd>Gross ETH flow rises versus a separate, verified earlier window for the same pool.
      {criteria ? ` The pilot requires at least ${criteria.minGrossGrowthBps / 100}% growth across ${criteria.windowMs / 60_000}-minute windows up to ${criteria.maxComparisonGapMs / 60_000} minutes apart.` : ""}
      {" A zero earlier window can establish new buying. Launch-window buying is marked separately."}</dd></div>
    <div><dt>Exclusions</dt><dd>Complex swaps, launch transactions and launch-submitter swaps.</dd></div>
    <div><dt>Order</dt><dd>Verified acceleration first, then new or launch-window buying, then other net buying. Within each group, signal time comes first.
      Net ETH breaks ties within identical windows.</dd></div>
    </dl>
  </details>;
}

function SignalSummary({ candidate, current }: { candidate: Candidate; current: boolean }) {
  const end = candidate.window.throughAt;
  return <p className="alpha-signal-summary" aria-label="Qualifying signal">
    <strong>{signals[candidate.signal]}</strong>
    <span> · {current ? "Finalized" : "Earlier finalized"} {windowDuration(candidate.window)} window ended <time dateTime={new Date(end).toISOString()}
      title={windowInterval(candidate.window)}>{clock.format(end)}</time></span>
  </p>;
}

function SignalEvidence({ candidate, token }: { candidate: Candidate; token: Token | null }) {
  const { window, comparison } = candidate;
  return <details className="alpha-proof">
      <summary>Signal receipts and coverage</summary>
      <dl>
        <div><dt>Signal basis</dt><dd>{signalContext(candidate)}</dd></div>
        <div><dt>Counted and excluded swaps</dt><dd>{swapCounts(candidate)} · {counts.format(candidate.excluded)} excluded</dd></div>
        <div><dt>Counted inflows and outflows</dt><dd>{eth(candidate.buyWei)} in · {eth(candidate.sellWei)} out</dd></div>
        <div><dt>Evidence window</dt><dd>{windowInterval(window)}</dd></div>
        <div><dt>Finalized block range</dt><dd>{counts.format(window.fromBlock)}–{counts.format(window.throughBlock)}</dd></div>
        <div><dt>Collected</dt><dd>{stamp.format(window.observedAt)} · {window.rpcSource}</dd></div>
        <div><dt>Verified pool ID</dt><dd><code>{candidate.poolId}</code></dd></div>
        {comparison && <div><dt>Comparison window</dt><dd>{windowInterval(comparison.window)} · {eth(comparison.grossWei)} gross</dd></div>}
      </dl>
      {candidate.swaps.length > 0 && <SwapReceipts swaps={candidate.swaps} market={token?.market}
        decimals={token?.metadata?.decimals} symbol={candidate.identity.symbol}/>}
  </details>;
}

const screenerUsd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumSignificantDigits: 5 });
const screenerCompactUsd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumSignificantDigits: 4 });
const screenerChange = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero", maximumFractionDigits: 2 });
const screenColumns = [
  ["price", "Price"], ["day", "24h"], ["volume", "24h volume"], ["liquidity", "Liquidity"], ["fdv", "Est. FDV"],
] as const;
type ScreenColumn = (typeof screenColumns)[number][0];
const compactSorts = [
  ["", "Default order"], ["price", "Highest price"], ["day", "24h gainers"], ["day:asc", "24h losers"],
  ["liquidity", "Highest liquidity"], ["volume", "Highest 24h volume"], ["fdv", "Highest estimated FDV"],
] as const;
type CompactSort = (typeof compactSorts)[number][0];


function PoolTable({ markets, selected, inspect }: {
  markets: CuratedMarket[]; selected: string | null;
  inspect: (event: MouseEvent<HTMLAnchorElement>, market: CuratedMarket) => void;
}) {
  const [network, setNetwork] = useState("");
  const [searchText, setSearchText] = useState("");
  const [minVolume, setMinVolume] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sorting, setSorting] = useState<{ key: ScreenColumn; ascending: boolean } | null>(null);
  const sortValue = sorting ? sorting.key + (sorting.ascending ? ":asc" : "") : "";
  if (!markets.length) return null;
  const search = searchText.trim().toLowerCase();
  const filtersActive = Boolean(network || minVolume || search);
  const allNetworks = [...new Set(markets.map(market => market.network))];
  const rows = markets.map(market => {
    const snapshot = market.snapshot;
    return { market, snapshot, values: {
      price: snapshot?.priceUsd ?? null,
      day: snapshot?.change24hPercent ?? null,
      volume: snapshot?.volume24hUsd ?? null,
      liquidity: snapshot?.liquidityUsd ?? null,
      fdv: snapshot?.fdvUsd ?? null,
    } };
  }).filter(({ market, snapshot, values }) => (!network || market.network === network) &&
    (!search || [market.symbol, market.token, market.pool, market.venue, market.identity?.name].some(value => value?.toLowerCase().includes(search))) &&
    (!minVolume || (snapshot?.state === "available" && values.volume !== null && values.volume >= Number(minVolume))));
  const visible = sorting ? rows.toSorted((left, right) => {
    const l = left.snapshot?.state === "available" ? left.values[sorting.key] : null;
    const r = right.snapshot?.state === "available" ? right.values[sorting.key] : null;
    if (l === null || r === null) return Number(l === null) - Number(r === null);
    return (sorting.ascending ? 1 : -1) * (l - r);
  }) : rows;

  function renderChange(value: number | null, reason: string) {
    return value === null ? <span className="muted" title={reason} aria-label={reason}>—</span> :
      <span className={value > 0 ? "up" : value < 0 ? "down" : undefined}>{screenerChange.format(value)}%</span>;
  }
  function renderUsd(value: number | null) {
    return value === null ? <span className="muted" aria-label="Unavailable">—</span> : screenerCompactUsd.format(value);
  }

  return <section className="alpha-covered alpha-table-surface" aria-label="Pool markets">
    <div className="alpha-pool-toolbar">
      <label className="alpha-filter-search">
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="8.2" cy="8.2" r="4.9"/><path d="m12 12 4 4" strokeLinecap="round"/></svg>
        <input type="search" aria-label="Search pools" value={searchText} placeholder="Find a pool" spellCheck={false}
          onChange={event => setSearchText(event.currentTarget.value)}/>
      </label>
      <button type="button" className="alpha-filter-toggle" aria-expanded={filtersOpen} aria-controls="alpha-pool-filters"
        data-active={filtersActive || undefined}
        onClick={() => setFiltersOpen(value => !value)}>
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M3 5h14M6 10h8m-6 5h4"/></svg>
        Filters{filtersActive && <span className="visually-hidden"> active</span>}
      </button>
      <div className="alpha-pool-filters" id="alpha-pool-filters" data-open={filtersOpen || undefined}>
      <select className="glass-control" aria-label="Filter pools by network" value={network}
        onChange={event => setNetwork(event.currentTarget.value)}>
        <option value="">All networks</option>
        {allNetworks.map(name => <option key={name}>{name}</option>)}
      </select>
      <select className="glass-control" aria-label="Filter by minimum 24-hour volume in USD" value={minVolume}
        onChange={event => setMinVolume(event.currentTarget.value)}>
        <option value="">Any volume</option>
        <option value="100">$100+</option>
        <option value="1000">$1K+</option>
        <option value="10000">$10K+</option>
      </select>
      <select className="glass-control alpha-compact-sort" aria-label="Sort pools" value={sortValue}
        onChange={event => {
          const value = event.currentTarget.value as CompactSort;
          if (!value) return setSorting(null);
          const [key, direction] = value.split(":") as [ScreenColumn, string?];
          setSorting({ key, ascending: direction === "asc" });
        }}>
        {compactSorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        {sortValue && !compactSorts.some(([value]) => value === sortValue) &&
          <option value={sortValue}>Lowest {screenColumns.find(([key]) => key === sorting?.key)?.[1]}</option>}
      </select>
      </div>
    </div>
    <table className="alpha-pools">
      <caption className="visually-hidden">Tracked pools with sourced exact-pair snapshots in USD.</caption>
      <thead><tr>
        <th scope="col">Market</th>
        {screenColumns.map(([key, label]) => <th key={key} scope="col" data-col={key}
          title={key === "fdv" ? "Source’s estimated fully diluted valuation" : key === "liquidity" ?
            "Reported pool liquidity in USD" : undefined}
          aria-sort={sorting?.key === key ? sorting.ascending ? "ascending" : "descending" : undefined}>
          <button type="button" onClick={() => setSorting(state => ({ key, ascending: state?.key === key ? !state.ascending : false }))}>
            {label}{sorting?.key === key && <span aria-hidden="true">{sorting.ascending ? " ↑" : " ↓"}</span>}
          </button>
        </th>)}
      </tr></thead>
      <tbody>{visible.map(({ market, snapshot, values }) => {
        const changeReason = snapshot ? `${snapshot.source} has no 24-hour change for this asset and pool.` : "24-hour snapshot unavailable.";
        return <tr key={market.id} data-selected={market.id === selected || undefined} onClick={event => {
          if (plainClick(event) && event.target instanceof Element && !event.target.closest("a")) {
            event.currentTarget.querySelector("a")?.click();
          }
        }}>
        <th scope="row"><a id={`pool-row-${market.id}`} href={`/alpha?pool=${encodeURIComponent(market.id)}`}
          aria-label={market.symbol + " pool"} aria-current={market.id === selected || undefined} onClick={event => inspect(event, market)}>
          <TokenArtwork chain={market.chain} address={market.token} symbol={market.symbol}/>
          <span className="alpha-covered-identity"><strong>{market.symbol} / {market.quoteUnit}</strong>
            <small>{market.network} · {market.venue}</small></span>
        </a></th>
        <td data-col="price" data-preview={sorting?.key} title={snapshot ? snapshot.source + " · " + stamp.format(snapshot.observedAt ?? snapshot.retrievedAt) : undefined}>
          <strong>{values.price === null ? "—" : screenerUsd.format(values.price)}</strong>
          {snapshot?.state === "stale" ? <small>Delayed</small> : !snapshot ? <small>Snapshot unavailable</small> :
            <small className="alpha-price-mobile-change">
              {renderChange(values.day, changeReason)} <span>{values.day === null ? "24h unavailable" : "24h"}</span>
            </small>}
          <small className="alpha-price-compact-stat" data-compact-stat="liquidity">{renderUsd(values.liquidity)} <span>liquidity</span></small>
          <small className="alpha-price-compact-stat" data-compact-stat="fdv">{renderUsd(values.fdv)} <span>est. FDV</span></small>
        </td>
        <td data-col="day">{renderChange(values.day, changeReason)}{values.day === null && snapshot && <small>Unavailable</small>}</td>
        <td data-col="volume">{renderUsd(values.volume)}</td>
        <td data-col="liquidity">{renderUsd(values.liquidity)}</td>
        <td data-col="fdv">{renderUsd(values.fdv)}</td>
      </tr>; })}</tbody>
    </table>
    {!visible.length && <p className="alpha-empty" role="status">No pools match these filters.</p>}
    {visible.some(({ snapshot }) => snapshot) && <footer className="alpha-pool-source">
      {visible.some(({ snapshot }) => snapshot?.source === "DEX Screener") &&
        <a href="https://dexscreener.com/" target="_blank" rel="noreferrer">DEX Screener ↗</a>}
      {visible.some(({ snapshot }) => snapshot?.source === "CoinMarketCap") &&
        <a href="https://coinmarketcap.com/dexscan/" target="_blank" rel="noreferrer">CoinMarketCap ↗</a>}
    </footer>}

  </section>;
}

function PoolWalletActivity({ id, poolId }: { id: string; poolId: string }) {
  const [open, setOpen] = useState(false);
  const path = "/api/alpha/wallets?" + new URLSearchParams({ id, poolId });
  const wallets = useAlphaData<z.infer<typeof alphaWalletsOutput>>(open ? path : null);
  return <details className="alpha-proof" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Wallets in this pool</summary>
    {open && <AlphaWallets data={wallets.data} error={wallets.error}/>}
  </details>;
}

function tickerNames(rows: Array<{ identity: Candidate["identity"]; id: string }>) {
  const names = rows.map(row => row.identity.symbol || row.identity.name || short(row.id.split(":")[1]));
  return rows.map((row, index) => {
    const name = names[index];
    const shared = rows.some((other, otherIndex) => other.id !== row.id && names[otherIndex].toLowerCase() === name.toLowerCase());
    return shared ? name + " · " + row.id.slice(-4) : name;
  });
}

function CandidateBoard({ board, error, tokenId, poolId, inspect, children }: {
  board: Board | null; error: boolean; tokenId?: string | null; poolId?: string | null;
  inspect: (event: MouseEvent<HTMLAnchorElement>, candidate: Candidate) => void; children: ReactNode;
}) {
  const now = Date.now();
  const status = board ? statusCopy[board.status] : statusCopy.unavailable;
  const [sort, setSort] = useState("signal");
  const [view, setView] = useState<"pools" | "discover" | "signals" | "wallets">(tokenId ? "signals" : "pools");
  type Discovery = z.infer<typeof alphaDiscoveryOutput>;
  const [discoveryNetwork, setDiscoveryNetwork] = useState<"robinhood" | "solana">("robinhood");
  const [discoveryMode, setDiscoveryMode] = useState<Discovery["mode"]>("trending");
  const discovering = view === "discover" && !tokenId && !poolId;
  const discovery = useAlphaData<Discovery>(discovering && discoveryNetwork === "solana"
    ? "/api/alpha/discovery?mode=" + discoveryMode : null);
  const launchDiscovery = useAlphaData<z.infer<typeof launches>>(discovering && discoveryNetwork === "robinhood"
    ? "/api/alpha/launches?limit=25" : null);
  const sentiment = useAlphaData<z.infer<typeof marketSentimentSchema>>(!tokenId && !poolId ? "/api/alpha/sentiment" : null, 300_000);
  const wallets = useAlphaData<z.infer<typeof alphaWalletsOutput>>(view === "wallets" && !tokenId && !poolId
    ? "/api/alpha/wallets" : null);
  useEffect(() => {
    if (tokenId) setView("signals");
    if (poolId) setView("pools");
  }, [tokenId, poolId]);
  const rows = board?.candidates ?? [];
  const recent = board?.recentPublications ?? [];
  const currentTicker = rows.toSorted((left, right) => right.window.throughAt - left.window.throughAt).slice(0, 3);
  const names = tickerNames(currentTicker.length ? currentTicker : recent);
  const sorted = sort === "signal" ? rows : rows.toSorted((a, b) => {
    if (sort === "recent") return b.window.throughAt - a.window.throughAt;
    const value = (row: Candidate) => sort === "gross" ? BigInt(row.buyWei) + BigInt(row.sellWei) : BigInt(row.netWei);
    const left = value(a);
    const right = value(b);
    return left === right ? 0 : left > right ? -1 : 1;
  });
  const waiting = !board && !error;
  const countLabel = board?.status === "observed" ? `${counts.format(board.poolsReviewed)} ${board.poolsReviewed === 1 ? "pool" : "pools"} reviewed` : null;
  function openView(next: typeof view) {
    setView(next);
    focusAfterUpdate("alpha-view-" + next);
  }

  const navigation = <nav className="alpha-views" aria-label="Alpha views">
    <button type="button" id="alpha-view-pools" aria-pressed={view === "pools"} onClick={() => openView("pools")}>Pools</button>
    {!tokenId && !poolId && <button type="button" id="alpha-view-discover" aria-pressed={view === "discover"}
      onClick={() => openView("discover")}>Discover</button>}
    <button type="button" id="alpha-view-signals" aria-pressed={view === "signals"} onClick={() => openView("signals")}>Signals
      {rows.length > 0 && <small>{rows.length}</small>}
    </button>
    {!tokenId && !poolId && <button type="button" id="alpha-view-wallets" aria-pressed={view === "wallets"}
      onClick={() => openView("wallets")}>Wallets</button>}
  </nav>;
  return <div className="alpha-scan" id="alpha-scan">
    <h1 id="alpha-board-title" className="visually-hidden" tabIndex={-1}>Alpha</h1>
    {!tokenId && !poolId && <AlphaSentiment data={sentiment.data} error={sentiment.error}/>}
    {navigation}
    {((!tokenId && !poolId) || view === "pools") && <div className="alpha-signal-strip" role="region" aria-label="Robinhood Chain signal ticker">
      <button type="button" onClick={() => openView("signals")} className="alpha-strip-label" aria-label="Open Robinhood signals">
        <span aria-hidden="true" data-active={rows.length > 0 || undefined}/> Robinhood <span aria-hidden="true">›</span>
      </button>
      {rows.length > 0 ? <ul>{currentTicker.map((candidate, index) => <li key={candidate.id}>
        <a href={`/alpha/${candidate.id}`} onClick={event => inspect(event, candidate)}>
          <strong title={candidate.contract}>{names[index]}</strong>
          <span>{signals[candidate.signal]}</span>
          <span className="up">{eth(candidate.netWei, true)}</span>
        </a>
      </li>)}</ul> : recent.length > 0 ? <>
        <span className="alpha-published-label">Earlier</span>
        <ul aria-label="Earlier signal publications">{recent.map((publication, index) => <li key={publication.cursor}>
          <a href={`/alpha/${publication.id}`} title={signals[publication.signal]}>
            <strong title={publication.id.split(":")[1]}>{names[index]}</strong>
            <span>{eth(publication.netWei, true)}</span>
            <time dateTime={new Date(publication.publishedAt).toISOString()} title={stamp.format(publication.publishedAt)}>
              {age(publication.publishedAt, now)} ago
            </time>
          </a>
        </li>)}</ul>
      </> : waiting ? <Skeleton label="Checking Robinhood Chain signals" className="alpha-signal-skeleton">
        <div className="skeleton-lines"><span/></div>
      </Skeleton> : <span role="status">{error ? "Scan unavailable" : board?.status === "observed" ? "No qualifying signals" : status}</span>}
    </div>}
    <div hidden={view !== "pools"}>{children}</div>
    {discovering && <>
      <div className="alpha-views alpha-discovery-networks" role="group" aria-label="Discovery network">
        {(["robinhood", "solana"] as const).map(network => <button type="button" key={network}
          aria-pressed={discoveryNetwork === network} onClick={() => setDiscoveryNetwork(network)}>
          {network === "robinhood" ? "Robinhood" : "Solana"}
        </button>)}
      </div>
      {discoveryNetwork === "robinhood" ? <AlphaLaunchDiscovery {...launchDiscovery}/> :
        <AlphaDiscovery {...discovery} mode={discoveryMode} onMode={setDiscoveryMode}/>}
    </>}
    {view === "wallets" && !tokenId && !poolId && <AlphaWallets data={wallets.data} error={wallets.error}/>}
    {view === "signals" && <section className="panel alpha-board" data-compact={rows.length === 0 || undefined} aria-label="Alpha signals">
      <header className="section-head alpha-board-head">
        <div className="alpha-board-scope">
          <h2>Robinhood signals</h2>
          {!waiting && <span role="status">{error ? "Scan unavailable" :
            !rows.length && board?.status === "observed" ? "No qualifying signals" : status}</span>}
        </div>
        <div className="alpha-board-coverage">{countLabel && <span>{countLabel}</span>}
          {board?.currentWindow && <time dateTime={new Date(board.currentWindow.throughAt).toISOString()} title={stamp.format(board.currentWindow.throughAt)}>
            {board.status === "observed" ? "Through" : "Last verified"} {clock.format(board.currentWindow.throughAt)}
          </time>}
        </div>
        <div className="alpha-board-controls">
          {rows.length > 0 && <select className="glass-control" aria-label="Sort signals" value={sort} onChange={event => setSort(event.currentTarget.value)}>
            <option value="signal">Signal rank</option>
            <option value="net">Net ETH flow</option>
            <option value="gross">Gross ETH flow</option>
            <option value="recent">Window end</option>
          </select>}
          <Criteria criteria={board?.criteria} reason={board?.reason}/>
        </div>
      </header>
      {rows.length > 0 ? <table className="alpha-signal-table">
        <thead><tr><th scope="col">Token</th><th scope="col">Why now</th><th scope="col">Net ETH flow</th><th scope="col">Window end</th></tr></thead>
        <tbody>{sorted.map(candidate => {
          const { identity, id, contract, window } = candidate;
          const name = identity.name || identity.symbol || short(contract);
          const ticker = identity.symbol && identity.symbol.toLowerCase() !== name.toLowerCase() ? identity.symbol : null;
          return <tr key={id} data-selected={id === tokenId || undefined}>
            <th scope="row"><a id={`alpha-row-${id}`} className="alpha-token-link" href={id === tokenId ? "/alpha" : `/alpha/${id}`}
              aria-label={name} aria-current={id === tokenId || undefined} onClick={event => inspect(event, candidate)}>
              <TokenGlyph identity={identity} contract={contract} imageUrl={identity.imageUrl}/>
              <span className="alpha-token-text"><strong title={name}>{name}</strong><small title={contract}>
                {[ticker, short(contract)].filter(Boolean).join(" · ")}</small></span>
            </a></th>
            <td className="alpha-why"><strong>{signals[candidate.signal]}</strong><small>{signalContext(candidate)}</small>
              <span className="alpha-mobile-observation"><span className="up">{eth(candidate.netWei, true)}</span> · {age(window.throughAt, now)} ago</span>
            </td>
            <td className="alpha-net"><strong className="up">{eth(candidate.netWei, true)}</strong>
              <small>{eth(candidate.grossWei)} gross · {swapCounts(candidate)}{candidate.excluded > 0 ? ` · ${counts.format(candidate.excluded)} excluded` : ""}</small></td>
            <td className="alpha-window"><time dateTime={new Date(window.throughAt).toISOString()} title={windowInterval(window)}>
              {age(window.throughAt, now)} ago</time><small>{windowDuration(window)} verified</small></td>
          </tr>;
        })}</tbody>
      </table> : null}
      {rows.length > 0 && <footer className="alpha-board-footer"><span>{counts.format(rows.length)} {rows.length === 1 ? "token" : "tokens"} shown
        {board && board.eligibleCount > rows.length ? ` of ${counts.format(board.eligibleCount)} eligible` : ""}</span>
        <span>Pool-side swaps · Last hour of retained windows</span></footer>}
      {waiting ? <RowSkeleton label="Checking retained signals" rows={3}/> : !rows.length &&
        <p className="alpha-empty" role="status">{error ? "Signal evidence is temporarily unavailable." : board?.status === "observed" ?
          "No signals met the criteria in the latest verified window." : "The latest scan is still being verified."}</p>}
    </section>}
  </div>;
}

type AlphaProps = { active: boolean; dark: boolean; tokenId?: string | null; onSelectToken?: (id: string | null) => void; references?: UsdReference[] };

export function Alpha(props: AlphaProps) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { networkMode: "always", retry: false, refetchOnWindowFocus: false,
      refetchOnReconnect: false, refetchIntervalInBackground: false } },
  }));
  return <QueryClientProvider client={client}><AlphaWorkspace {...props}/></QueryClientProvider>;
}

function AlphaWorkspace({ active, dark, tokenId, onSelectToken, references }: AlphaProps) {
  const list = usePanel({ key: "alpha", id: "alpha-scan", name: "Signals", side: "left" });
  const [poolId, setPoolId] = useState(() => new URLSearchParams(location.search).get("pool"));
  const [pinned, setPinned] = useState<Candidate | null>(null);
  const [pausedTape, setPausedTape] = useState<{ id: string; data: Tape | null; error: boolean } | null>(null);
  const [pausedPool, setPausedPool] = useState<{ id: string; snapshot: PoolTape | null } | null>(null);
  const board = useAlphaData<Board>(active ? "/api/alpha/candidates" : null);
  const detail = useAlphaData<Token>(active && tokenId ? "/api/alpha/token?" + new URLSearchParams({ id: tokenId }) : null);
  const pool = useAlphaData<z.infer<typeof curatedMarketDirectorySchema>>(active ? "/api/alpha/markets" : null);
  const frozen = pausedPool?.id === poolId ? pausedPool : null;
  const activePool = useAlphaData<z.infer<typeof curatedMarketDirectorySchema>>(active && poolId && !tokenId ?
    "/api/alpha/market-live?" + new URLSearchParams({ id: poolId }) : null, 10_000);
  const poolTape = useAlphaData<PoolTape>(active && poolId && !tokenId ?
    "/api/alpha/pool-tape-live?" + new URLSearchParams({ id: poolId }) : null, 10_000, Boolean(frozen));
  const market = activePool.data?.markets[0] ?? pool.data?.markets.find(item => item.id === poolId);
  const boardCandidate = board.data?.candidates.find(row => row.id === tokenId);
  const candidate = boardCandidate ?? (pinned?.id === tokenId ? pinned : null);
  const paused = pausedTape?.id === tokenId ? pausedTape : null;
  const tape = useAlphaData<Tape>(active && tokenId && (candidate || detail.data?.launch?.pool)
    ? "/api/alpha/tape?" + new URLSearchParams({ id: tokenId }) : null, 12_000, Boolean(paused));
  const displayedTape = paused ?? tape;
  const signalPool = detail.data?.launch?.pool?.id ?? candidate?.poolId;

  useEffect(() => {
    function syncPool() { setPoolId(new URLSearchParams(location.search).get("pool")); }
    if (active) syncPool();
    window.addEventListener("popstate", syncPool);
    return () => window.removeEventListener("popstate", syncPool);
  }, [active, tokenId]);

  function inspect(event: MouseEvent<HTMLAnchorElement>, item: Candidate) {
    if (!onSelectToken || !plainClick(event)) return;
    if (item.id === tokenId) {
      closeDetail(event);
      return;
    }
    event.preventDefault();
    setPinned(item);
    setPausedTape(null);
    setPoolId(null);
    onSelectToken(item.id);
    focusAfterUpdate("alpha-token-title", "alpha-detail-back", true);
  }

  function inspectPool(event: MouseEvent<HTMLAnchorElement>, row: CuratedMarket) {
    if (tokenId || !plainClick(event)) return;
    if (poolId === row.id) {
      closeDetail(event);
      return;
    }
    event.preventDefault();
    setPausedPool(null);
    history.pushState(history.state, "", event.currentTarget.href);
    setPoolId(row.id);
    focusAfterUpdate("alpha-token-title", "alpha-detail-back", true);
  }

  function closeDetail(event: MouseEvent<HTMLAnchorElement>) {
    if (!plainClick(event) || (!poolId && !onSelectToken)) return;
    event.preventDefault();
    setPausedTape(null);
    setPausedPool(null);
    if (poolId) {
      setPoolId(null);
      history.replaceState(history.state, "", "/alpha");
    } else onSelectToken?.(null);
    focusAfterUpdate(poolId ? `pool-row-${poolId}` : `alpha-row-${tokenId}`, "alpha-view-pools", true);
  }

  return <main className="workspace alpha-workspace alpha-research" aria-label="Alpha">
    <div className="alpha-workbench" data-inspecting={Boolean(tokenId || poolId)}
      data-list-closed={list.closed} data-list-compact={list.compact} style={list.style}>
      {(tokenId || poolId) && list.handle}
      <CandidateBoard board={board.data} error={board.error} tokenId={tokenId} poolId={poolId} inspect={inspect}>
        {pool.data?.markets.length ? <PoolTable markets={pool.data.markets} selected={poolId} inspect={inspectPool}/> :
          <div className="alpha-table-surface">{pool.error ? <div className="alpha-empty alpha-pool-error">
            <p role="status">Pool markets are temporarily unavailable.</p>
            <button type="button" className="glass-control" disabled={pool.isFetching} onClick={() => void pool.refetch()}>Retry</button>
          </div> : pool.data ? <p className="alpha-empty" role="status">No tracked pools are available.</p> :
            <RowSkeleton label="Loading pool markets"/>}</div>}
      </CandidateBoard>
      {(tokenId || poolId) && <aside className="alpha-detail-view" aria-label="Token evidence">
        {poolId ? <>
          <div className="alpha-detail-nav"><a id="alpha-detail-back" href="/alpha" onClick={closeDetail}>← Pools</a></div>
          {market ? <CuratedMarketDetail key={market.id} market={market} dark={dark} delayed={poolTape.error} tape={frozen ? frozen.snapshot : poolTape.data}
            reference={references?.find(item => item.symbol === (market.quoteUnit === "SOL" ? "SOL" : market.chain === "eip155:1" ? "ETH" : null))}
            paused={Boolean(frozen)} onToggle={() => setPausedPool(frozen ? null : { id: market.id, snapshot: poolTape.data })}/> :
            !pool.error && !pool.data ? <RowSkeleton label="Loading pool evidence" rows={3}/> : <p className="alpha-empty" role="status">
              {pool.error ? "Pool research is unavailable." : "This pool is outside the retained catalog."}</p>}
        </> : <AlphaResearchDetail key={tokenId} token={detail.data} candidate={candidate ?? undefined} dark={dark}
            tape={displayedTape.data} tapeError={displayedTape.error} tapePaused={Boolean(paused)}
            toggleTape={() => setPausedTape(!paused && tokenId ? { id: tokenId, ...tape } : null)}
            back={<a id="alpha-detail-back" className="alpha-back" href="/alpha" onClick={closeDetail} aria-label="Back to signals" title="Back to signals">←</a>}
            error={detail.error} pending={!detail.data} signal={candidate ? <SignalSummary candidate={candidate}
              current={Boolean(boardCandidate && !board.error && Date.now() - candidate.window.throughAt <= (board.data?.lookbackMs ?? 0))}/> : undefined}
            evidence={candidate || (tokenId && signalPool) ? <>
              {candidate && <SignalEvidence candidate={candidate} token={detail.data}/>}
              {tokenId && signalPool && <PoolWalletActivity id={tokenId} poolId={signalPool}/>}
            </> : undefined}/>}
      </aside>}
    </div>
  </main>;
}
