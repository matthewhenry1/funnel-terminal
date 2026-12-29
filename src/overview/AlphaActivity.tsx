import type { CSSProperties } from "react";
import type { ReactNode } from "react";
import type { z } from "zod";
import type { alphaToken } from "../mcp/contracts.js";
import { HistoryPlot } from "./HistoryPlot.js";

type Token = z.infer<typeof alphaToken>;
type Flow = Pick<NonNullable<Token["flow"]>, "buyWei" | "sellWei" | "netWei" | "unrankedReason">;
type Identity = Pick<NonNullable<Token["metadata"]>, "name" | "symbol"> | null | undefined;
type Selected = { contract?: string; network: string; identity?: Identity; flow?: Flow };
export const stamp = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });
const precision = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 4 });
const asPercent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2, signDisplay: "exceptZero" });
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 });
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
  return sign + (magnitude && magnitude < 0.00001 ? "<0.00001" : precision.format(magnitude)) + " ETH";
}

export function TokenGlyph({ identity, contract }: { identity?: Identity; contract: string }) {
  const seed = Number.parseInt(contract.slice(-2), 16);
  const text = (identity?.symbol ?? identity?.name ?? contract.slice(-2)).trim();
  return <span className="alpha-token-glyph" data-tint={seed % 4} aria-hidden="true">{Array.from(text).slice(0, 2).join("").toUpperCase()}</span>;
}

export function hasPoolFlow(flow?: Flow | null): flow is Flow {
  return Boolean(flow && !(flow.netWei === "0" && flow.buyWei === "0" && flow.sellWei === "0" &&
    ["incomplete_window", "stale_window", "ambiguous_flow"].includes(flow.unrankedReason ?? "")));
}

export function FlowValue({ flow }: { flow?: Flow | null }) {
  if (!hasPoolFlow(flow)) return <span className="muted">—</span>;
  const sign = BigInt(flow.netWei);
  return <span className={sign > 0n ? "up" : sign < 0n ? "down" : "muted"}>{eth(flow.netWei, true)}</span>;
}

const flowReasons: Record<string, string> = {
  incomplete_window: "The target period is incompletely covered.",
  fewer_than_two_buys: "Fewer than two covered buy transactions.",
  no_positive_flow: "Covered buys did not exceed covered sells.",
  ambiguous_flow: "Complex or unsupported swaps prevent a reliable rank.",
  stale_window: "Ranking paused for the last retained window.",
};

function FlowSummary({ flow }: { flow: Token["flow"] }) {
  if (!flow) return <p className="alpha-muted">There is no observation for this pool in the latest activity snapshot.</p>;
  const buy = Number(flow.buyWei);
  const sell = Number(flow.sellWei);
  const share = buy + sell ? 100 * buy / (buy + sell) : null;
  const sample = flow.fromAt && flow.throughAt ? Math.round((flow.throughAt - flow.fromAt) / 60_000) : null;
  return <div className="alpha-flow-summary">
    <div className="alpha-flow-values"><span><strong>{eth(flow.buyWei)}</strong> · {formatSwapCount(flow.buys, "buy")}</span>
      <span><strong>{eth(flow.sellWei)}</strong> · {formatSwapCount(flow.sells, "sell")}</span></div>
    {share !== null && <meter className="alpha-flow-balance" aria-label="Buy share of observed ETH pool volume" min={0} max={100}
      value={share} low={0} high={0} optimum={100} style={{ "--buy-share": share + "%" } as CSSProperties}/>}
    <p className="alpha-muted">{sample != null ? `${sample}m ` : ""}{flow.status === "stale" ? "last retained window" :
      flow.complete ? "eligible pool window" : "partial sample"} · {flow.excluded} excluded · {
      flow.rank != null ? `Rank #${flow.rank} by net ETH` : flowReasons[flow.unrankedReason ?? ""] ?? "Unranked"}</p>
  </div>;
}

