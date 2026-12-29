import { useEffect, useState } from "react";
import bs58 from "bs58";
import { AssetMark, assetName } from "./AssetMark.js";
import type { queryHoldings } from "../onchain/portfolio.js";
import { useBrowserWallet } from "./WalletPicker.js";
import type { WalletConnection } from "./WalletPicker.js";
import "./portfolio.css";

type Network = WalletConnection["network"];
type Snapshot = NonNullable<Awaited<ReturnType<typeof queryHoldings>>>;
type Balance = Snapshot["balances"][number] & { lastKnown?: boolean };
type Reading = { snapshot: (Omit<Snapshot, "balances"> & { balances: Balance[] }) | null; failed: boolean };

const networkNames = { ethereum: "Ethereum", solana: "Solana" };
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

function BalanceTable({ balances, sharedObservation }: { balances: Balance[]; sharedObservation: boolean }) {
  return <table className="portfolio-table">
    <thead><tr><th scope="col">Asset</th><th scope="col">Balance</th>{!sharedObservation && <th scope="col">Observation</th>}</tr></thead>
    <tbody>{balances.map(balance => {
      const { symbol, amountRaw, decimals, observation, lastKnown } = balance;
      const amount = amountRaw === null ? null : formatBalance(amountRaw, decimals);
      const anchor = observation ? `${observation.kind === "block" ? "Block" : "Slot"} ${numbers.format(observation.position)}` : null;
      const age = observation?.observedAt ? observationTime.format(observation.observedAt) : null;
      return <tr key={balance.chain + ":" + (balance.address ?? symbol)}>
        <th scope="row"><span className="portfolio-asset"><AssetMark id={symbol}/>
          <span><strong>{symbol}</strong><small>{balance.name ?? assetName(symbol)} · {balance.chainName}</small></span>
        </span></th>
        <td>{amount ? amount.exact !== amount.visible ?
          <details className="portfolio-precision"><summary aria-label={`Exact ${symbol} balance on ${balance.chainName}`}>{amount.visible} {symbol}</summary>
            <span>{amount.exact} {symbol}</span></details> : <strong className="portfolio-amount">{amount.exact} {symbol}</strong> :
          <span className="muted">Unavailable</span>}</td>
        {!sharedObservation && <td>{observation ? <><a className="portfolio-anchor" href={observation.sourceUrl} target="_blank" rel="noreferrer">{anchor} <span aria-hidden="true">↗</span></a>
          <small title={observation.observedAt ? timestamp.format(observation.observedAt) : undefined}>
            {lastKnown || observation.isStale ? "Last known" : "Finalized"}{age ? ` · ${age}` : ""}
          </small></> : <span className="muted">—</span>}</td>}
      </tr>;
    })}</tbody>
  </table>;
}

