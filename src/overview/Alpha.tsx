import { AlphaTraderTape, AlphaTraders } from "./AlphaTraders.js";
import { assetIdForAddress } from "../research/asset-identity.js";
import { InlineAssetProfile } from "./AssetProfile.js";
import type { listProfilesOutput } from "../research/profile-contract.js";
import { QueryClient, QueryClientProvider, skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import type { z } from "zod";
import type { alphaCandidatesOutput, alphaPaperHistory, alphaTape, alphaToken, alphaWalletsOutput, curatedMarketDirectorySchema, launches } from "../mcp/contracts.js";
import { AlphaResearchDetail, SwapReceipts, age, formatSwapCount, stamp } from "./AlphaActivity.js";
import type { marketSentimentSchema } from "../market/sentiment-schema.js";
import type { alphaDiscoveryOutput } from "../onchain/alpha-discovery.js";
import { AlphaDiscovery, type DiscoveryLabel, type DiscoveryType } from "./AlphaDiscovery.js";
import { AlphaPaperHistory } from "./AlphaPaperHistory.js";
import { AlphaSentiment } from "./AlphaSentiment.js";
import type { walletLeadersOutput } from "../onchain/alpha-wallet-leaders.js";
import { AlphaTopWallets, type WalletNetwork } from "./AlphaTopWallets.js";
import { AlphaWallets } from "./AlphaWallets.js";
import { RowSkeleton } from "./Skeleton.js";
import { CuratedMarketDetail, type CuratedMarket, type PoolTape, type UsdReference } from "./CuratedMarketDetail.js";
import { usePanel } from "./PanelHandle.js";
import "./alpha-activity.css";

type Board = z.infer<typeof alphaCandidatesOutput>;
type Candidate = Board["candidates"][number];
type Token = z.infer<typeof alphaToken>;
type Tape = z.infer<typeof alphaTape>;
export type AlphaTab = "assets" | "wallets" | "activity" | "pool-flow" | "paper-results";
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

function DiscoveryBoard({ active, board, error, tokenId, poolId, pools, inspect, inspectToken, inspectPool, onProfile, onAssetProfile, tab, onSelectTab }: {
  onProfile: (id: string, trigger: HTMLElement) => void;
  active: boolean; board: Board | null; error: boolean; tokenId?: string | null; poolId?: string | null;
  pools: ReturnType<typeof useAlphaData<z.infer<typeof curatedMarketDirectorySchema>>>;
  inspect: (event: MouseEvent<HTMLAnchorElement>, candidate: Candidate) => void;
  inspectToken: (event: MouseEvent<HTMLAnchorElement>, id: string) => void;
  inspectPool: (event: MouseEvent<HTMLAnchorElement>, market: CuratedMarket) => void;
  onAssetProfile: (id: string, trigger: HTMLElement) => void;
  tab: AlphaTab; onSelectTab: (tab: AlphaTab) => void;
}) {
  const walletTab = useRef<"wallets" | "activity" | "pool-flow">("wallets");
  const [assetType, setAssetType] = useState<DiscoveryType>("");
  const [label, setLabel] = useState<DiscoveryLabel>("");
  const [walletNetwork, setWalletNetwork] = useState<WalletNetwork>("");
  const [paperCursor, setPaperCursor] = useState<number>();
  const sourcesId = useId();
  const inspecting = Boolean(tokenId || poolId);
  const currentTab = inspecting ? "assets" : tab;
  const showingAssets = currentTab === "assets";
  const showingPaper = currentTab === "paper-results";
  const showingWallets = !showingAssets && !showingPaper;
  const type = inspecting && assetType === "equity" ? "" : assetType;
  const showingRankings = currentTab === "wallets";
  const showingActivity = currentTab === "activity";
  const showingPoolFlow = currentTab === "pool-flow";
  const discovering = active && showingAssets;
  const browseJupiter = discovering && (type === "" || type === "token" || type === "solana");
  const browseEquities = discovering && !inspecting && (type === "" || type === "equity");
  const equities = useAlphaData<z.infer<typeof listProfilesOutput>>(browseEquities ? "/api/company-profiles" : null, false);
  type Discovery = z.infer<typeof alphaDiscoveryOutput>;
  const recent = useAlphaData<Discovery>(browseJupiter ? "/api/alpha/discovery?mode=recent" : null);
  const trending = useAlphaData<Discovery>(browseJupiter ? "/api/alpha/discovery?mode=trending" : null, 300_000);
  const launchDiscovery = useAlphaData<z.infer<typeof launches>>(discovering && (type === "" || type === "token" || type === "robinhood") ?
    "/api/alpha/launches?limit=25&includeMarketSnapshots=true" : null);
  const sentiment = useAlphaData<z.infer<typeof marketSentimentSchema>>(active && !inspecting ? "/api/alpha/sentiment" : null, 300_000);
  const browsingWallets = active && showingPoolFlow;
  const wallets = useAlphaData<z.infer<typeof alphaWalletsOutput>>(browsingWallets && (walletNetwork === "" || walletNetwork === "robinhood") ? "/api/alpha/wallets" : null);
  const leaders = useAlphaData<z.infer<typeof walletLeadersOutput>>(browsingWallets && (walletNetwork === "" || walletNetwork === "solana") ? "/api/alpha/wallet-leaders" : null, 300_000);
  useEffect(() => {
    if (inspecting) {
      setAssetType(current => current === "equity" ? "" : current);
    }
  }, [inspecting]);

  useEffect(() => {
    if (currentTab === "wallets" || currentTab === "activity" || currentTab === "pool-flow") walletTab.current = currentTab;
  }, [currentTab]);

  function openPaper(cursor?: number) {
    setPaperCursor(cursor);
    onSelectTab("paper-results");
    focusAfterUpdate(cursor === undefined ? "alpha-view-paper" : "alpha-paper-history-title", "alpha-view-paper", true);
  }

  const source = showingAssets ? { key: "discover", label: "Asset sources" } :
    showingPoolFlow ? { key: "wallets", label: "Pool flow sources" } :
    showingPaper ? { key: "paper", label: "How paper results are measured" } : null;
  const tools = <div className="alpha-discovery-tools">
    <nav className="alpha-views" aria-label="Alpha views">
      <button type="button" id="alpha-view-assets" aria-pressed={showingAssets}
        onClick={() => { if (!showingAssets) onSelectTab("assets"); }}>Assets</button>
      {!inspecting && <>
        <button type="button" id="alpha-view-wallets" aria-pressed={showingWallets}
          onClick={() => onSelectTab(walletTab.current)}>Wallets</button>
        <button type="button" id="alpha-view-paper" aria-pressed={showingPaper}
          onClick={() => openPaper()}>Paper results</button>
      </>}
    </nav>
    {showingWallets && <nav className="alpha-views alpha-subviews" aria-label="Wallet views">
      <button type="button" aria-pressed={showingRankings} onClick={() => onSelectTab("wallets")}>Rankings</button>
      <button type="button" aria-pressed={showingActivity} onClick={() => onSelectTab("activity")}>Activity</button>
      <button type="button" aria-pressed={showingPoolFlow} onClick={() => onSelectTab("pool-flow")}>Pool flow</button>
    </nav>}
    {!inspecting && source && <button type="button" className="alpha-source-toggle"
      aria-label={source.label} title="Sources" popoverTarget={sourcesId + "-" + source.key}>
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.45" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5"/><path d="M10 9v4.5m0-7v.25" strokeLinecap="round"/>
      </svg>
    </button>}
  </div>;
  return <div className="alpha-scan" id="alpha-scan">
    <h1 id="alpha-board-title" className="visually-hidden" tabIndex={-1}>Alpha</h1>
    {!inspecting && <AlphaSentiment data={sentiment.data} error={sentiment.error}/>}
    {tools}
    <div hidden={!showingAssets}>
      <AlphaDiscovery robinhood={launchDiscovery} recent={recent} trending={trending} pools={pools} equities={equities}
        type={type} label={label} onType={setAssetType} onLabel={setLabel} onCompanyProfile={onProfile} board={board} boardError={error}
        tokenId={tokenId} poolId={poolId} inspect={inspect} inspectToken={inspectToken} inspectPool={inspectPool} onAssetProfile={onAssetProfile}
        inspectPublication={openPaper} discoverActive={discovering} sourcesId={sourcesId + "-discover"}/>
    </div>
    {showingActivity && <AlphaTraderTape active={active}/>}
    {showingPoolFlow && <AlphaTopWallets network={walletNetwork} onNetwork={setWalletNetwork}
      robinhood={wallets} solana={leaders} sourcesId={sourcesId + "-wallets"}/>}
    <div hidden={!showingRankings}>
      <AlphaTraders active={active && showingRankings}/>
    </div>
    {showingPaper && <PaperHistoryPanel key={paperCursor ?? "latest"} initialCursor={paperCursor}
      sourcesId={sourcesId + "-paper"}/>}
  </div>;
}

function PaperHistoryPanel({ initialCursor, sourcesId }: { initialCursor?: number; sourcesId: string }) {
  const [pages, setPages] = useState<number[]>(initialCursor === undefined ? [] : [initialCursor + 1]);
  const before = pages.at(-1);
  const path = "/api/alpha/paper-history" + (before === undefined ? "" : "?before=" + before);
  const query = useAlphaData<z.infer<typeof alphaPaperHistory>>(path, false);
  function changePage(nextPages: number[]) {
    setPages(nextPages);
    focusAfterUpdate("alpha-paper-history-title", "alpha-view-paper", true);
  }
  const nextBefore = query.data?.nextBefore;
  return <AlphaPaperHistory data={query.data} error={query.error} loading={query.isFetching} sourcesId={sourcesId}
    refresh={() => { void query.refetch(); }} previous={pages.length ? () => changePage(pages.slice(0, -1)) : undefined}
    next={nextBefore ? () => changePage([...pages, nextBefore]) : undefined}/>;
}

type AlphaProps = { active: boolean; dark: boolean; tab: AlphaTab; onSelectTab: (tab: AlphaTab) => void; tokenId?: string | null; onSelectToken?: (id: string | null) => void; references?: UsdReference[]; onProfile: (id: string, trigger: HTMLElement) => void; onAssetProfile: (id: string, trigger: HTMLElement) => void };

export function Alpha(props: AlphaProps) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { networkMode: "always", retry: false, refetchOnWindowFocus: false,
      refetchOnReconnect: false, refetchIntervalInBackground: false } },
  }));
  return <QueryClientProvider client={client}><AlphaWorkspace {...props}/></QueryClientProvider>;
}

