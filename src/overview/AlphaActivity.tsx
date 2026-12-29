import { useState } from "react";
import type { ReactNode } from "react";
import type { z } from "zod";
import type { alphaCandidatesOutput, alphaTape, alphaToken } from "../mcp/contracts.js";
import { AlphaCopyAddress } from "./AlphaCopyAddress.js";
import { AlphaPriceHistory } from "./AlphaPriceHistory.js";
import { RowSkeleton } from "./Skeleton.js";
import { ActivityPanel } from "./ActivityPanel.js";
import { ChartPanel } from "./MarketCard.js";
import { HistoryPlot } from "./HistoryPlot.js";

type Token = z.infer<typeof alphaToken>;
type Tape = z.infer<typeof alphaTape>;
type Candidate = z.infer<typeof alphaCandidatesOutput>["candidates"][number];
type Swap = Candidate["swaps"][number] | Tape["swaps"][number];
type PoolMarket = NonNullable<Token["market"]>;
type Flow = Pick<NonNullable<Token["flow"]>, "buyWei" | "sellWei" | "netWei" | "unrankedReason">;
type Identity = Pick<NonNullable<Token["metadata"]>, "name" | "symbol"> | null | undefined;
export const stamp = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "UTC", timeZoneName: "short" });
const precision = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 4 });
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 });
const scientific = new Intl.NumberFormat(undefined, { notation: "scientific", maximumSignificantDigits: 4 });
export const short = (id: string) => id.slice(0, 8) + "…" + id.slice(-4);

export function formatSwapCount(count: number, direction: "buy" | "sell") {
  return `${count.toLocaleString()} ${direction}${count === 1 ? "" : "s"}`;
}

export function age(at: number, now: number) {
  const minutes = Math.floor(Math.max(now - at, 0) / 60_000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return minutes + "m";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h";
  return Math.floor(minutes / 1440) + "d";
}

function eth(raw: string, signed = false) {
  const value = BigInt(raw);
  const magnitude = Number(value < 0n ? -value : value) / 1e18;
  const sign = value < 0n ? "−" : signed && value > 0n ? "+" : "";
  return sign + (magnitude && magnitude < 0.000001 ? precision.format(magnitude * 1e9) + " nETH" : precision.format(magnitude) + " ETH");
}

export function TokenGlyph({ identity, contract, imageUrl }: { identity?: Identity; contract: string; imageUrl?: string | null }) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const [loadedImage, setLoadedImage] = useState<string | null>(null);
  const suffix = contract.slice(-2);
  const seed = /^[0-9a-f]{2}$/i.test(suffix) ? Number.parseInt(suffix, 16) :
    Array.from(suffix).reduce((sum, character) => sum + character.charCodeAt(0), 0);
  const text = (identity?.symbol ?? identity?.name ?? contract.slice(-2)).trim();
  const image = imageUrl && failedImage !== imageUrl ? imageUrl : null;
  const ready = image !== null && loadedImage === image;
  return <span className="alpha-token-glyph" data-tint={seed % 4} aria-hidden="true">
    {!ready && Array.from(text).slice(0, 2).join("").toUpperCase()}
    {image && <img src={image} loading="lazy" referrerPolicy="no-referrer" data-ready={ready || undefined} alt=""
      onLoad={() => setLoadedImage(image)} onError={() => setFailedImage(image)}/>}
  </span>;
}

function hasPoolFlow(flow?: Flow | null): flow is Flow {
  return Boolean(flow && !(flow.netWei === "0" && flow.buyWei === "0" && flow.sellWei === "0" &&
    ["incomplete_window", "stale_window", "ambiguous_flow"].includes(flow.unrankedReason ?? "")));
}

