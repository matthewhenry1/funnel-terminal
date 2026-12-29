import { useState } from "react";
import type { z } from "zod";
import type { curatedMarketSchema, poolTapeSchema } from "../mcp/contracts.js";
import { stamp } from "./AlphaActivity.js";
import { TokenArtwork } from "./TokenArtwork.js";

export type CuratedMarket = z.infer<typeof curatedMarketSchema>;
export type PoolTape = z.infer<typeof poolTapeSchema>;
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

export function CuratedMarketDetail({ market, tape, reference, dark, paused, delayed, onToggle }: {
  market: CuratedMarket; tape: PoolTape | null; reference?: UsdReference; dark: boolean; paused: boolean; delayed: boolean; onToggle: () => void;
}) {
  const [copied, setCopied] = useState("");
  const [side, setSide] = useState<"all" | "buy" | "sell">("all");
  const { identity, anchor, price, quoteUnit, quoteDecimals, symbol } = market;
  const solana = quoteUnit === "SOL";
  const swapRoute = market.id === "neet-solana" || market.id === "fartcoin-solana" ? "solana-" + symbol.toLowerCase() + "-sol" : null;
  const observations = tape?.swaps ?? [];
  const chartNetwork = solana ? "solana" : market.chain === "eip155:1" ? "eth" : "robinhood";
  const chartUrl = `https://www.geckoterminal.com/${chartNetwork}/pools/${market.pool}`;
  const chartFrame = chartUrl + "?embed=1&info=0&swaps=1&chart_type=price&resolution=15m&light_chart=" + (dark ? "0" : "1");
  const usd = reference && price && market.state === "observed" &&
    Math.abs(price.at - reference.observedAt) <= maximumReferenceAge ? reference : undefined;
  const balanceLabel = market.balanceBasis === "pool_vaults" ? "vault" : market.balanceBasis === "pool_balances" ? "balance" : "reserve";
  const activityDelayed = delayed || tape?.state === "stale";
  const activity = paused ? "Paused" : activityDelayed ? "Updates delayed" : tape?.state === "observed" && tape.throughAt !== null ?
    "Verified through " + time.format(tape.throughAt) + " UTC" : tape?.state === "catching_up" ? "Verifying new trades…" : "Connecting…";
  const filtered = (side === "all" ? observations : observations.filter(swap => swap.direction === side)).slice(0, 25);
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
          <span aria-hidden="true">⧉</span> {copied === "Address copied" ? "Copied" : "Copy CA"}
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
            <span>{price?.basis === "last_sampled_swap" ? "Last verified swap" : "Pool price"}</span>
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
        <div className="alpha-history-head">
          <h3>Price history</h3>
          <a href={chartUrl} target="_blank" rel="noreferrer">GeckoTerminal ↗</a>
        </div>
        <iframe className="alpha-history-frame" title={symbol + " live chart and transactions from GeckoTerminal"}
          src={chartFrame} referrerPolicy="no-referrer" allowFullScreen/>
      </section>
      <section className="alpha-sheet-section alpha-pool-trades" aria-label="Finalized transactions">
        <div className="alpha-section-head">
          <h3>Finalized receipts</h3>
          <div className="alpha-pool-actions">
            <span>{activity}</span><button className="alpha-explorer-link" type="button" onClick={onToggle}>{paused ? "Resume" : "Pause"}</button>
          </div>
        </div>
        {observations.length > 0 && <div className="alpha-trade-controls">
          <div className="chart-ranges" role="group" aria-label="Filter transactions">
            {(["all", "buy", "sell"] as const).map(value => <button key={value} type="button" aria-pressed={side === value}
              onClick={() => setSide(value)}>{value === "all" ? "All" : value === "buy" ? "Buys" : "Sells"}</button>)}
          </div>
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
        </table> : <p className="alpha-empty-chart">{activityDelayed ? "Waiting for the next verified read." : tape?.state !== "observed" && !paused ?
          "Waiting for verified trades." : "No matching verified receipts."}</p>}
      </section>
      <section className="alpha-sheet-section alpha-pool-evidence">
        <details className="alpha-proof">
          <summary>Sources and pool details</summary>
          <dl>
            <div><dt>{solana ? "Mint" : "Contract"}</dt><dd><code>{market.token}</code></dd></div>
            <div><dt>Finalized {anchor.kind}</dt><dd>{anchor.position.toLocaleString()} · {stamp.format(anchor.at)}</dd></div>
            <div><dt>Pool data</dt><dd>{market.source}</dd></div>
            {tape?.fromAt != null && tape.throughAt != null && <div><dt>Receipt coverage</dt>
              <dd>{stamp.format(tape.fromAt)} to {stamp.format(tape.throughAt)} · {tape.source}</dd></div>}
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
