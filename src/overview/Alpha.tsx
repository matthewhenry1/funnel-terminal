import type { listProfilesOutput } from "../research/profile-contract.js";
import { QueryClient, QueryClientProvider, skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import type { z } from "zod";
import type { alphaCandidatesOutput, alphaPaperHistory, alphaTape, alphaToken, alphaWalletsOutput, curatedMarketDirectorySchema, launches } from "../mcp/contracts.js";
import { AlphaResearchDetail, SwapReceipts, age, formatSwapCount, short, stamp } from "./AlphaActivity.js";
import type { marketSentimentSchema } from "../market/sentiment-schema.js";
import type { alphaDiscoveryOutput } from "../onchain/alpha-discovery.js";
import { AlphaDiscovery, type DiscoveryLabel, type DiscoveryNetwork } from "./AlphaDiscovery.js";
import { AlphaPaperHistory } from "./AlphaPaperHistory.js";
import { AlphaSentiment } from "./AlphaSentiment.js";
import { AlphaWallets } from "./AlphaWallets.js";
import { RowSkeleton } from "./Skeleton.js";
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
    if (target && reveal) {
      const box = target.getBoundingClientRect();
      const headerBottom = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
      if (box.top < headerBottom) target.scrollIntoView({ block: "start" });
      else if (box.bottom > innerHeight) target.scrollIntoView({ block: "nearest" });
    }
  });
}

function plainClick(event: MouseEvent<HTMLAnchorElement>) {
  return !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
}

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

function EquityCoverage({ active, onProfile }: {
  active: boolean; onProfile: (id: string, trigger: HTMLButtonElement) => void;
}) {
  const profiles = useAlphaData<z.infer<typeof listProfilesOutput>>(active ? "/api/company-profiles" : null, false);
  const [sort, setSort] = useState<"instrumentId" | "name" | "state">("instrumentId");
  const [ascending, setAscending] = useState(true);
  const rows = (profiles.data?.issuers ?? []).toSorted((a, b) =>
    (ascending ? 1 : -1) * a[sort].localeCompare(b[sort]));
  function column(field: typeof sort, name: string) {
    return <th scope="col" aria-sort={sort === field ? (ascending ? "ascending" : "descending") : undefined}>
      <button type="button" className="watch-sort" onClick={() => {
        setAscending(sort !== field || !ascending);
        setSort(field);
      }}>{name}</button>
    </th>;
  }
  return <section className="panel" aria-label="Equity coverage">
    {profiles.error || !profiles.data ? <p className="empty" role="status">
      {profiles.error ? "Equity coverage could not be loaded." : "Loading equity coverage…"}
    </p> : <div className="profile-table"><table>
      <thead><tr>{column("instrumentId", "Ticker")}{column("name", "Company")}{column("state", "Coverage")}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.instrumentId}>
        <th scope="row">{row.instrumentId}</th>
        <td><button type="button" className="watch-sort" aria-haspopup="dialog"
          onClick={event => onProfile(row.instrumentId, event.currentTarget)}>{row.name}</button></td>
        <td>{row.isStale ? "Review due" : row.state === "unavailable" ? "Awaiting publication" :
          row.state === "partial" ? "Partial" : "Available"}</td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}