const flowReasons: Record<string, string> = {
  incomplete_window: "The target period is incompletely covered.",
  fewer_than_two_buys: "Fewer than two covered buy transactions.",
  no_positive_flow: "Covered buys did not exceed covered sells.",
  ambiguous_flow: "Complex or unsupported swaps prevent a reliable rank.",
  stale_window: "Ranking paused for the last retained window.",
};
const tapeContext = { launch: "Launch", launch_submitter: "Launch submitter", complex_route: "Complex transaction" };

function priceUnits(market?: PoolMarket | null) {
  return (market?.latest?.value ?? market?.opening?.value ?? 1) < 0.00001
    ? { scale: 1e9, unit: " nETH" } : { scale: 1, unit: " ETH" };
}

function AlphaPrice({ market }: { market: PoolMarket }) {
  const observed = market.series.filter(point => point.kind === "swap_mark").toSorted((a, b) => a.at - b.at);
  const { scale, unit } = priceUnits(market);
  const uniqueTimes = new Map(observed.map(point => [point.at, { at: point.at, value: point.value * scale }]));
  const points = [...uniqueTimes.values()].toSorted((a, b) => a.at - b.at);
  const first = observed[0];
  const last = observed.at(-1);
  const range = first && last ? `${stamp.format(first.at)}–${stamp.format(last.at)}` : undefined;
  const span = first && last ? Math.round((last.at - first.at) / 1000) : 0;
  const status = observed.length + (observed.length === 1 ? " observation" : " observations") +
    (span > 0 ? " · " + (span < 60 ? span + "s" : age(first.at, last!.at)) : "") + " · UTC";
  return <section className="alpha-price alpha-retained-price" aria-label="Observed price">
    <h3>Swap marks</h3>
    <ChartPanel status={status} showStyle={false} compact={points.length < 2} sourceDetails={<>
      <div><dt>Basis</dt><dd>Retained finalized pool swaps · {unit.trim()} per token</dd></div>
      {range && <div><dt>Observed period</dt><dd>{range}</dd></div>}
      {last && <div><dt>Latest plotted swap</dt><dd><a href={last.sourceUrl} target="_blank" rel="noreferrer">{stamp.format(last.at)} ↗</a></dd></div>}
    </>}>
    {points.length >= 2 ? <HistoryPlot points={points} daily={false} preview={false}
      formatPrice={precision.format} formatTime={stamp.format} unit={unit}/> : last ?
      <ul className="alpha-mark-list" aria-label="Recent observed swap prices">{observed.slice(-4).map(point => <li key={point.evidenceId}>
        <a href={point.sourceUrl} target="_blank" rel="noreferrer" title={stamp.format(point.at)}>
          <strong>{precision.format(point.value * scale) + unit}</strong>
          <time dateTime={new Date(point.at).toISOString()}>{clock.format(point.at)}</time>
        </a>
      </li>)}</ul> : <p className="alpha-empty-chart">
      {market.reason === "token_decimals_unavailable" ? "Waiting for onchain token precision."
        : market.reason === "pool_price_not_covered" ? "This pool or quote asset has no connected price series."
        : "No swap marks retained for this pool."}</p>}
    </ChartPanel>
  </section>;
}

