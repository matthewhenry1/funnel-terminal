import type { z } from "zod";
import type { alphaWalletsOutput } from "../mcp/contracts.js";
import type { walletLeadersOutput } from "../onchain/alpha-wallet-leaders.js";
import { age, short, stamp } from "./AlphaActivity.js";
import { AddressActivity } from "./AlphaWallets.js";
import { RowSkeleton } from "./Skeleton.js";
import "./alpha-wallets.css";

export type WalletNetwork = "" | "robinhood" | "solana";
type Feed<T> = { data: T | null; error: boolean };
type Activity = z.infer<typeof alphaWalletsOutput>;
type Leaders = z.infer<typeof walletLeadersOutput>;

const count = new Intl.NumberFormat();
const amount = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, signDisplay: "exceptZero" });

function hold(seconds: number | null) {
  if (seconds === null) return "—";
  return seconds < 60 ? count.format(Math.floor(seconds)) + "s" : age(0, seconds * 1_000);
}

function sourceStatus<T extends { state: string; reason: string | null }>(feed: Feed<T>, through: number | null) {
  if (through !== null) return feed.error || feed.data?.state === "stale" ? "Delayed" : null;
  if (!feed.data && !feed.error) return "Checking…";
  if (!feed.error && ["pending_collection", "no_complete_wallet_window"].includes(feed.data?.reason ?? "")) return "Waiting for coverage";
  return "Unavailable";
}

function SourceTime({ at }: { at: number }) {
  return <time dateTime={new Date(at).toISOString()}>{stamp.format(at)}</time>;
}

export function AlphaTopWallets({ network, onNetwork, robinhood, solana }: {
  network: WalletNetwork; onNetwork: (network: WalletNetwork) => void;
  robinhood: Feed<Activity>; solana: Feed<Leaders>;
}) {
  const showRobinhood = network !== "solana";
  const showSolana = network !== "robinhood";
  const coverage = robinhood.data?.coverage;
  const activity = showRobinhood && coverage ? robinhood.data?.rows ?? [] : [];
  const leaders = showSolana ? solana.data?.rows ?? [] : [];
  const robinhoodStatus = showRobinhood ? sourceStatus(robinhood, coverage?.throughAt ?? null) : null;
  const solanaStatus = showSolana ? sourceStatus(solana, solana.data?.retrievedAt ?? null) : null;
  const total = activity.length + leaders.length;
  const loading = [robinhoodStatus, solanaStatus].includes("Checking…");
  const countLabel = loading && total === 0 ? "Checking wallets…" : count.format(total) + (total === 1 ? " wallet" : " wallets");

  const networkFilter = <select className="surface-picker" aria-label="Wallet network" value={network}
    onChange={event => onNetwork(event.currentTarget.value as WalletNetwork)}>
    <option value="">All networks</option>
    <option value="robinhood">Robinhood Chain</option>
    <option value="solana">Solana</option>
  </select>;

  return <section className="alpha-wallets" aria-labelledby="alpha-top-wallets-title">
    <div className="alpha-discovery-toolbar alpha-top-wallets-toolbar">
      <h2 id="alpha-top-wallets-title">Top Wallets</h2>
      <span className="alpha-toolbar-status" role="status">{countLabel}
        {robinhoodStatus && <> · Pons {robinhoodStatus.toLowerCase()}</>}
        {showRobinhood && coverage && activity.length === 0 && <> · Pons 0 wallets</>}
        {solanaStatus && <> · PumpData {solanaStatus.toLowerCase()}</>}
      </span>
    </div>
    <div className="alpha-top-wallets-scroll" role="region" aria-label="Wallet results" tabIndex={0}>
      <table className="terminal-data-table alpha-wallet-table alpha-top-wallets-table">
        <caption className="visually-hidden">Wallets ranked within each network and source window</caption>
        <thead><tr><th scope="col">Wallet</th>
          <th scope="col" className="alpha-wallet-network" aria-label="Network">
            <span>Network</span>
            <div className="alpha-wallet-column-filter">{networkFilter}</div>
          </th>
          <th scope="col">Net quote flow</th><th scope="col" className="alpha-wallet-desktop-metric">Activity</th>
          <th scope="col" className="alpha-wallet-desktop-metric">Median hold</th>
          <th scope="col"><span className="visually-hidden">Evidence and history</span></th></tr>
          <tr className="alpha-wallet-narrow-header"><td colSpan={4}>{networkFilter}</td></tr>
        </thead>
        <tbody>
          {activity.map((wallet, index) => <AddressActivity key={"robinhood:" + wallet.address} wallet={wallet} rank={index + 1}/>)}
          {leaders.map(wallet => <tr className="alpha-wallet-row" key={"solana:" + wallet.address}>
            <th scope="row"><a className="alpha-wallet-address" href={wallet.sourceUrl} target="_blank" rel="noreferrer"
              aria-label={"View PumpData history for " + wallet.address} title={wallet.address}>{short(wallet.address)} ↗</a>
              <small>#{count.format(wallet.rank)}</small></th>
            <td className="alpha-wallet-network">Solana<small>Pump / PumpSwap · Lifetime</small></td>
            <td className="alpha-wallet-net">
              <span className={wallet.netFlowSol > 0 ? "up" : wallet.netFlowSol < 0 ? "down" : undefined}>
                {amount.format(wallet.netFlowSol)}
              </span> SOL
              <small className="alpha-wallet-mobile-detail">{count.format(wallet.coins)} tokens
                {wallet.recentMedianHoldSeconds !== null && <> · {hold(wallet.recentMedianHoldSeconds)} hold</>}
              </small>
            </td>
            <td className="alpha-wallet-desktop-metric">{count.format(wallet.coins)} tokens</td>
            <td className="alpha-wallet-desktop-metric">{hold(wallet.recentMedianHoldSeconds)}</td>
            <td><a className="alpha-wallet-history" href={wallet.sourceUrl} target="_blank" rel="noreferrer"
              aria-label={"View trade history for " + wallet.address}><span>History </span>↗</a></td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {total === 0 && (loading ? <RowSkeleton label="Checking top wallets"/> :
      <p className="alpha-wallets-empty">No wallets available for this filter.</p>)}
    <footer className="alpha-wallets-foot">
      <details className="alpha-proof">
        <summary>Ranking and coverage</summary>
        {showRobinhood && <p><strong>Robinhood Chain · Pons.</strong> Ranked by gross ETH pool flow in the latest verified window.
          Net quote flow is ETH received from sells minus ETH spent on buys in the covered pools.
          {coverage && <> <SourceTime at={coverage.fromAt}/>–<SourceTime at={coverage.throughAt}/>.
            {" "}{count.format(activity.length)} of {count.format(robinhood.data?.totals.addresses ?? 0)} addresses.</>}
        </p>}
        {showSolana && <p><strong>Solana · Pump and PumpSwap.</strong> Ranked by lifetime covered-trade net SOL flow.
          Median hold uses the recent sample. These wallets are research leads for Solana pools.
          {solana.data?.retrievedAt != null && <> Checked <SourceTime at={solana.data.retrievedAt}/>.</>}
          {solana.data?.total != null && <> {count.format(leaders.length)} of {count.format(solana.data.total)} wallets.</>}
          {solana.data && <> <a href={solana.data.sourceUrl} target="_blank" rel="noreferrer">PumpData ↗</a></>}
        </p>}
      </details>
    </footer>
  </section>;
}