function DiscoveryBoard({ active, board, error, tokenId, poolId, pools, inspect, inspectToken, inspectPool, onProfile }: {
  onProfile: (id: string, trigger: HTMLButtonElement) => void;
  active: boolean; board: Board | null; error: boolean; tokenId?: string | null; poolId?: string | null;
  pools: ReturnType<typeof useAlphaData<z.infer<typeof curatedMarketDirectorySchema>>>;
  inspect: (event: MouseEvent<HTMLAnchorElement>, candidate: Candidate) => void;
  inspectToken: (event: MouseEvent<HTMLAnchorElement>, id: string) => void;
  inspectPool: (event: MouseEvent<HTMLAnchorElement>, market: CuratedMarket) => void;
}) {
  const now = Date.now();
  const [view, setView] = useState<"discover" | "wallets" | "equities">("discover");
  const [network, setNetwork] = useState<DiscoveryNetwork>("");
  const [label, setLabel] = useState<DiscoveryLabel>("");
  const [history, setHistory] = useState<{ cursor?: number } | null>(null);
  const inspecting = !!(tokenId || poolId);
  const discovering = active && view === "discover";
  const browseJupiter = discovering && (network === "" || network === "solana");
  type Discovery = z.infer<typeof alphaDiscoveryOutput>;
  const recent = useAlphaData<Discovery>(browseJupiter ? "/api/alpha/discovery?mode=recent" : null);
  const trending = useAlphaData<Discovery>(browseJupiter ? "/api/alpha/discovery?mode=trending" : null, 300_000);
  const launchDiscovery = useAlphaData<z.infer<typeof launches>>(discovering && (network === "" || network === "robinhood") ?
    "/api/alpha/launches?limit=25&includeMarketSnapshots=true" : null);
  const sentiment = useAlphaData<z.infer<typeof marketSentimentSchema>>(active && !inspecting ? "/api/alpha/sentiment" : null, 300_000);
  const wallets = useAlphaData<z.infer<typeof alphaWalletsOutput>>(active && view === "wallets" && !inspecting ? "/api/alpha/wallets" : null);
  useEffect(() => {
    if (inspecting) setView("discover");
  }, [inspecting]);

  const rows = error || board?.status !== "observed" ? [] : board.candidates;
  const publications = board?.recentPublications ?? [];
  const currentTicker = rows.toSorted((left, right) => right.window.throughAt - left.window.throughAt).slice(0, 3);
  const names = tickerNames(currentTicker.length ? currentTicker : publications);
  function openView(next: typeof view) {
    setView(next);
    focusAfterUpdate("alpha-view-" + next);
  }

  function openPaper(cursor?: number) {
    setView("discover");
    setHistory({ cursor });
    focusAfterUpdate("alpha-paper-history-title", "alpha-board-title", true);
  }

  const navigation = <nav className="alpha-views" aria-label="Alpha views">
    <button type="button" id="alpha-view-discover" aria-pressed={view === "discover"} onClick={() => openView("discover")}>Discover</button>
    {!inspecting && <button type="button" id="alpha-view-wallets" aria-pressed={view === "wallets"}
      onClick={() => openView("wallets")}>Wallets</button>}
    {!inspecting && <button type="button" id="alpha-view-equities" aria-pressed={view === "equities"}
      onClick={() => openView("equities")}>Equities</button>}
  </nav>;
  const tools = <div className="alpha-discovery-tools">
    {navigation}
    {!inspecting && (currentTicker.length > 0 || publications.length > 0) && <div className="alpha-signal-strip" role="region" aria-label="Robinhood Chain signal ticker">
      <span>Robinhood</span>
      {currentTicker.length > 0 ? <ul>{currentTicker.map((candidate, index) => <li key={candidate.id}>
        <a href={`/alpha/${candidate.id}`} onClick={event => inspect(event, candidate)}>
          <strong title={candidate.contract}>{names[index]}</strong>
          <span>{signals[candidate.signal]}</span>
          <span className="up">{eth(candidate.netWei, true)}</span>
        </a>
      </li>)}</ul> : <>
        <span className="alpha-published-label">Earlier</span>
        <ul aria-label="Earlier signal publications">{publications.map((publication, index) => <li key={publication.cursor}>
          <button type="button" onClick={() => openPaper(publication.cursor)} title={signals[publication.signal]}>
            <strong title={publication.id.split(":")[1]}>{names[index]}</strong>
            <span>{eth(publication.netWei, true)}</span>
            <time dateTime={new Date(publication.publishedAt).toISOString()} title={stamp.format(publication.publishedAt)}>
              {age(publication.publishedAt, now)} ago
            </time>
          </button>
        </li>)}</ul>
      </>}
    </div>}
    {!inspecting && view === "discover" && <button type="button" id="alpha-history-toggle" className="glass-control"
      aria-expanded={!!history} aria-controls={history ? "alpha-discovery-history" : undefined}
      onClick={() => history ? setHistory(null) : openPaper()}>Paper history</button>}
    {view === "discover" && <Criteria criteria={board?.criteria} reason={board?.reason}/>}
  </div>;
  const paperHistory = history && !inspecting && <div className="alpha-discovery-history" id="alpha-discovery-history">
    <button type="button" className="glass-control alpha-history-close" onClick={() => {
      setHistory(null);
      focusAfterUpdate("alpha-history-toggle", "alpha-board-title", true);
    }}>Close history</button>
    <PaperHistoryPanel key={history.cursor ?? "latest"} initialCursor={history.cursor}/>
  </div>;

  return <div className="alpha-scan" id="alpha-scan">
    <h1 id="alpha-board-title" className="visually-hidden" tabIndex={-1}>Alpha</h1>
    {!inspecting && <AlphaSentiment data={sentiment.data} error={sentiment.error}/>}
    {tools}
    <div hidden={view !== "discover"}>
      <AlphaDiscovery robinhood={launchDiscovery} recent={recent} trending={trending} pools={pools}
        network={network} label={label} onNetwork={setNetwork} onLabel={setLabel} board={board} boardError={error}
        tokenId={tokenId} poolId={poolId} inspect={inspect} inspectToken={inspectToken} inspectPool={inspectPool}
        inspectPublication={openPaper} discoverActive={discovering}
        paperHistory={view === "discover" ? paperHistory : null}/>
    </div>
    {view === "equities" && !inspecting && <EquityCoverage active={active} onProfile={onProfile}/>}
    {view === "wallets" && !inspecting && <AlphaWallets data={wallets.data} error={wallets.error}/>}
  </div>;
}

