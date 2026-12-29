import { useEffect, useState } from "react";
import bs58 from "bs58";
import { siEthereum, siSolana } from "simple-icons";
import type { queryPortfolio } from "../onchain/portfolio.js";
import { useBrowserWallet } from "./WalletPicker.js";
import type { WalletConnection } from "./WalletPicker.js";
import "./portfolio.css";

type Network = WalletConnection["network"];
type Snapshot = NonNullable<Awaited<ReturnType<typeof queryPortfolio>>>;
type Balance = Snapshot["balances"][number] & { lastKnown?: boolean };
type Reading = { snapshot: (Omit<Snapshot, "balances"> & { balances: Balance[] }) | null; failed: boolean };

const networkNames = { ethereum: "Ethereum", solana: "Solana" };
const assetNames = { ETH: "Ether", SOL: "Solana", USDC: "USD Coin" };
const numbers = new Intl.NumberFormat();
const observationTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "long" });

function portfolioAddress(network: Network, account: string | null) {
  if (!account) return null;
  if (network === "ethereum") return /^0x[\da-f]{40}$/i.test(account) && BigInt(account) > 0n ? account.toLowerCase() : null;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(account)) return null;
  return bs58.decode(account).length === 32 ? account : null;
}

function formatBalance(raw: string, decimals: number) {
  const units = BigInt(raw);
  const scale = 10n ** BigInt(decimals);
  const whole = numbers.format(units / scale);
  const fraction = (units % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  const exact = fraction ? `${whole}.${fraction}` : whole;
  if (fraction.length <= 8) return { exact, visible: exact };
  const visible = units / scale === 0n && /^0{8}/.test(fraction) ? "<0.00000001" : `${whole}.${fraction.slice(0, 8)}…`;
  return { exact, visible };
}

function AssetMark({ symbol }: { symbol: string }) {
  return <span className="portfolio-asset-mark" data-asset={symbol} aria-hidden="true">
    {symbol === "USDC" ? <span>$</span> : <svg viewBox="0 0 24 24" fill="currentColor">
      <path d={symbol === "ETH" ? siEthereum.path : siSolana.path}/>
    </svg>}
  </span>;
}

function BalanceTable({ balances }: { balances: Balance[] }) {
  return <table className="portfolio-table">
    <thead><tr><th scope="col">Asset</th><th scope="col">Balance</th><th scope="col">Observation</th></tr></thead>
    <tbody>{balances.map(balance => {
      const { symbol, amountRaw, decimals, observation, lastKnown } = balance;
      const amount = amountRaw === null ? null : formatBalance(amountRaw, decimals);
      const anchor = observation ? `${observation.kind === "block" ? "Block" : "Slot"} ${numbers.format(observation.position)}` : null;
      const age = observation?.observedAt ? observationTime.format(observation.observedAt) : null;
      return <tr key={symbol}>
        <th scope="row"><span className="portfolio-asset"><AssetMark symbol={symbol}/>
          <span><strong>{symbol}</strong><small>{assetNames[symbol as keyof typeof assetNames]}</small></span>
        </span></th>
        <td>{amount ? <><strong className="portfolio-amount" title={`${amount.exact} ${symbol}`}>
          <span aria-hidden="true">{amount.visible}</span><span className="visually-hidden">{amount.exact} {symbol}</span>
        </strong><span className="portfolio-unit" aria-hidden="true">{symbol}</span></> : <span className="muted">Unavailable</span>}</td>
        <td>{observation ? <><a className="portfolio-anchor" href={observation.sourceUrl} target="_blank" rel="noreferrer">{anchor} <span aria-hidden="true">↗</span></a>
          <small title={observation.observedAt ? timestamp.format(observation.observedAt) : undefined}>
            {lastKnown || observation.isStale ? "Last known" : "Finalized"}{age ? ` · ${age}` : ""}
          </small></> : <span className="muted">—</span>}</td>
      </tr>;
    })}</tbody>
  </table>;
}

function ConnectedPortfolio({ network, account, wallet }: { network: Network; account: string; wallet: string }) {
  const { openWallet } = useBrowserWallet();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [reading, setReading] = useState<Reading>({ snapshot: null, failed: false });

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const query = new URLSearchParams({ network, account });
    async function load() {
      try {
        const response = await fetch(`/api/portfolio?${query}`, {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16_000)]),
        });
        if (!response.ok) throw new Error("portfolio request failed");
        const next: Snapshot = await response.json();
        if (next?.network !== network || next.account !== account || !Array.isArray(next.balances)) throw new Error("invalid portfolio response");
        if (controller.signal.aborted) return;
        setReading(previous => ({ snapshot: {
          ...next,
          balances: next.balances.map(balance => {
            if (balance.amountRaw !== null) return balance;
            const retained = previous.snapshot?.balances.find(item => item.symbol === balance.symbol && item.amountRaw !== null);
            return retained ? { ...retained, lastKnown: true } : balance;
          }),
        }, failed: false }));
      } catch {
        if (!controller.signal.aborted) setReading(previous => ({ ...previous, failed: true }));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [network, account, refresh]);

  const { snapshot, failed } = reading;
  const balances = snapshot?.balances.map(balance => failed && balance.amountRaw !== null ? { ...balance, lastKnown: true } : balance);
  const status = loading ? "Reading balances…" : failed || snapshot?.status === "unavailable" ? "Unable to refresh balances" :
    snapshot?.status === "partial" ? "Some balances are unavailable" : null;
  return <>
    <div className="portfolio-identity">
      <div><strong>{wallet}</strong>
        {snapshot ? <a className="portfolio-address" href={snapshot.accountUrl} target="_blank" rel="noreferrer" title={account}>
          {account.slice(0, 8)}…{account.slice(-6)} <span aria-hidden="true">↗</span>
        </a> : <span className="portfolio-address" title={account}>{account.slice(0, 8)}…{account.slice(-6)}</span>}
      </div>
      <button type="button" onClick={event => openWallet(network, event.currentTarget)}>Manage wallet</button>
    </div>
    <section className="portfolio-balances" aria-labelledby="portfolio-balance-title">
      <div className="portfolio-panel-head"><h2 id="portfolio-balance-title">Balances</h2>
        <button type="button" onClick={() => setRefresh(value => value + 1)} disabled={loading}>Refresh balances</button>
      </div>
      {status && <p className="portfolio-status" role="status">{status}</p>}
      {balances && <BalanceTable balances={balances}/>}
      {snapshot && <footer className="portfolio-caption">
        <span>{balances?.find(balance => balance.observation)?.observation?.source ?? "Finalized chain reads"}</span>
        <span title={timestamp.format(snapshot.retrievedAt)}>Checked {time.format(snapshot.retrievedAt)}</span>
      </footer>}
    </section>
  </>;
}

