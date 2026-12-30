import { useId, useState } from "react";
import { DataTable, DataTablePanel } from "./DataTable.js";
import type { z } from "zod";
import { formatEther } from "viem";
import type { alphaWalletsOutput } from "../mcp/contracts.js";
import { formatSwapCount, short, stamp } from "./AlphaActivity.js";
import { RowSkeleton } from "./Skeleton.js";
import "./alpha-wallets.css";

type WalletBoard = z.infer<typeof alphaWalletsOutput>;
type Wallet = WalletBoard["rows"][number];

const count = new Intl.NumberFormat();
const decimal = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 4 });
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumSignificantDigits: 4 });
const small = new Intl.NumberFormat(undefined, { notation: "scientific", maximumSignificantDigits: 3 });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "UTC", timeZoneName: "short" });

function Amount({ wei, signed = false }: { wei: string; signed?: boolean }) {
  const value = BigInt(wei);
  const negative = value < 0n;
  const exact = formatEther(negative ? -value : value);
  const magnitude = Number(exact);
  const sign = negative ? "−" : signed && value > 0n ? "+" : "";
  const formatter = magnitude >= 100_000 ? compact : magnitude > 0 && magnitude < 0.000001 ? small : decimal;
  const direction = signed && sign ? (negative ? "down" : "up") : undefined;
  return <span className={direction} title={`${sign}${exact} ETH`}>
    {sign}{formatter.format(magnitude)}
  </span>;
}