function PaperHistoryPanel({ initialCursor }: { initialCursor?: number }) {
  const [pages, setPages] = useState<number[]>(initialCursor === undefined ? [] : [initialCursor + 1]);
  const before = pages.at(-1);
  const path = "/api/alpha/paper-history" + (before === undefined ? "" : "?before=" + before);
  const query = useAlphaData<z.infer<typeof alphaPaperHistory>>(path, false);
  return <AlphaPaperHistory data={query.data} error={query.error} loading={query.isFetching}
    refresh={() => { void query.refetch(); }} previous={pages.length ? () => setPages(pages.slice(0, -1)) : undefined}
    next={query.data?.nextBefore ? () => {
      const cursor = query.data?.nextBefore;
      if (cursor) setPages([...pages, cursor]);
    } : undefined}/>;
}

type AlphaProps = { active: boolean; dark: boolean; tokenId?: string | null; onSelectToken?: (id: string | null) => void; references?: UsdReference[]; onProfile: (id: string, trigger: HTMLButtonElement) => void };

export function Alpha(props: AlphaProps) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { networkMode: "always", retry: false, refetchOnWindowFocus: false,
      refetchOnReconnect: false, refetchIntervalInBackground: false } },
  }));
  return <QueryClientProvider client={client}><AlphaWorkspace {...props}/></QueryClientProvider>;
}

function AlphaWorkspace({ active, dark, tokenId, onSelectToken, onProfile, references }: AlphaProps) {
  const workspaceRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const workspace = workspaceRef.current;
    const header = document.querySelector(".bar");
    if (!active || !workspace || !header) return;

    const updateHeaderHeight = () => {
      workspace.style.setProperty("--alpha-bar-height", `${header.getBoundingClientRect().height}px`);
    };

    updateHeaderHeight();
    const observer = new ResizeObserver(updateHeaderHeight);
    observer.observe(header);
    return () => observer.disconnect();
  }, [active]);

  const list = usePanel({ key: "alpha", id: "alpha-scan", name: "Discover", side: "left" });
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

  function inspectToken(event: MouseEvent<HTMLAnchorElement>, id: string, item?: Candidate) {
    if (!onSelectToken || !plainClick(event)) return;
    if (id === tokenId) {
      closeDetail(event);
      return;
    }
    event.preventDefault();
    setPinned(item ?? null);
    setPausedTape(null);
    setPoolId(null);
    onSelectToken(id);
    focusAfterUpdate("alpha-token-title", "alpha-detail-back", true);
  }

  function inspect(event: MouseEvent<HTMLAnchorElement>, item: Candidate) {
    inspectToken(event, item.id, item);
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
    focusAfterUpdate(poolId ? `pool-row-${poolId}` : `alpha-row-${tokenId}`, "alpha-view-discover", true);
  }

  return <main ref={workspaceRef} className="workspace alpha-workspace alpha-research" aria-label="Alpha">
    <div className="alpha-workbench" data-inspecting={Boolean(tokenId || poolId)}
      data-list-closed={list.closed} data-list-compact={list.compact} style={list.style}>
      {(tokenId || poolId) && list.handle}
      <DiscoveryBoard active={active} board={board.data} error={board.error} tokenId={tokenId} poolId={poolId}
        pools={pool} inspect={inspect} inspectToken={inspectToken} inspectPool={inspectPool} onProfile={onProfile}/>
      {(tokenId || poolId) && <aside className="alpha-detail-view" aria-label="Token evidence">
        {poolId ? <>
          <div className="alpha-detail-nav"><a id="alpha-detail-back" href="/alpha" onClick={closeDetail}>← Discover</a></div>
          {market ? <CuratedMarketDetail key={market.id} market={market} dark={dark} delayed={poolTape.error} tape={frozen ? frozen.snapshot : poolTape.data}
            reference={references?.find(item => item.symbol === (market.quoteUnit === "SOL" ? "SOL" : market.chain === "eip155:1" ? "ETH" : null))}
            paused={Boolean(frozen)} onToggle={() => setPausedPool(frozen ? null : { id: market.id, snapshot: poolTape.data })}/> :
            !pool.error && !pool.data ? <RowSkeleton label="Loading pool evidence" rows={3}/> : <p className="alpha-empty" role="status">
              {pool.error ? "Pool research is unavailable." : "This pool is outside the retained catalog."}</p>}
        </> : <AlphaResearchDetail key={tokenId} token={detail.data} candidate={candidate ?? undefined} dark={dark}
            tape={displayedTape.data} tapeError={displayedTape.error} tapePaused={Boolean(paused)}
            toggleTape={() => setPausedTape(!paused && tokenId ? { id: tokenId, ...tape } : null)}
            back={<a id="alpha-detail-back" className="alpha-back" href="/alpha" onClick={closeDetail} aria-label="Back to Discover" title="Back to Discover">←</a>}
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
