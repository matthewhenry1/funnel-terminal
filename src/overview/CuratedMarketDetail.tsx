import { useState } from "react";
import type { z } from "zod";
import type { curatedMarketSchema } from "../mcp/contracts.js";
import { stamp } from "./AlphaActivity.js";
import { HistoryPlot } from "./HistoryPlot.js";
import { ChartPanel } from "./MarketCard.js";
import { TokenArtwork } from "./TokenArtwork.js";

export type CuratedMarket = z.infer<typeof curatedMarketSchema>;
export type UsdReference = { symbol: string; priceUsd: number; source: string; observedAt: number };

const priceFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
const volumeFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 5 });
const usdFormat = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumSignificantDigits: 5 });
const compactUsd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumSignificantDigits: 4 });
const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });
const maximumReferenceAge = 30 * 60_000;

export function marketPrice(price: number, unit: string) {
  return price < 0.000001 ? `${priceFormat.format(price * 1e9)} n${unit}` : `${priceFormat.format(price)} ${unit}`;
}

function units(raw: string, decimals: number) {
  return Number(raw) / 10 ** decimals;
}

function amount(raw: string | null, decimals: number | null, unit: string) {
  return raw !== null && decimals !== null ? `${volumeFormat.format(units(raw, decimals))} ${unit}` : "—";
}