export function SwapReceipts({ swaps, market, decimals, symbol }: {
  swaps: readonly Swap[]; market?: PoolMarket | null; decimals?: number | null; symbol?: string | null;
}) {
  const marks = new Map(market?.series.filter(point => point.kind === "swap_mark").map(point => [point.evidenceId, point.value]));
  const { scale, unit } = priceUnits(market);
  return <table className="alpha-swap-table" aria-label="Pool-side swap receipts" role="table">
    <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Time and receipt</th><th scope="col" role="columnheader">Side</th>
      <th scope="col" role="columnheader">Pool amount</th><th scope="col" role="columnheader">{symbol || "Token"} amount</th>
      <th scope="col" role="columnheader">Price per token</th></tr></thead>
    <tbody role="rowgroup">{swaps.map(swap => {
      const amount = decimals == null ? null : Math.abs(Number(swap.tokenDeltaRaw) / 10 ** decimals);
      const derived = amount ? Number(swap.quoteWei) / 1e18 / amount : null;
      const mark = marks.get(swap.evidenceId) ?? (derived && Number.isFinite(derived) ? derived : null);
      const markScale = market?.latest ? scale : mark !== null && mark < 0.00001 ? 1e9 : 1;
      const markUnit = market?.latest ? unit : markScale === 1e9 ? " nETH" : " ETH";
      const context = "signalExclusion" in swap && swap.signalExclusion ? tapeContext[swap.signalExclusion] : null;
      return <tr key={swap.evidenceId} role="row">
        <td role="cell"><a href={swap.sourceUrl} target="_blank" rel="noreferrer"
          aria-label={`View ${swap.direction} receipt at ${stamp.format(swap.at)}`}><time dateTime={new Date(swap.at).toISOString()}
            title={stamp.format(swap.at)}>{clock.format(swap.at)}</time> ↗</a></td>
        <td role="cell"><span className={swap.direction === "buy" ? "up" : "down"}>{swap.direction === "buy" ? "Buy" : "Sell"}</span>
          {context && <small className="alpha-swap-context">{context}</small>}</td>
        <td role="cell" data-label="Pool amount">{eth(swap.quoteWei)}</td>
        <td role="cell" data-label={symbol || "Token"} title={amount === null ? undefined : String(amount)}>{amount === null ? "—" :
          (amount > 0 && amount < 0.000001 ? scientific : amount >= 100_000 ? compact : precision).format(amount)}</td>
        <td role="cell" data-label="Unit price">{mark === null ? "—" : precision.format(mark * markScale) + markUnit}</td>
      </tr>;
    })}</tbody>
  </table>;
}

function ProjectLinks({ profile, poolId, contract, projectUrl }: {
  profile: NonNullable<Token["metadata"]>["profile"]; poolId?: string | null; contract: string; projectUrl?: string;
}) {
  return <div className="alpha-link-groups">
    {!!profile?.links.length && <nav className="alpha-project-links" aria-label="Creator-provided project links">
      {profile.links.map(({ platform, url }) => {
        const parsed = new URL(url);
        const label = parsed.hostname.replace(/^www\./, "") + parsed.pathname.replace(/\/$/, "");
        return <a key={platform} href={url} target="_blank" rel="noopener noreferrer" title={url}
          aria-label={`${platform} — ${label}`}>{label} ↗</a>;
      })}
    </nav>}
    <nav className="alpha-project-links" aria-label="Market and explorer links">
      {poolId && <a href={`https://dexscreener.com/robinhood/${poolId}`} target="_blank" rel="noreferrer">DEX Screener ↗</a>}
      {projectUrl && <a href={projectUrl} target="_blank" rel="noreferrer">Pons ↗</a>}
      <a href={`https://robinhoodchain.blockscout.com/address/${contract}`} target="_blank" rel="noreferrer">Explorer ↗</a>
    </nav>
  </div>;
}