function ConnectedPortfolio({ network, account, wallet }: { network: Network; account: string; wallet: string }) {
  const [chainFilter, setChainFilter] = useState("");
  const [showZero, setShowZero] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [reading, setReading] = useState<Reading>({ snapshot: null, failed: false });

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const query = new URLSearchParams({ network, account, scope: "holdings" });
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
            const retained = previous.snapshot?.balances.find(item => item.chain === balance.chain && item.address === balance.address && item.symbol === balance.symbol && item.amountRaw !== null);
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
  const chains = [...new Map(snapshot?.balances.map(balance => [balance.chain, balance.chainName]))];
  const balances = snapshot?.balances
    .filter(balance => (!chainFilter || chainFilter === balance.chain) && (showZero || balance.amountRaw === null || BigInt(balance.amountRaw) > 0n))
    .map(balance => failed && balance.amountRaw !== null ? { ...balance, lastKnown: true } : balance);
  const first = balances?.[0]?.observation;
  const common = first && !first.isStale && balances?.every(({ amountRaw, observation, lastKnown }) =>
    amountRaw !== null && !lastKnown && observation?.sourceUrl === first.sourceUrl &&
    observation.source === first.source && observation.observedAt === first.observedAt &&
    observation.position === first.position && !observation.isStale) ? first : null;
  const status = loading ? "Reading balances…" : failed || snapshot?.status === "unavailable" ? "Unable to refresh balances" :
    snapshot?.status === "partial" ? "Some balances are unavailable" : null;
  return <>
    <div className="portfolio-identity">
      <div><strong>{wallet}</strong><small>{network === "ethereum" ? "EVM address" : "Solana mainnet"}</small>
        {snapshot ? <a className="portfolio-address" href={snapshot.accountUrl} target="_blank" rel="noreferrer" title={account}>
          {account.slice(0, 8)}…{account.slice(-6)} <span aria-hidden="true">↗</span>
        </a> : <span className="portfolio-address" title={account}>{account.slice(0, 8)}…{account.slice(-6)}</span>}
      </div>
      <button className="glass-control" type="button" onClick={async () => {
        try {
          await navigator.clipboard.writeText(account);
          setCopyStatus("Address copied");
        } catch {
          setCopyStatus("Couldn’t copy address");
        }
      }}>Copy address</button>
      <small role="status">{copyStatus}</small>
    </div>
    <section className="portfolio-balances" aria-labelledby="portfolio-balance-title">
      <div className="portfolio-panel-head"><h2 id="portfolio-balance-title">Holdings</h2>
        <div className="portfolio-controls">
          {chains.length > 1 && <select className="glass-control" aria-label="Network" value={chainFilter}
            onChange={event => setChainFilter(event.currentTarget.value)}>
            <option value="">All networks</option>
            {chains.map(([chain, name]) => <option key={chain} value={chain}>{name}</option>)}
          </select>}
          <label className="portfolio-zero"><input type="checkbox" checked={showZero}
            onChange={event => setShowZero(event.currentTarget.checked)}/> Show zero balances</label>
        </div>
        <button className="glass-control" type="button" onClick={() => setRefresh(value => value + 1)} disabled={loading}>Refresh balances</button>
      </div>
      {status && <p className="portfolio-status" role="status">{status}</p>}
      {balances && (balances.length > 0 ? <BalanceTable balances={balances} sharedObservation={Boolean(common)}/> :
        <p className="portfolio-status">No nonzero balances for the selected networks.</p>)}
      {snapshot && <footer className="portfolio-caption">
        <span>{common?.source ?? "Finalized chain reads"}
          {common && <> · <a className="portfolio-anchor" href={common.sourceUrl} target="_blank" rel="noreferrer">
            {common.kind === "block" ? "Block" : "Slot"} {numbers.format(common.position)} ↗</a>
            {" · Finalized"}{common.observedAt && " · " + time.format(common.observedAt)}</>}
        </span>
        <span title={timestamp.format(snapshot.retrievedAt)}>Checked {time.format(snapshot.retrievedAt)}</span>
      </footer>}
      {snapshot && <details className="portfolio-coverage-note">
        <summary>Coverage</summary>
        <ul>{chains.map(([chain, name]) => <li key={chain}>
          <strong>{name}</strong> · {snapshot.balances.filter(balance => balance.chain === chain).map(balance => balance.symbol).join(", ")}
        </li>)}</ul>
        <p>NFTs, other tokens and DeFi positions are outside the current balance feed.</p>
      </details>}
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
    {connection?.networkReady && network && account ?
      <ConnectedPortfolio key={`${network}:${account}`} network={network} account={account} wallet={connection.wallet.name}/> :
      <section className="portfolio-balances portfolio-empty" aria-labelledby="portfolio-start-title">
        <h1 id="portfolio-start-title">Wallet balances</h1>
        {wrongNetwork ? <>
          <p>Switch to {networkNames[connection.network]} mainnet to see this account’s balances.</p>
          {connection.wallet.switchNetwork && <button className="glass-control" type="button" disabled={switching} onClick={async () => {
            setSwitching(true);
            setSwitchFailed(false);
            try { await switchNetwork(); } catch { setSwitchFailed(true); } finally { setSwitching(false); }
          }}>{switching ? "Switching network…" : `Switch to ${networkNames[connection.network]}`}</button>}
          {switchFailed && <p role="status">Switch networks in your wallet, then try again.</p>}
        </> : <>
          {connection?.account ? <p role="status">Wallet address unavailable.</p> :
            <p>View finalized balances for the account you connect.</p>}
          <ul className="portfolio-coverage" aria-label="Supported balances">
            <li><AssetMark id="ETH"/><span><strong>EVM networks</strong><small>Ethereum, Optimism, Base, Robinhood</small></span></li>
            <li><AssetMark id="SOL"/><span><strong>Solana</strong><small>SOL and USDC</small></span></li>
          </ul>
          <button className="glass-control portfolio-connect" type="button"
            onClick={event => openWallet(undefined, event.currentTarget)}>Connect wallet</button>
          <small>No signature needed to view balances.</small>
        </>}
      </section>}
  </main>;
}