export function CuratedMarketDetail({ market, reference, paused, delayed, onToggle }: {
  market: CuratedMarket; reference?: UsdReference; paused: boolean; delayed: boolean; onToggle: () => void;
}) {
  const [copied, setCopied] = useState("");
  const [side, setSide] = useState<"all" | "buy" | "sell">("all");
  const { identity, anchor, price, history, quoteUnit, quoteDecimals, symbol } = market;
  const solana = quoteUnit === "SOL";
  const swapRoute = market.id === "neet-solana" || market.id === "fartcoin-solana" ? "solana-" + symbol.toLowerCase() + "-sol" : null;
  const addressLabel = solana ? "mint" : "contract";
  const observations = history?.swaps ?? [];
  const newest = observations.at(-1);
  const oldest = observations[0];
  const scale = (newest?.price ?? 1) < 0.000001 ? 1e9 : 1;
  const axisUnit = scale === 1e9 ? ` n${quoteUnit}` : ` ${quoteUnit}`;
  const points = [...new Map(observations.map(swap => [swap.at, { at: swap.at, value: swap.price * scale }])).values()];
  const priceTick = newest ? 10 ** (Math.floor(Math.log10(newest.price * scale)) - 5) : undefined;
  const usd = reference && price && market.state === "observed" &&
    Math.abs(price.at - reference.observedAt) <= maximumReferenceAge ? reference : undefined;
  const balanceLabel = market.balanceBasis === "pool_vaults" ? "vault" : market.balanceBasis === "pool_balances" ? "balance" : "reserve";
  const activityDelayed = delayed || market.state === "stale" ||
    ["history_unavailable", "history_rate_limited", "unresolved_swaps"].includes(history?.reason ?? "");
  const activity = paused ? "Paused" : activityDelayed ? "Updates delayed" : market.receivedAt ? "Updates automatically" : "Waiting for data";
  const filtered = (side === "all" ? observations : observations.filter(swap => swap.direction === side)).slice(-25).toReversed();
  const flow = observations.reduce((totals, swap) => {
    totals[swap.direction].count++;
    totals[swap.direction].volume += quoteDecimals === null ? 0 : units(swap.quoteRaw, quoteDecimals);
    return totals;
  }, { buy: { count: 0, volume: 0 }, sell: { count: 0, volume: 0 } });

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(market.token);
      setCopied("Address copied");
    } catch {
      setCopied("Copy unavailable");
    }
  }

  return <article className="alpha-sheet alpha-pool-sheet" aria-labelledby="alpha-token-title">
    <header className="alpha-sheet-header">
      <TokenArtwork chain={market.chain} address={market.token} symbol={symbol}/>
      <div className="alpha-sheet-identity">
        <h2 id="alpha-token-title" tabIndex={-1}>{symbol} / {quoteUnit}</h2>
        <p>{market.network} · {market.venue}</p>
      </div>
      <div className="alpha-pool-actions">
        <button type="button" className="alpha-explorer-link" title={market.token} onClick={() => void copyAddress()}>
          <span aria-hidden="true">⧉</span> {copied === "Address copied" ? "Copied" : "Copy " + addressLabel}
        </button>
        <a className="alpha-explorer-link" href={market.poolUrl} target="_blank" rel="noreferrer">Pool ↗</a>
        {swapRoute && <a className="alpha-explorer-link" href={"/trade?route=" + swapRoute}>Trade</a>}
        <span className="visually-hidden" role="status">{copied}</span>
      </div>
    </header>
    {!anchor ? <p className="alpha-empty" role="status">{market.reason === "pending_collection"
      ? "Waiting for finalized pool data." : "The finalized pool snapshot is unavailable."}</p> : <>
      <section className="alpha-price alpha-pool-price" aria-label="Pool price chart">
        <header className="alpha-pool-metrics">
          <div>
            <span>{price?.basis === "last_sampled_swap" ? "Last sampled swap" : "Pool price"}</span>
            <strong>{price ? usd ? usdFormat.format(price.value * usd.priceUsd) : marketPrice(price.value, quoteUnit) : "—"}</strong>
            {price && usd && <small>{marketPrice(price.value, quoteUnit)} · estimated in USD</small>}
          </div>
          {market.estimatedFdv && <div>
            <span>Estimated FDV</span>
            <strong>{usd ? compactUsd.format(market.estimatedFdv.value * usd.priceUsd) : volumeFormat.format(market.estimatedFdv.value) + " " + quoteUnit}</strong>
          </div>}
          {market.balanceBasis !== "pool_balances" && market.quoteRaw !== null && <div>
            <span>Quote {balanceLabel}</span><strong>{amount(market.quoteRaw, quoteDecimals, quoteUnit)}</strong>
          </div>}
        </header>
        <ChartPanel compact={points.length < 2} showStyle={false}
          status={oldest && newest ? `Finalized swap sample · ${observations.length} swaps · ${time.format(oldest.at)}–${time.format(newest.at)} UTC` : "Finalized swap sample"}
          sourceDetails={<>
            <div><dt>Source</dt><dd>{market.source}</dd></div>
            <div><dt>Price basis</dt><dd>Pool-side swap prices in {quoteUnit}. Coverage is limited to retained receipts.</dd></div>
            {usd && <div><dt>USD conversion</dt><dd>{usd.source} · {stamp.format(usd.observedAt)}</dd></div>}
          </>}>
          {points.length > 1 ? <HistoryPlot points={points} daily={false} preview={false} priceTick={priceTick}
            formatPrice={value => priceFormat.format(value)} formatTime={value => stamp.format(value)} unit={axisUnit}/> :
            <p className="alpha-empty-chart">{points.length ? "One observed trade time." : "Waiting for sampled swaps."}</p>}
        </ChartPanel>
      </section>
      <section className="alpha-sheet-section alpha-pool-trades" aria-label="Transactions">
        <div className="alpha-section-head">
          <h3>Transactions</h3>
          <div className="alpha-pool-actions">
            <span>{activity}</span><button className="alpha-explorer-link" type="button" onClick={onToggle}>{paused ? "Resume" : "Pause"}</button>
          </div>
        </div>
        {observations.length > 0 && <div className="alpha-trade-controls">
          <div className="chart-ranges" role="group" aria-label="Filter transactions">
            {(["all", "buy", "sell"] as const).map(value => <button key={value} type="button" aria-pressed={side === value}
              onClick={() => setSide(value)}>{value === "all" ? "All" : value === "buy" ? "Buys" : "Sells"}</button>)}
          </div>
          <small>Sample <span className="up">{flow.buy.count} buys · {volumeFormat.format(flow.buy.volume)}</span>
            {" / "}<span className="down">{flow.sell.count} sells · {volumeFormat.format(flow.sell.volume)}</span> {quoteUnit}</small>
        </div>}
        {filtered.length > 0 ? <table className="alpha-swap-table alpha-pool-tape">
          <thead><tr><th scope="col">Time (UTC)</th><th scope="col">Side</th><th scope="col">{symbol}</th>
            <th scope="col">{quoteUnit}</th><th scope="col">Price</th></tr></thead>
          <tbody>{filtered.map(swap => <tr key={swap.id}>
            <td><a href={swap.sourceUrl} target="_blank" rel="noreferrer" title={stamp.format(swap.at)}
              aria-label={`View ${swap.direction} receipt at ${stamp.format(swap.at)}`}><time dateTime={new Date(swap.at).toISOString()}>{time.format(swap.at)}</time> ↗</a></td>
            <td className={swap.direction === "buy" ? "up" : "down"}>{swap.direction === "buy" ? "Buy" : "Sell"}</td>
            <td>{identity && volumeFormat.format(units(swap.baseRaw, identity.decimals))}</td>
            <td data-label={quoteUnit}>{quoteDecimals !== null && volumeFormat.format(units(swap.quoteRaw, quoteDecimals))}</td>
            <td data-label="Price">{marketPrice(swap.price, quoteUnit)}</td>
          </tr>)}</tbody>
        </table> : <p className="alpha-empty-chart">{activityDelayed ? "Waiting for the next verified read." : "No matching swaps in this sample."}</p>}
      </section>
      <section className="alpha-sheet-section alpha-pool-evidence">
        <details className="alpha-proof">
          <summary>Sources and pool details</summary>
          <dl>
            <div><dt>{solana ? "Mint" : "Contract"}</dt><dd><code>{market.token}</code></dd></div>
            <div><dt>Finalized {anchor.kind}</dt><dd>{anchor.position.toLocaleString()} · {stamp.format(anchor.at)}</dd></div>
            <div><dt>Pool data</dt><dd>{market.source}</dd></div>
            {identity && <>
              <div><dt>Onchain name</dt><dd><a href={identity.sourceUrl} target="_blank" rel="noreferrer">{identity.name ?? symbol} ↗</a></dd></div>
              <div><dt>Total supply</dt><dd>{amount(identity.totalSupplyRaw, identity.decimals, symbol)}</dd></div>
            </>}
            <div><dt>Pool balances</dt><dd>{amount(market.baseRaw, identity?.decimals ?? null, symbol)} · {amount(market.quoteRaw, quoteDecimals, quoteUnit)}</dd></div>
            {price && <div><dt>Price observed</dt><dd>{stamp.format(price.at)}</dd></div>}
            {usd && <div><dt>USD reference</dt><dd>{usd.source} · {stamp.format(usd.observedAt)}</dd></div>}
          </dl>
        </details>
      </section>
    </>}
  </article>;
}