function NearHeadTape({ tape, error, market, decimals, symbol, paused, toggle }: {
  tape: Tape | null; error: boolean; market?: PoolMarket | null; decimals?: number | null; symbol?: string | null;
  paused: boolean; toggle: () => void;
}) {
  const coverage = tape?.coverage;
  const totals = tape?.totals;
  const rows = tape?.swaps ?? [];
  const stale = error || tape?.state === "stale" || Boolean(coverage && Date.now() - coverage.throughAt > 40_000);
  const net = totals ? BigInt(totals.netWei) : 0n;
  const pending = !tape && !error || tape?.reason === "waiting_for_head";
  const support = tape?.reason === "pool_not_covered";
  return <div className="alpha-activity"><ActivityPanel title="Recent swaps"
    status={paused ? "Paused" : stale && coverage ? "Updates delayed" : coverage ? "Provisional" : undefined}
    controls={<button className="glass-control" type="button" aria-label={paused ? "Resume recent swaps" : "Pause recent swaps"}
      onClick={toggle}>{paused ? "Resume" : "Pause"}</button>}>
    {coverage ? <>
      <p className="alpha-tape-meta alpha-muted">{clock.format(coverage.fromAt)}–{clock.format(coverage.throughAt)}
        {coverage.reduced ? " · Reduced scan" : ""} · Last checked <time dateTime={new Date(coverage.observedAt).toISOString()}
          title={stamp.format(coverage.observedAt)}>{clock.format(coverage.observedAt)}</time></p>
      {totals && totals.buys + totals.sells > 0 && <div className="alpha-side-split" aria-hidden="true">
        {totals.buys > 0 && <span className="up" style={{ flexGrow: totals.buys }}/>}
        {totals.sells > 0 && <span className="down" style={{ flexGrow: totals.sells }}/>}
      </div>}
      {totals && (totals.buys + totals.sells > 0 ? <p className="alpha-tape-meta">
        <strong className={net > 0n ? "up" : net < 0n ? "down" : undefined}>{eth(totals.netWei, true)} net</strong>
        <span className="alpha-muted"> · {formatSwapCount(totals.buys, "buy")} · {formatSwapCount(totals.sells, "sell")}
          {totals.signalExcluded ? ` · ${totals.signalExcluded} outside signal rules` : ""}
          {totals.excluded ? ` · ${totals.excluded} unsupported` : ""}</span>
      </p> : <p className="alpha-tape-meta alpha-muted">{totals.excluded > 0 ? `No eligible swaps · ${totals.excluded} excluded` : "No swaps in the covered interval."}</p>)}
      {rows.length > 0 && <SwapReceipts swaps={rows.slice(0, 6)} market={market} decimals={decimals} symbol={symbol}/>}
      {rows.length > 6 && <details className="alpha-proof alpha-more-swaps"><summary>Show {rows.length - 6} earlier provisional swaps</summary>
        <SwapReceipts swaps={rows.slice(6)} market={market} decimals={decimals} symbol={symbol}/>
      </details>}
      <details className="alpha-proof alpha-tape-coverage"><summary>Coverage and source</summary>
        <p className="alpha-muted">Latest RPC head · {coverage.source} · blocks {coverage.fromBlock.toLocaleString()}–{coverage.throughBlock.toLocaleString()}.
          {" "}Buy and sell describe movement at the pool. Launch, launch-submitter and complex transactions with supported amounts are shown here and excluded from signals. Recent rows can change before finality.</p>
      </details>
    </> : <p className="alpha-tape-meta alpha-muted" role="status">{pending ? "Checking recent blocks…" :
      support ? "Recent coverage is unavailable for this pool." : tape?.reason === "chain_reorganization" ? "Chain reorganized. Waiting for a new sample." :
      "Recent coverage is temporarily unavailable."}</p>}
  </ActivityPanel></div>;
}

