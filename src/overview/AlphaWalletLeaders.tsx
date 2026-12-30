import type { z } from "zod";
import type { walletLeadersOutput } from "../onchain/alpha-wallet-leaders.js";
import { age, short, stamp } from "./AlphaActivity.js";
import { RowSkeleton } from "./Skeleton.js";
import "./alpha-wallets.css";

type Leaders = z.infer<typeof walletLeadersOutput>;
const count = new Intl.NumberFormat();
const amount = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, signDisplay: "exceptZero" });
function hold(seconds: number | null) {
  if (seconds === null) return "—";
  return seconds < 60 ? count.format(Math.floor(seconds)) + "s" : age(0, seconds * 1_000);
}

export function AlphaWalletLeaders({ data, error }: { data: Leaders | null; error: boolean }) {
  const retained = data?.retrievedAt != null && (error || data.state === "stale");

  return <section className="panel alpha-wallets" aria-labelledby="alpha-wallet-leaders-title">
    <header className="alpha-wallets-head">
      <div>
        <h3 id="alpha-wallet-leaders-title">Solana wallet research</h3>
        <p>Lifetime · Pump and PumpSwap</p>
      </div>
      {data?.retrievedAt != null && <p className="alpha-wallets-through">
        {retained ? "Last available" : "Checked"}{" "}
        <time dateTime={new Date(data.retrievedAt).toISOString()}>{stamp.format(data.retrievedAt)}</time>
      </p>}
    </header>
    {data?.rows.length ? <div className="alpha-wallet-leaders-scroll">
      <table className="alpha-wallet-table alpha-wallet-leaders-table">
        <caption className="visually-hidden">Traders ranked by lifetime net SOL flow from covered trades</caption>
        <thead><tr><th scope="col">Rank</th><th scope="col">Wallet</th><th scope="col">Net SOL flow</th>
          <th scope="col">Tokens</th><th scope="col">Median hold</th></tr></thead>
        <tbody>{data.rows.map(wallet => <tr className="alpha-wallet-row" key={wallet.address}>
          <td>{wallet.rank}</td>
          <th scope="row"><a className="alpha-wallet-address" href={wallet.sourceUrl} target="_blank" rel="noreferrer"
            aria-label={"View PumpData history for " + wallet.address} title={wallet.address}>{short(wallet.address)} ↗</a></th>
          <td className={wallet.netFlowSol > 0 ? "up" : wallet.netFlowSol < 0 ? "down" : undefined}>{amount.format(wallet.netFlowSol)}</td>
          <td>{count.format(wallet.coins)}</td>
          <td>{hold(wallet.recentMedianHoldSeconds)}</td>
        </tr>)}</tbody>
      </table>
    </div> : !data && !error ? <RowSkeleton label="Checking top wallets"/> :
      <p className="alpha-wallets-empty" role="status">{data?.state === "observed" ? "No wallets met the source’s screen." :
        !error && data?.reason === "pending_collection" ? "Waiting for the first wallet ranking." : "Wallet rankings are temporarily unavailable."}</p>}
    {data && <footer className="alpha-wallets-foot">
      <span>{data.total != null && <>{count.format(data.rows.length)} of {count.format(data.total)} wallets · </>}
        <a href={data.sourceUrl} target="_blank" rel="noreferrer">PumpData ↗</a>
      </span>
      <details className="alpha-proof">
        <summary>Ranking and coverage</summary>
        <p>Net SOL flow is SOL received minus SOL spent on covered trades. Median hold uses the provider’s recent sample.
          These addresses are research leads for Solana pools. Paper eligibility requires receipt verification and a delayed buy and sell test on the same network.</p>
      </details>
    </footer>}
  </section>;
}
