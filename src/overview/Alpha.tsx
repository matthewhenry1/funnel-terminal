import { QueryClient, QueryClientProvider, skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import type { z } from "zod";
import type { alphaCandidatesOutput, alphaTape, alphaToken, curatedMarketDirectorySchema } from "../mcp/contracts.js";
import { AlphaResearchDetail, SwapReceipts, TokenGlyph, age, formatSwapCount, short, stamp } from "./AlphaActivity.js";
import { TokenArtwork } from "./TokenArtwork.js";
import { CuratedMarketDetail, marketPrice, type CuratedMarket, type UsdReference } from "./CuratedMarketDetail.js";
import { usePanel } from "./PanelHandle.js";
import { ChartSource } from "./MarketCard.js";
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

function useAlphaData<T>(key: string | null, interval = 60_000, paused = false) {
  const { data, isError } = useQuery<T>({
    queryKey: ["alpha", key],
    enabled: key !== null && !paused,
    queryFn: key === null ? skipToken : async ({ signal }) => {
      const response = await fetch(key, { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
      if (!response.ok) throw new Error("Alpha response unavailable");
      return response.json();
    },
    refetchInterval: interval,
    refetchOnWindowFocus: interval < 60_000,
  });
  return { data: data ?? null, error: isError };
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

function focusAfterUpdate(id: string, otherwise = "alpha-board-title") {
  requestAnimationFrame(() => (document.getElementById(id) ?? document.getElementById(otherwise))?.focus({ preventScroll: true }));
}

function plainClick(event: MouseEvent<HTMLAnchorElement>) {
  return !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
}

const statusCopy: Record<Board["status"], string> = {
  observed: "Finalized evidence", partial: "Partial scan", stale: "Scan delayed", unavailable: "Coverage unavailable",
};

function Criteria({ criteria, reason }: { criteria?: Board["criteria"]; reason?: string | null }) {
  return <ChartSource label="Signal coverage and criteria">
    {reason === "rpc_rate_limited" && <div><dt>Scan delay</dt><dd>The Robinhood Chain provider is limiting requests. Ranking resumes after a verified scan.</dd></div>}
    {reason === "log_window_failed" && <div><dt>Scan delay</dt><dd>The collector could not verify a complete block of launch logs. Ranking resumes after a verified scan.</dd></div>}
    <div><dt>Eligible pools</dt><dd>Named Pons v3 pools quoted in native ETH. The latest observed window must be complete, unambiguous and end
      within the last hour. {criteria ? `The pilot requires ${criteria.minCountedBuys} counted buys and ${eth(criteria.minNetWei)} net inflow.` : "The pilot requires counted buys and material net inflow."}</dd></div>
    <div><dt>Acceleration</dt><dd>Gross ETH flow rises versus a separate, verified earlier window for the same pool.
      {criteria ? ` The pilot requires at least ${criteria.minGrossGrowthBps / 100}% growth across ${criteria.windowMs / 60_000}-minute windows up to ${criteria.maxComparisonGapMs / 60_000} minutes apart.` : ""}
      {" A zero earlier window can establish new buying. Launch-window buying is marked separately."}</dd></div>
    <div><dt>Exclusions</dt><dd>Complex swaps, launch transactions and launch-submitter swaps.</dd></div>
    <div><dt>Order</dt><dd>Verified acceleration first, then new or launch-window buying, then other net buying. Within each group, signal time comes first.
      Net ETH breaks ties within identical windows.</dd></div>
  </ChartSource>;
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

function CoveredPools({ markets, selected, inspect }: {
  markets: CuratedMarket[]; selected: string | null;
  inspect: (event: MouseEvent<HTMLAnchorElement>, market: CuratedMarket) => void;
}) {
  if (!markets.length) return null;
  return <section className="panel alpha-board alpha-covered" aria-label="Covered pools">
    <header className="section-head"><h2>Covered pools</h2></header>
    <ul>{markets.map(market => {
      const symbol = market.symbol;
      return <li key={market.id}>
        <a id={`pool-row-${market.id}`} href={`/alpha?pool=${encodeURIComponent(market.id)}`} aria-label={symbol + " pool"}
          aria-current={market.id === selected || undefined} onClick={event => inspect(event, market)}>
          <TokenArtwork chain={market.chain} address={market.token} symbol={symbol}/>
          <span className="alpha-covered-identity"><strong>{symbol} / {market.quoteUnit}</strong><small>{market.network} · {market.venue}</small></span>
          <span className="alpha-covered-price"><strong>{market.price ? marketPrice(market.price.value, market.quoteUnit) : "—"}</strong>
            <small>{market.state === "observed" ? "Finalized" : market.state === "stale" ? "Last known" : "Awaiting data"}{market.anchor && " · " + clock.format(market.anchor.at)}</small></span>
        </a>
      </li>;
    })}</ul>
  </section>;
}

function CandidateBoard({ board, error, tokenId, inspect, children }: {
  board: Board | null; error: boolean; tokenId?: string | null;
  inspect: (event: MouseEvent<HTMLAnchorElement>, candidate: Candidate) => void; children?: ReactNode;
}) {
  const now = Date.now();
  const status = board ? statusCopy[board.status] : statusCopy.unavailable;
  const [sort, setSort] = useState("signal");
  const rows = board?.candidates ?? [];
  const sorted = sort === "signal" ? rows : rows.toSorted((a, b) => {
    if (sort === "recent") return b.window.throughAt - a.window.throughAt;
    const value = (row: Candidate) => sort === "gross" ? BigInt(row.buyWei) + BigInt(row.sellWei) : BigInt(row.netWei);
    const left = value(a);
    const right = value(b);
    return left === right ? 0 : left > right ? -1 : 1;
  });
  const waiting = !board && !error;
  const countLabel = board?.status === "observed" ? `${counts.format(board.poolsReviewed)} ${board.poolsReviewed === 1 ? "pool" : "pools"} reviewed` : null;
  return <div className="alpha-scan" id="alpha-scan">
    <h1 id="alpha-board-title" className="visually-hidden" tabIndex={-1}>Alpha</h1>
    {rows.length === 0 && children}
    <section className="panel alpha-board" data-compact={rows.length === 0 || undefined} aria-label="Alpha signals">
      <header className="section-head alpha-board-head">
        <div className="alpha-board-scope">
          <h2>Robinhood signals</h2>
          <span role="status">{waiting ? "Checking…" : error ? "Scan unavailable" :
            !rows.length && board?.status === "observed" ? "No qualifying signals" : status}</span>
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
    </section>
    {rows.length > 0 && children}
  </div>;
}

type AlphaProps = { active: boolean; tokenId?: string | null; onSelectToken?: (id: string | null) => void; references?: UsdReference[] };

export function Alpha(props: AlphaProps) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { networkMode: "always", retry: false, refetchOnWindowFocus: false,
      refetchOnReconnect: false, refetchIntervalInBackground: false } },
  }));
  return <QueryClientProvider client={client}><AlphaWorkspace {...props}/></QueryClientProvider>;
}