export function PaperQuoteOutcomes({ outcome, expanded = false }: {
  outcome: NonNullable<Token["paperOutcome"]>; expanded?: boolean;
}) {
  const [entry, ...exits] = outcome.observations;
  const entryDelay = entry.blockAt ? Math.round((entry.blockAt - outcome.publishedAt) / 1000) : null;
  const stateLabel = { pending: "Awaiting sample", unavailable: "Quote unavailable", missed: "Capture window elapsed",
    orphaned: "Block reorganized", finalized: "Finalized quote", provisional: "Provisional quote" };
  const reasonLabel: Record<string, string> = {
    insufficient_pool_liquidity: "Insufficient liquidity at size",
    entry_exit_insufficient_liquidity: "Skipped · insufficient exit liquidity",
    entry_exit_quote_unavailable: "Skipped · same-block exit quote unavailable",
  };
  const label = (quote: typeof entry) => reasonLabel[quote.reason ?? ""] ?? stateLabel[quote.state];
  const percentage = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2, signDisplay: "exceptZero" });
  return <section className="alpha-sheet-section" aria-label="Paper quote follow-through">
    <details className="alpha-proof" open={expanded || undefined}>
      <summary>Paper quote follow-through</summary>
      {outcome.correctedAt ? <p className="alpha-muted">The original signal was corrected.</p> : <>
        <p className="alpha-muted">{eth(outcome.inWei)} input · Uniswap v4 simulation · Before transaction gas</p>
        <dl>
          <div><dt>{entryDelay !== null ? "Entry +" + entryDelay + "s" : "Entry target +60s"}</dt><dd>{entry.sourceUrl ?
            <a href={entry.sourceUrl} title={entry.blockAt ? stamp.format(entry.blockAt) : undefined} target="_blank" rel="noreferrer">{label(entry)} ↗</a> : label(entry)}
            {entry.finality === "provisional" ? " · Provisional" : ""}</dd></div>
          {entry.reverseQuote && (entry.state === "finalized" || entry.state === "provisional") && <div>
            <dt>Same-block exit quote</dt><dd>{eth(entry.reverseQuote.amountOut)} · {percentage.format(
              Number(entry.reverseQuote.amountOut) / Number(outcome.inWei) - 1)}</dd>
          </div>}
          {exits.filter(exit => exit.reason !== "entry_quote_unavailable").map(exit => {
            const valid = (entry.state === "finalized" || entry.state === "provisional") &&
              (exit.state === "finalized" || exit.state === "provisional") ? exit.amountOut : undefined;
            const text = valid ? eth(valid) + " · " + percentage.format(Number(valid) / Number(outcome.inWei) - 1) : label(exit);
            const horizon = exit.minutes >= 60 ? (exit.minutes / 60) + "h" : exit.minutes + "m";
            return <div key={exit.minutes}><dt>{horizon} exit</dt><dd>
              {exit.sourceUrl ? <a href={exit.sourceUrl} title={exit.blockAt ? stamp.format(exit.blockAt) : undefined} target="_blank" rel="noreferrer">{text} ↗</a> : text}
              {exit.finality === "provisional" || (valid && (entry.state === "provisional" || exit.state === "provisional")) ? " · Provisional" : ""}
            </dd></div>;
          })}
        </dl>
      </>}
    </details>
  </section>;
}