export function AddressActivity({ wallet, rank }: { wallet: Wallet; rank?: number }) {
  const detailId = useId();
  const [expanded, setExpanded] = useState(false);
  const address = short(wallet.address);
  const ranked = rank !== undefined;
  const swaps = <span className="alpha-wallet-counts">
    <span className={wallet.buys ? "up" : "muted"}>{formatSwapCount(wallet.buys, "buy")}</span>
    <span className={wallet.sells ? "down" : "muted"}>{formatSwapCount(wallet.sells, "sell")}</span>
  </span>;
  const flows = [
    { label: "Buys", wei: wallet.poolBuyWei }, { label: "Sells", wei: wallet.poolSellWei },
    { label: "Gross", wei: wallet.poolGrossWei }, { label: "Net", wei: wallet.poolNetWei, signed: true },
  ];
  return <>
    <tr className="alpha-wallet-row" data-expanded={expanded || undefined}>
      <th scope="row"><a className="alpha-wallet-address" href={wallet.sourceUrl} target="_blank" rel="noreferrer"
        aria-label={`View address ${wallet.address} in explorer`} title={wallet.address}>
        {address} <span aria-hidden="true">↗</span>
      </a><small>{ranked && <>#{count.format(rank)} · </>}{count.format(wallet.pools.length)} {wallet.pools.length === 1 ? "pool" : "pools"}</small></th>
      {ranked && <>
        <td className="alpha-wallet-network">Robinhood Chain<small>Pons · Latest window</small></td>
        <td className="alpha-wallet-net"><Amount wei={(-BigInt(wallet.poolNetWei)).toString()} signed/> ETH
          <div className="alpha-wallet-mobile-detail">{swaps}</div></td>
      </>}
      <td className={ranked ? "alpha-wallet-desktop-metric" : undefined}>{swaps}</td>
      {ranked ? <td className="alpha-wallet-desktop-metric">—</td> : <>
        <td className="alpha-wallet-gross"><Amount wei={wallet.poolGrossWei}/></td>
        <td><Amount wei={wallet.poolNetWei} signed/></td>
      </>}
      <td><button className="alpha-wallet-toggle" type="button" aria-expanded={expanded} aria-controls={detailId}
        aria-label={`${expanded ? "Hide" : "Show"} evidence for ${address}`} onClick={() => setExpanded(!expanded)}>
        <span aria-hidden="true">Evidence</span>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
          <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button></td>
    </tr>
    <tr className="alpha-wallet-detail-row" id={detailId} hidden={!expanded}>
      <td colSpan={ranked ? 6 : 5}>
        {expanded && <>
          <dl className="alpha-wallet-flow" aria-label="Pool flow in ETH">{flows.map(({ label, wei, signed }) => <div key={label}>
            <dt>{label}</dt><dd><Amount wei={wei} signed={signed}/> <small>ETH</small></dd>
          </div>)}</dl>
          <h3>Recent receipts</h3>
          <ul className="alpha-wallet-receipts">{wallet.swaps.map(swap => <li key={swap.evidenceId}>
            <time dateTime={new Date(swap.at).toISOString()} title={stamp.format(swap.at)}>{clock.format(swap.at)}</time>
            <span className={swap.direction === "buy" ? "up" : "down"}>{swap.direction === "buy" ? "Buy" : "Sell"}</span>
            <span className="alpha-wallet-receipt-amount"><Amount wei={swap.quoteWei}/> ETH</span>
            <a href={`/alpha/${swap.tokenId}`} title={swap.poolId}
              aria-label={`Inspect token ${swap.tokenId} in pool ${swap.poolId}`}>
              {short(swap.tokenId.slice(swap.tokenId.indexOf(":") + 1))}
            </a>
            <a href={swap.sourceUrl} target="_blank" rel="noreferrer" aria-label={`View transaction ${swap.transaction} receipt in explorer`}>
              Receipt <span aria-hidden="true">↗</span>
            </a>
          </li>)}</ul>
        </>}
      </td>
    </tr>
  </>;
}

export function AlphaWallets({ data, error }: { data: WalletBoard | null; error: boolean }) {
  const coverage = data?.coverage;
  const totals = data?.totals;
  const delayed = coverage && (error || data?.state === "stale");
  const rows = coverage ? data?.rows ?? [] : [];
  let empty = "No address could be attributed in this window.";
  if (error && !coverage || data?.reason === "chain_activity_feed_not_connected") empty = "Wallet activity is temporarily unavailable.";
  else if (!coverage) empty = "Waiting for a complete finalized scan.";
  else if (!totals?.observedSwaps) empty = "No swaps observed in this window.";
  return <DataTablePanel className="alpha-wallets" aria-labelledby="alpha-wallets-title">
    <header className="alpha-wallets-head">
      <div><h2 id="alpha-wallets-title">Wallet activity</h2><p>Finalized Pons swaps · Robinhood Chain</p></div>
      {coverage && <p className="alpha-wallets-through">{delayed ? "Last verified" : "Through"}{" "}
        <time dateTime={new Date(coverage.throughAt).toISOString()} title={stamp.format(coverage.throughAt)}>{clock.format(coverage.throughAt)}</time>
      </p>}
    </header>
    {coverage && totals && <p className="alpha-wallets-counts">
      <strong>{count.format(totals.attributedSwaps)} of {count.format(totals.observedSwaps)} swaps attributed</strong>
      {" · "}{count.format(totals.unattributedSwaps)} unattributed{" · "}{count.format(totals.excludedSwaps)} excluded
    </p>}
    {rows.length ? <DataTable className="alpha-wallet-table">
      <caption className="visually-hidden">Addresses with attributed pool activity. Amounts in ETH.</caption>
      <thead><tr><th scope="col">Address</th><th scope="col">Swaps</th><th scope="col" className="alpha-wallet-gross">Gross ETH</th>
        <th scope="col">Net ETH</th><th scope="col"><span className="visually-hidden">Swap evidence</span></th></tr></thead>
      <tbody>{rows.map(wallet => <AddressActivity key={wallet.address} wallet={wallet}/>)}</tbody>
    </DataTable> : !data && !error ? <RowSkeleton label="Checking wallet activity"/> :
      <p className="alpha-wallets-empty" role="status">{empty}</p>}
    {coverage && <footer className="alpha-wallets-foot">
      {rows.length > 0 && totals && <span>{count.format(rows.length)} of {count.format(totals.addresses)} addresses · By gross pool flow</span>}
      <details className="alpha-proof">
        <summary>Coverage and attribution</summary>
        <p>{stamp.format(coverage.fromAt)}–{stamp.format(coverage.throughAt)} · Blocks {count.format(coverage.fromBlock)}–{count.format(coverage.throughBlock)} · {coverage.rpcSource}.</p>
        <p>Exact token transfers identify the attributed addresses. Gross flow combines buy and sell amounts in ETH. Net flow subtracts sells from buys.</p>
      </details>
    </footer>}
  </DataTablePanel>;
}