function AlphaWorkspace({ active, tokenId, onSelectToken, references }: AlphaProps) {
  const list = usePanel({ key: "alpha", id: "alpha-scan", name: "Signals", side: "left" });
  const [poolId, setPoolId] = useState(() => new URLSearchParams(location.search).get("pool"));
  const [pinned, setPinned] = useState<Candidate | null>(null);
  const [pausedTape, setPausedTape] = useState<{ id: string; data: Tape | null; error: boolean } | null>(null);
  const [pausedMarket, setPausedMarket] = useState<CuratedMarket | null>(null);
  const board = useAlphaData<Board>(active ? "/api/alpha/candidates" : null);
  const detail = useAlphaData<Token>(active && tokenId ? "/api/alpha/token?" + new URLSearchParams({ id: tokenId }) : null);
  const pool = useAlphaData<z.infer<typeof curatedMarketDirectorySchema>>(active ? "/api/alpha/markets" : null);
  const frozen = pausedMarket?.id === poolId ? pausedMarket : null;
  const activePool = useAlphaData<z.infer<typeof curatedMarketDirectorySchema>>(active && poolId && !tokenId ?
    "/api/alpha/market-live?" + new URLSearchParams({ id: poolId }) : null, 10_000, Boolean(frozen));
  const market = frozen ?? activePool.data?.markets[0] ?? pool.data?.markets.find(item => item.id === poolId);
  const boardCandidate = board.data?.candidates.find(row => row.id === tokenId);
  const candidate = boardCandidate ?? (pinned?.id === tokenId ? pinned : null);
  const paused = pausedTape?.id === tokenId ? pausedTape : null;
  const tape = useAlphaData<Tape>(active && tokenId && (candidate || detail.data?.launch?.pool)
    ? "/api/alpha/tape?" + new URLSearchParams({ id: tokenId }) : null, 12_000, Boolean(paused));
  const displayedTape = paused ?? tape;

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
    focusAfterUpdate("alpha-token-title");
  }

  function inspectPool(event: MouseEvent<HTMLAnchorElement>, row: CuratedMarket) {
    if (tokenId || !plainClick(event)) return;
    if (poolId === row.id) {
      closeDetail(event);
      return;
    }
    event.preventDefault();
    setPausedMarket(null);
    history.pushState(history.state, "", event.currentTarget.href);
    setPoolId(row.id);
    focusAfterUpdate("alpha-token-title");
  }

  function closeDetail(event: MouseEvent<HTMLAnchorElement>) {
    if (!plainClick(event) || (!poolId && !onSelectToken)) return;
    event.preventDefault();
    setPausedTape(null);
    setPausedMarket(null);
    if (poolId) {
      setPoolId(null);
      history.replaceState(history.state, "", "/alpha");
    } else onSelectToken?.(null);
    focusAfterUpdate(poolId ? `pool-row-${poolId}` : `alpha-row-${tokenId}`);
  }

  return <main className="workspace alpha-workspace alpha-research" aria-label="Alpha">
    <div className="alpha-workbench" data-inspecting={Boolean(tokenId || poolId)}
      data-list-closed={list.closed} data-list-compact={list.compact} style={list.style}>
      {(tokenId || poolId) && list.handle}
      <CandidateBoard board={board.data} error={board.error} tokenId={tokenId} inspect={inspect}>
        <CoveredPools markets={pool.data?.markets ?? []} selected={poolId} inspect={inspectPool}/>
      </CandidateBoard>
      {(tokenId || poolId) && <aside className="alpha-detail-view" aria-label="Token evidence">
        {poolId ? <>
          <div className="alpha-detail-nav"><a href="/alpha" onClick={closeDetail}>← Alpha</a></div>
          {market ? <CuratedMarketDetail key={market.id} market={market} delayed={activePool.error}
            reference={references?.find(item => item.symbol === (market.quoteUnit === "SOL" ? "SOL" : market.chain === "eip155:1" ? "ETH" : null))}
            paused={Boolean(frozen)} onToggle={() => setPausedMarket(frozen ? null : market)}/> : <p className="alpha-empty" role="status">
            {pool.error ? "Pool research is unavailable." : pool.data ? "This pool is outside the retained catalog." : "Loading pool evidence…"}</p>}
        </> : <AlphaResearchDetail key={tokenId} token={detail.data} candidate={candidate ?? undefined}
            tape={displayedTape.data} tapeError={displayedTape.error} tapePaused={Boolean(paused)}
            toggleTape={() => setPausedTape(!paused && tokenId ? { id: tokenId, ...tape } : null)}
            back={<a className="alpha-back" href="/alpha" onClick={closeDetail} aria-label="Back to signals" title="Back to signals">←</a>}
            error={detail.error} pending={!detail.data} signal={candidate ? <SignalSummary candidate={candidate}
              current={Boolean(boardCandidate && !board.error && Date.now() - candidate.window.throughAt <= (board.data?.lookbackMs ?? 0))}/> : undefined}
            evidence={candidate ? <SignalEvidence candidate={candidate} token={detail.data}/> : undefined}/>}
      </aside>}
    </div>
  </main>;
}