export function AlphaResearchDetail({ token, candidate, pending, error, back, signal, evidence, dark, tape, tapeError, tapePaused, toggleTape }: {
  token: Token | null; candidate?: Candidate; pending: boolean; error: boolean; back: ReactNode; signal?: ReactNode; evidence?: ReactNode;
  dark: boolean; tape: Tape | null; tapeError: boolean; tapePaused: boolean; toggleTape: () => void;
}) {
  const launch = token?.launch;
  const identity = token?.metadata ?? candidate?.identity;
  const profile = token?.metadata?.profile;
  const contract = launch?.contract ?? candidate?.contract;
  const title = identity?.name ?? identity?.symbol ?? (contract ? short(contract) : "Token research");
  const network = token?.chain ?? (candidate ? "Robinhood Chain" : null);
  const market = token?.market;
  const latest = market?.latest;
  const fdv = market?.estimatedFdv;
  const coverage = token?.coverage;
  const flow = token?.flow;
  const displayedFlow = candidate ?? (hasPoolFlow(flow) ? flow : null);
  const gross = displayedFlow ? (BigInt(displayedFlow.buyWei) + BigInt(displayedFlow.sellWei)).toString() : null;
  const net = displayedFlow ? BigInt(displayedFlow.netWei) : 0n;
  const { scale, unit } = priceUnits(market);
  const swaps = token?.swaps.length ? token.swaps : candidate?.swaps ?? [];
  const poolId = launch?.pool?.id ?? candidate?.poolId;
  const retainedPrice = market ? <AlphaPrice market={market}/> : null;
  return <article className="alpha-sheet alpha-token-sheet" aria-labelledby="alpha-token-title">
    <header className="alpha-sheet-header">
      {back}
      {contract && <TokenGlyph identity={identity} contract={contract} imageUrl={profile?.imageUrl ?? candidate?.identity.imageUrl}/>}
      <div className="alpha-sheet-identity">
        <h2 id="alpha-token-title" tabIndex={-1}>{title}</h2>
        {contract && <p>{[identity?.symbol !== title ? identity?.symbol : null, network, short(contract)].filter(Boolean).join(" · ")}</p>}
      </div>
      {contract && <div className="alpha-pool-actions"><AlphaCopyAddress address={contract}/></div>}
    </header>
    {(signal || flow?.throughAt || contract) ? <div className="alpha-token-context">
      {signal ?? (flow?.throughAt && <p className="alpha-signal-summary">{flow.status === "stale" ? "Last retained flow" :
        flow.complete ? "Finalized flow" : "Partial flow sample"} through <time dateTime={new Date(flow.throughAt).toISOString()}
          title={stamp.format(flow.throughAt)}>{clock.format(flow.throughAt)}</time></p>)}
      {contract && <ProjectLinks profile={profile} poolId={poolId} contract={contract}
        projectUrl={token?.context?.projectUrl ?? (candidate ? `https://ponsfamily.com/launchpad/${contract}` : undefined)}/>}
    </div> : null}
    {error && <p className="alpha-empty" role="status">Couldn’t refresh token research.{token ? " Showing retained evidence." : ""}</p>}
    {!error && pending && !candidate && <RowSkeleton label="Loading token evidence" rows={3}/>}
    {!error && token && !launch && <p className="alpha-empty" role="status">
      {token.reason === "token_not_in_retained_catalog" ? "This token is outside the retained launch catalog." : "Token research is unavailable."}</p>}
    {(candidate || launch) && <dl className="alpha-statline">
      <div><dt>{market?.priceState === "stale" ? "Last retained mark" : "Latest finalized mark"}</dt><dd>{latest ?
        <a href={latest.sourceUrl} title={stamp.format(latest.at)} target="_blank" rel="noreferrer">{precision.format(latest.value * scale) + unit}</a> : "—"}</dd></div>
      <div><dt>{candidate ? "Signal net flow" : "Net pool flow"}</dt><dd className={net > 0n ? "up" : net < 0n ? "down" : undefined}>
        {displayedFlow ? eth(displayedFlow.netWei, true) : "—"}</dd></div>
      <div><dt>{candidate ? "Signal gross flow" : "Gross pool flow"}</dt><dd>{gross ? eth(gross) : "—"}</dd></div>
      <div><dt>Estimated FDV</dt><dd>{fdv ? compact.format(fdv.value) + " ETH" : "—"}</dd></div>
    </dl>}
    {poolId && contract ? <section className="alpha-price alpha-signal-history" aria-label="Pool price chart">
      <AlphaPriceHistory network="robinhood" pool={poolId} symbol={identity?.symbol ?? title} dark={dark}
        verifyToken={contract} retained={retainedPrice}/>
    </section> : retainedPrice}
    {token?.paperOutcome && <PaperQuoteOutcomes outcome={token.paperOutcome}/>}
    {poolId && <NearHeadTape tape={tape} error={tapeError} market={market} decimals={token?.metadata?.decimals}
      symbol={identity?.symbol} paused={tapePaused} toggle={toggleTape}/>}
    {(candidate || launch) && <section className="alpha-sheet-section alpha-swap-section" aria-label="Finalized swaps">
      <header className="alpha-section-head"><h3>Finalized swaps</h3><span>Pool-side amounts{token?.swaps.length ? "" : candidate?.swaps.length ? " · Signal sample" : ""}</span></header>
      {swaps.length ? <>
        <SwapReceipts swaps={swaps.slice(0, 6)} market={market} decimals={token?.metadata?.decimals} symbol={identity?.symbol}/>
        {swaps.length > 6 && <details className="alpha-proof alpha-more-swaps"><summary>Show {swaps.length - 6} earlier retained swaps</summary>
          <SwapReceipts swaps={swaps.slice(6)} market={market} decimals={token?.metadata?.decimals} symbol={identity?.symbol}/>
        </details>}
      </> : <p className="alpha-muted">No decoded swaps retained for this pool.</p>}
    </section>}
    {evidence && <section className="alpha-sheet-section alpha-evidence-disclosure">{evidence}</section>}
    {token && launch && <>
      <section className="alpha-sheet-section alpha-context" aria-label="Token context">
        <details className="alpha-proof">
          <summary>Contract and market sources</summary>
          <dl>
            <div><dt>Launch</dt><dd><a href={launch.sourceUrl} target="_blank" rel="noreferrer">{stamp.format(launch.launchedAt)} ↗</a>
              {` · ${launch.protocol === "pons-v3" ? "Pons v3" : "Pons v2"}`}</dd></div>
            <div><dt>Token contract</dt><dd><a href={`https://robinhoodchain.blockscout.com/address/${launch.contract}`}
              target="_blank" rel="noreferrer"><code>{launch.contract}</code></a></dd></div>
            <div><dt>Launch submitter</dt><dd><code>{launch.deployer}</code></dd></div>
            <div><dt>Finalized block · event cursor</dt><dd>{launch.block.toLocaleString()} · {token.evidenceCursor}</dd></div>
            {launch.pool && <div><dt>Uniswap v4 pool ID</dt><dd><code>{launch.pool.id}</code></dd></div>}
            {token.metadata && <div><dt>ERC-20 identity and supply</dt><dd><a href={token.metadata.sourceUrl}
              target="_blank" rel="noreferrer">{token.metadata.source}</a> · safe block {token.metadata.block.toLocaleString()}
              {token.metadata.isStale ? " · last retained" : ""}</dd></div>}
            {coverage?.throughAt && <div><dt>Launch coverage through</dt><dd>{stamp.format(coverage.throughAt)}</dd></div>}
            {market?.opening && <div><dt>Opening pool reference</dt><dd><a href={market.opening.sourceUrl} target="_blank" rel="noreferrer">
              {precision.format(market.opening.value * scale) + unit} ↗</a> · {stamp.format(market.opening.at)}</dd></div>}
            <div><dt>Estimated FDV</dt><dd>{fdv ? `Reported total supply as of ${stamp.format(fdv.supplyAt)} × pool mark at ${stamp.format(fdv.priceAt)}` :
              "A recent swap mark and onchain total supply are required."}</dd></div>
            <div><dt>Circulating market cap</dt><dd>Circulating supply unverified.</dd></div>
            <div><dt>Executable depth</dt><dd>Unavailable for this research profile.</dd></div>
            {flow && <div><dt>Latest activity snapshot</dt><dd>{flow.fromAt != null && flow.throughAt != null &&
              `${stamp.format(flow.fromAt)}–${stamp.format(flow.throughAt)} · `}{flow.status === "stale" ? "Last retained" : flow.complete ? "Complete" : "Partial"}
              {` · ${formatSwapCount(flow.buys, "buy")} · ${formatSwapCount(flow.sells, "sell")} · ${flow.excluded} excluded · ${eth(flow.buyWei)} in · ${eth(flow.sellWei)} out`}
              {` · ${flow.rank != null ? `Rank #${flow.rank} by net ETH` : flowReasons[flow.unrankedReason ?? ""] ?? "Unranked"}`}</dd></div>}
          </dl>
          {token.context && <p>{token.context.description} <a href={token.context.sourceUrl} target="_blank" rel="noreferrer">Protocol docs ↗</a></p>}
        </details>
      </section>
    </>}
  </article>;
}