function AlphaPrice({ market }: { market: NonNullable<Token["market"]> }) {
  const observed = market.series.filter(point => point.kind === "swap_mark");
  const scale = (market.latest?.value ?? market.opening?.value ?? 1) < 0.00001 ? 1e9 : 1;
  const unit = scale === 1e9 ? " nETH" : " ETH";
  const uniqueTimes = new Map(observed.map(point => [point.at, { at: point.at, value: point.value * scale }]));
  const points = [...uniqueTimes.values()];
  const change = observed.length > 1 ? observed.at(-1)!.value / observed[0].value - 1 : null;
  return <section className="alpha-price" aria-label="Observed price">
    <div className="alpha-section-head">
      <div><h3>Pool price</h3><span>Retained swap marks · Uniswap v4</span></div>
      <div className="alpha-price-quote">
        <strong>{market.latest ? precision.format(market.latest.value * scale) + unit : "—"}</strong>
        {market.priceState === "stale" ? <small>Last known mark</small> : change != null && <small className={change > 0 ? "up" : change < 0 ? "down" : undefined}>
          {asPercent.format(change)} across retained marks
        </small>}
      </div>
    </div>
    {points.length > 1 ? <div className="chart"><HistoryPlot points={points} daily={false} preview={false}
      formatPrice={value => precision.format(value)} formatTime={value => stamp.format(value)} unit={unit}/></div> : <p className="alpha-empty-chart">
      {points.length ? `One plotted time · ${stamp.format(points[0].at)}`
        : market.reason === "token_decimals_unavailable" ? "Waiting for onchain token precision."
        : market.reason === "pool_price_not_covered" ? "This pool or quote asset has no connected price series."
        : "No swap marks retained for this pool."}</p>}
    {market.opening && <p className="alpha-opening"><a href={market.opening.sourceUrl} target="_blank" rel="noreferrer">Opening pool reference</a>
      <span>{precision.format(market.opening.value * scale) + unit}</span></p>}
  </section>;
}

