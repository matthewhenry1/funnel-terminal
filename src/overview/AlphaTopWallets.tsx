import type { z } from "zod";
import type { alphaWalletsOutput } from "../mcp/contracts.js";
import type { walletLeadersOutput } from "../onchain/alpha-wallet-leaders.js";
import { age, short, stamp } from "./AlphaActivity.js";
import { AlphaSources } from "./AlphaSources.js";
import { AddressActivity } from "./AlphaWallets.js";
import { ColumnPicker, DataTable, DataTablePanel } from "./DataTable.js";
import { RowSkeleton } from "./Skeleton.js";
import "./alpha-wallets.css";

export type WalletNetwork = "" | "ethereum" | "robinhood" | "solana";
const walletNetworkLabels: Record<WalletNetwork, string> = { "": "Network", ethereum: "Ethereum", robinhood: "Robinhood", solana: "Solana" };
const ethereumResearch = "https://dextrading.com/top-traders?network=eth";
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

export function AlphaTopWallets({ network, onNetwork, robinhood, solana, sourcesId }: {
  network: WalletNetwork; onNetwork: (network: WalletNetwork) => void;
  robinhood: Feed<Activity>; solana: Feed<Leaders>; sourcesId: string;
}) {
  const showRobinhood = network === "" || network === "robinhood";
  const showSolana = network === "" || network === "solana";
  const showEthereum = network === "" || network === "ethereum";
  const coverage = robinhood.data?.coverage;
  const activity = showRobinhood && coverage ? robinhood.data?.rows ?? [] : [];
  const leaders = showSolana ? solana.data?.rows ?? [] : [];
  const robinhoodStatus = showRobinhood ? sourceStatus(robinhood, coverage?.throughAt ?? null) : null;
  const solanaStatus = showSolana ? sourceStatus(solana, solana.data?.retrievedAt ?? null) : null;
  const total = activity.length + leaders.length;
  const loading = [robinhoodStatus, solanaStatus].includes("Checking…");
  const hasReceipts = activity.length > 0;

  const networkFilter = <ColumnPicker aria-label="Wallet network" value={network} trigger={walletNetworkLabels[network]}
    data-active={Boolean(network) || undefined}
    onChange={event => onNetwork(event.currentTarget.value as WalletNetwork)}>
    <option value="">All networks</option>
    <option value="ethereum">Ethereum</option>
    <option value="robinhood">Robinhood Chain</option>
    <option value="solana">Solana</option>
  </ColumnPicker>;

  return <DataTablePanel className="alpha-wallets" aria-label="Top Wallets">
    <div className="alpha-top-wallets-scroll" role="region" aria-label="Wallet results" tabIndex={0}>
      <DataTable className="alpha-wallet-table alpha-top-wallets-table">
        <caption className="visually-hidden">Wallets ranked within each network and source window</caption>
        <thead><tr><th scope="col">Wallet</th>
          <th scope="col" className="alpha-wallet-network" aria-label="Network">{networkFilter}</th>
          <th scope="col">Net quote flow</th><th scope="col" className="alpha-wallet-desktop-metric">Activity</th>
          <th scope="col" className="alpha-wallet-desktop-metric">Median hold</th>
          {hasReceipts && <th scope="col"><span className="visually-hidden">Swap evidence</span></th>}</tr>
        </thead>
        <tbody>
          {activity.map((wallet, index) => <AddressActivity key={"robinhood:" + wallet.address} wallet={wallet} rank={index + 1}/>)}
          {leaders.map(wallet => <tr className="alpha-wallet-row" key={"solana:" + wallet.address}>
            <th scope="row"><a className="alpha-wallet-address" href={wallet.sourceUrl} target="_blank" rel="noreferrer"
              aria-label={"View PumpData history for " + wallet.address} title={wallet.address}>{short(wallet.address)} ↗</a>
              <small>#{count.format(wallet.rank)}</small></th>
            <td className="alpha-wallet-network">Solana<small>PumpData · Lifetime</small></td>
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
            {hasReceipts && <td/>}
          </tr>)}
        </tbody>
      </DataTable>
    </div>
    {total === 0 && (loading ? <RowSkeleton label="Checking top wallets"/> :
      network === "ethereum" ? <p className="alpha-wallets-empty" role="status">
        Ethereum rankings are unavailable in Terminal. <a href={ethereumResearch} target="_blank" rel="noreferrer">Public leaderboard ↗</a>
      </p> : <p className="alpha-wallets-empty" role="status">No wallets available for this filter.</p>)}
    <AlphaSources id={sourcesId}>
      {showEthereum && <li><a href={ethereumResearch} target="_blank" rel="noreferrer">Ethereum research ↗</a> · DexTrading 30-day leaderboard</li>}
      {showRobinhood && <li><a href="https://robinhoodchain.blockscout.com/" target="_blank" rel="noreferrer">Robinhood Chain · Pons ↗</a>
        {" · Gross ETH flow"}{robinhoodStatus && " · " + robinhoodStatus}
        {coverage && <> · <SourceTime at={coverage.fromAt}/>–<SourceTime at={coverage.throughAt}/></>}
      </li>}
      {showSolana && <li><a href={solana.data?.sourceUrl ?? "https://pumpdata.fun/pump-fun-api"} target="_blank" rel="noreferrer">Solana · PumpData ↗</a>
        {" · Lifetime net SOL flow"}{solanaStatus && " · " + solanaStatus}
        {solana.data?.retrievedAt != null && <> · Checked <SourceTime at={solana.data.retrievedAt}/></>}
      </li>}
    </AlphaSources>
  </DataTablePanel>;
}