export function Portfolio() {
  const { connection, openWallet, switchNetwork } = useBrowserWallet();
  const network = connection?.network;
  const account = connection ? portfolioAddress(connection.network, connection.account) : null;
  const wrongNetwork = connection?.account && !connection.networkReady;
  const [switching, setSwitching] = useState(false);
  const [switchFailed, setSwitchFailed] = useState(false);

  return <main className="workspace portfolio-workspace" aria-label="Portfolio">
    <header className="portfolio-heading"><h1>Portfolio</h1>
      <p>{network ? `${networkNames[network]} mainnet · ${network === "ethereum" ? "ETH" : "SOL"} and USDC` : "Ethereum and Solana balances"}</p>
    </header>
    {connection?.networkReady && network && account ?
      <ConnectedPortfolio key={`${network}:${account}`} network={network} account={account} wallet={connection.wallet.name}/> :
      <section className="portfolio-empty" aria-labelledby="portfolio-empty-title">
        <h2 id="portfolio-empty-title">{wrongNetwork ? "Switch to a supported network" :
          connection?.account ? "Wallet address unavailable" : "Connect a wallet"}</h2>
        {wrongNetwork && <p>Open {networkNames[connection.network]} mainnet to see this account’s balances.</p>}
        <div className="portfolio-empty-actions">
          {wrongNetwork && connection.wallet.switchNetwork && <button type="button" disabled={switching} onClick={async () => {
            setSwitching(true);
            setSwitchFailed(false);
            try { await switchNetwork(); } catch { setSwitchFailed(true); } finally { setSwitching(false); }
          }}>{switching ? "Switching network…" : `Switch to ${networkNames[connection.network]}`}</button>}
          <button type="button" onClick={event => openWallet(undefined, event.currentTarget)}>
            {connection?.account ? "Manage wallet" : "Connect wallet"}
          </button>
        </div>
        {switchFailed && <p role="status">Switch networks in your wallet, then try again.</p>}
      </section>}
  </main>;
}