export function AlphaResearchDetail({ token, selected, pending, error, signal, evidence }: {
  token: Token | null; selected?: Selected; pending: boolean; error: boolean; signal?: ReactNode; evidence?: ReactNode;
}) {
  const launch = token?.launch;
  const identity = token?.metadata ?? selected?.identity;
  const contract = launch?.contract ?? selected?.contract;
  const title = identity?.name ?? identity?.symbol ?? (contract ? short(contract) : "Token research");
  const network = token?.chain ?? selected?.network;
  const fdv = token?.market?.estimatedFdv;
  const coverage = token?.coverage;
  const flow = token?.flow;
  const countedSwaps = flow && hasPoolFlow(flow) ? flow.buys + flow.sells : null;
  return <article className="alpha-sheet" aria-labelledby="alpha-token-title">
    <header className="alpha-sheet-header">
      {contract && <TokenGlyph identity={identity} contract={contract}/>}
      <div className="alpha-sheet-identity">
        <h2 id="alpha-token-title" tabIndex={-1}>{title}</h2>
        {contract && <p>{[identity?.symbol !== title ? identity?.symbol : null, network, short(contract)].filter(Boolean).join(" · ")}</p>}
      </div>
      {launch && <a className="alpha-explorer-link" href={launch.sourceUrl} target="_blank" rel="noreferrer">Launch receipt ↗</a>}
    </header>
    {signal}
    {error && <p className="alpha-empty" role="status">Couldn’t refresh token research.{token ? " Showing retained evidence." : ""}</p>}
    {!error && pending && <p className="alpha-empty" role="status">Loading token evidence…</p>}
    {!error && token && !launch && <p className="alpha-empty" role="status">
      {token.reason === "token_not_in_retained_catalog" ? "This token is outside the retained launch catalog." : "Token research is unavailable."}</p>}
    {token && launch && <>
      {token.market && <AlphaPrice market={token.market}/>}
      <dl className="alpha-statline" data-signal={evidence ? "true" : undefined}>
        {!evidence && <div><dt>Latest net flow</dt><dd><FlowValue flow={token.flow}/></dd></div>}
        <div><dt>Estimated FDV</dt><dd>{fdv ? compact.format(fdv.value) + " ETH" : "—"}</dd></div>
        {!evidence && <div><dt>Latest counted swaps</dt><dd>{countedSwaps ?? "—"}</dd></div>}
        <div><dt>Launch age</dt><dd><time dateTime={new Date(launch.launchedAt).toISOString()} title={stamp.format(launch.launchedAt)}>{age(launch.launchedAt, Date.now())} ago</time></dd></div>
      </dl>
    </>}
    {evidence}
    {token && launch && <>
      <section className="alpha-sheet-section" aria-label="Pool flow and receipts">
        <div className="alpha-section-head"><h3>Latest retained pool flow</h3><span>ETH-side swap deltas</span></div>
        <FlowSummary flow={token.flow}/>
        {token.swaps.length > 0 && <>
          <h4>Recent retained receipts</h4>
          <ul className="alpha-receipt-list">{token.swaps.map(swap => <li key={swap.evidenceId}>
            <span className={swap.direction === "buy" ? "up" : "down"}>{swap.direction === "buy" ? "Buy" : "Sell"}</span>
            <span>{eth(swap.quoteWei)}</span><a href={swap.sourceUrl} target="_blank" rel="noreferrer"
              aria-label={`View ${swap.direction} transaction at ${stamp.format(swap.at)}`}>{clock.format(swap.at)} ↗</a>
          </li>)}</ul>
        </>}
      </section>
      <section className="alpha-sheet-section alpha-context" aria-label="Token context">
        <div className="alpha-section-head"><h3>Launch context</h3><span>{launch.protocol === "pons-v3" ? "Pons v3" : "Pons v2"}</span></div>
        {token.context && <p>{token.context.description} <a href={token.context.sourceUrl} target="_blank" rel="noreferrer">Protocol docs ↗</a></p>}
        {token.context && <p><a href={token.context.projectUrl} target="_blank" rel="noreferrer">Project page on Pons ↗</a></p>}
        <details className="alpha-proof">
          <summary>Contract, sources and coverage</summary>
          <dl>
            <div><dt>Token contract</dt><dd><a href={`https://robinhoodchain.blockscout.com/address/${launch.contract}`}
              target="_blank" rel="noreferrer"><code>{launch.contract}</code></a></dd></div>
            <div><dt>Launch submitter</dt><dd><code>{launch.deployer}</code></dd></div>
            <div><dt>Finalized block · event cursor</dt><dd>{launch.block.toLocaleString()} · {token.evidenceCursor}</dd></div>
            {launch.pool && <div><dt>Uniswap v4 pool ID</dt><dd><code>{launch.pool.id}</code></dd></div>}
            {token.metadata && <div><dt>ERC-20 identity and supply</dt><dd><a href={token.metadata.sourceUrl}
              target="_blank" rel="noreferrer">{token.metadata.source}</a> · safe block {token.metadata.block.toLocaleString()}
              {token.metadata.isStale ? " · last retained" : ""}</dd></div>}
            {coverage?.throughAt && <div><dt>Launch coverage through</dt><dd>{stamp.format(coverage.throughAt)}</dd></div>}
            <div><dt>Estimated FDV</dt><dd>{fdv ? `Reported total supply as of ${stamp.format(fdv.supplyAt)} × pool mark at ${stamp.format(fdv.priceAt)}` :
              "A recent swap mark and onchain total supply are required."}</dd></div>
            <div><dt>Circulating market cap</dt><dd>Circulating supply unverified.</dd></div>
            <div><dt>Executable depth and wallet activity</dt><dd>Unavailable for this research profile.</dd></div>
          </dl>
        </details>
      </section>
    </>}
  </article>;
}