function AlphaWorkspace({ active, dark, tab, onSelectTab, tokenId, onSelectToken, onProfile, onAssetProfile, references }: AlphaProps) {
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

  const list = usePanel({ key: "alpha", id: "alpha-scan", name: "Assets", side: "left" });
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
  const curatedProfileId = market ? assetIdForAddress(market.chain, market.token) : null;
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
    focusAfterUpdate(poolId ? `pool-row-${poolId}` : `alpha-row-${tokenId}`, "alpha-view-assets", true);
  }

  return <main ref={workspaceRef} className="workspace alpha-workspace alpha-research" aria-label="Alpha">
    <div className="alpha-workbench" data-inspecting={Boolean(tokenId || poolId)}
      data-list-closed={list.closed} data-list-compact={list.compact} style={list.style}>
      {(tokenId || poolId) && list.handle}
      <DiscoveryBoard active={active} board={board.data} error={board.error} tokenId={tokenId} poolId={poolId}
        tab={tab} onSelectTab={onSelectTab} pools={pool} inspect={inspect} inspectToken={inspectToken} inspectPool={inspectPool} onProfile={onProfile} onAssetProfile={onAssetProfile}/>
      {(tokenId || poolId) && <aside className="alpha-detail-view" aria-label="Token evidence">
        {poolId ? <>
          <div className="alpha-detail-nav"><a id="alpha-detail-back" href="/alpha" onClick={closeDetail}>← Assets</a></div>
          {market ? <><CuratedMarketDetail key={market.id} market={market} dark={dark} delayed={poolTape.error} tape={frozen ? frozen.snapshot : poolTape.data}
            reference={references?.find(item => item.symbol === (market.quoteUnit === "SOL" ? "SOL" : market.chain === "eip155:1" ? "ETH" : null))}
            paused={Boolean(frozen)} onToggle={() => setPausedPool(frozen ? null : { id: market.id, snapshot: poolTape.data })}/>
            {curatedProfileId && <InlineAssetProfile key={curatedProfileId} id={curatedProfileId}/>}</> :
            !pool.error && !pool.data ? <RowSkeleton label="Loading pool evidence" rows={3}/> : <p className="alpha-empty" role="status">
              {pool.error ? "Pool research is unavailable." : "This pool is outside the retained catalog."}</p>}
        </> : <AlphaResearchDetail key={tokenId} token={detail.data} candidate={candidate ?? undefined} dark={dark}
            tape={displayedTape.data} tapeError={displayedTape.error} tapePaused={Boolean(paused)}
            toggleTape={() => setPausedTape(!paused && tokenId ? { id: tokenId, ...tape } : null)}
            back={<a id="alpha-detail-back" className="alpha-back" href="/alpha" onClick={closeDetail} aria-label="Back to Assets" title="Back to Assets">←</a>}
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
