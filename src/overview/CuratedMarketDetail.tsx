import type { z } from "zod";
import type { curatedMarketSchema } from "../mcp/contracts.js";
import { short, stamp, TokenGlyph } from "./AlphaActivity.js";
import { HistoryPlot } from "./HistoryPlot.js";

export type CuratedMarket = z.infer<typeof curatedMarketSchema>;
const amountFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 5 });

export function marketPrice(price: number, unit: string) {
  return price < 0.000001 ? `${amountFormat.format(price * 1e9)} n${unit}` : `${amountFormat.format(price)} ${unit}`;
}

function amount(raw: string | null, decimals: number | null, unit: string) {
  return raw !== null && decimals !== null ? `${amountFormat.format(Number(raw) / 10 ** decimals)} ${unit}` : "—";
}

export function CuratedMarketDetail({ market }: { market: CuratedMarket }) {
  const { identity, anchor, price, history, quoteUnit, quoteDecimals } = market;
  const title = identity?.name ?? identity?.symbol ?? short(market.token);
  const symbol = identity?.symbol ?? "token";
  const observations = history?.swaps ?? [];
  const scale = (observations.at(-1)?.price ?? 1) < 0.000001 ? 1e9 : 1;
  const axisUnit = scale === 1e9 ? ` n${quoteUnit}` : ` ${quoteUnit}`;
  const points = [...new Map(observations.map(swap => [swap.at, { at: swap.at, value: swap.price * scale }])).values()];
  const balanceLabel = market.balanceBasis === "pool_vaults" ? "vault" : market.balanceBasis === "pool_balances" ? "balance" : "reserve";
  return <article className="alpha-sheet" aria-labelledby="alpha-token-title">
    <header className="alpha-sheet-header">
      <TokenGlyph identity={identity} contract={market.token}/>
      <div className="alpha-sheet-identity">
        <h2 id="alpha-token-title" tabIndex={-1}>{title}</h2>
        <p>{identity?.symbol ? `${symbol} / ${quoteUnit} · ` : ""}{market.network} · {market.venue}</p>
      </div>
      <a className="alpha-explorer-link" href={market.poolUrl} target="_blank" rel="noreferrer">Pool ↗</a>
    </header>
    {!anchor ? <p className="alpha-empty" role="status">{market.reason === "pending_collection"
      ? "Waiting for finalized pool data." : "The finalized pool snapshot is unavailable."}</p> : <>
      <dl className="alpha-statline">
        <div><dt>{price?.basis === "last_sampled_swap" ? "Last sampled swap" : "Pool price"}</dt>
          <dd>{price ? marketPrice(price.value, quoteUnit) : "—"}</dd></div>
        <div><dt>{symbol} {balanceLabel}</dt><dd>{amount(market.baseRaw, identity?.decimals ?? null, symbol)}</dd></div>
        <div><dt>{quoteUnit} {balanceLabel}</dt><dd>{amount(market.quoteRaw, quoteDecimals, quoteUnit)}</dd></div>
        <div><dt>Estimated FDV</dt><dd>{market.estimatedFdv ? `${amountFormat.format(market.estimatedFdv.value)} ${quoteUnit}` : "—"}</dd></div>
      </dl>
      <section className="alpha-price" aria-label="Sampled swap history">
        <div className="alpha-section-head"><h3>Swap price sample</h3><span>{market.state === "stale" ? "Last retained snapshot" : "Finalized trades"}</span></div>
        {points.length > 1 ? <HistoryPlot points={points} daily={false} preview={false}
          formatPrice={value => amountFormat.format(value)} formatTime={value => stamp.format(value)} unit={axisUnit}/> :
          <p className="alpha-empty-chart">{points.length ? "One observed trade time." : history?.reason === "history_unavailable"
            ? "Swap history was unavailable from the RPC." : "No qualifying swaps were retained in this sample."}</p>}
        <p className="alpha-muted">{observations.length} observed {observations.length === 1 ? "swap" : "swaps"}
          {history?.fromAt && history.throughAt ? ` · ${stamp.format(history.fromAt)}–${stamp.format(history.throughAt)}` : ""}
          {history?.reason ? " · Partial coverage" : ""}</p>
      </section>
      {!!observations.length && <section className="alpha-sheet-section" aria-label="Sampled swaps">
        <div className="alpha-section-head"><h3>Swap receipts</h3><span>Pool-side {quoteUnit}</span></div>
        <ul className="alpha-receipt-list">{observations.toReversed().map(swap => <li key={swap.id}>
          <span className={swap.direction === "buy" ? "up" : "down"}>{swap.direction === "buy" ? "Buy" : "Sell"}</span>
          <span>{amount(swap.quoteRaw, quoteDecimals, quoteUnit)}</span>
          <a href={swap.sourceUrl} target="_blank" rel="noreferrer">{stamp.format(swap.at)} ↗</a>
        </li>)}</ul>
      </section>}
      <section className="alpha-sheet-section">
        <div className="alpha-section-head"><h3>Chain evidence</h3><span>{market.source}</span></div>
        <details className="alpha-proof" open>
          <summary>Identity and observation</summary>
          <dl>
            <div><dt>{anchor.kind === "slot" ? "Token mint" : "Token contract"}</dt><dd><code>{market.token}</code></dd></div>
            <div><dt>Finalized {anchor.kind}</dt><dd>{anchor.position.toLocaleString()} · {stamp.format(anchor.at)}</dd></div>
            {identity && <>
              <div><dt>{identity.basis === "metaplex" ? "Metaplex metadata" : "Onchain identity"}</dt>
                <dd><a href={identity.sourceUrl} target="_blank" rel="noreferrer"><code>{identity.account}</code></a></dd></div>
              <div><dt>Total supply</dt><dd>{amount(identity.totalSupplyRaw, identity.decimals, symbol)}</dd></div>
            </>}
            {identity?.metadataUri && <div><dt>Onchain metadata pointer</dt><dd><code>{identity.metadataUri}</code><br/>Stored pointer only</dd></div>}
            {price && <div><dt>Price observed</dt><dd>{stamp.format(price.at)} · {price.basis === "last_sampled_swap" ? "Sampled swap" :
              price.basis === "effective_pool_reserves" ? "Effective pool reserves" : "Pool state"}</dd></div>}
            <div><dt>Market cap</dt><dd>Circulating supply unverified.</dd></div>
          </dl>
        </details>
      </section>
    </>}
  </article>;
}
