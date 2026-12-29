import { Fragment, useEffect, useState } from "react";
import bs58 from "bs58";
import { AssetMark, assetName } from "./AssetMark.js";
import { TokenArtwork } from "./TokenArtwork.js";
import { PortfolioNfts } from "./PortfolioNfts.js";
import { RowSkeleton } from "./Skeleton.js";
import type { queryHoldings } from "../onchain/portfolio.js";
import { SupportedWalletMarks, useBrowserWallet, WalletGlyph } from "./WalletPicker.js";
import type { WalletConnection } from "./WalletPicker.js";
import "./portfolio.css";

type Network = WalletConnection["network"];
type Snapshot = NonNullable<Awaited<ReturnType<typeof queryHoldings>>>;
type Balance = Snapshot["balances"][number] & { lastKnown?: boolean };
type Reading = { snapshot: (Omit<Snapshot, "balances"> & { balances: Balance[] }) | null; failed: boolean };

const networkNames = { ethereum: "Ethereum", solana: "Solana" };
const numbers = new Intl.NumberFormat();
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
  return fraction ? `${whole}.${fraction}` : whole;
}

export type PortfolioReference = { symbol: string; priceUsd: number; source: string; observedAt: number };

const dollars = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" });
const quantity = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 8, maximumFractionDigits: 8, roundingPriority: "lessPrecision" });

function balanceKey(balance: Balance) {
  return balance.chain + ":" + (balance.address ?? balance.symbol);
}

function shortDollars(value: number) {
  return value > 0 && value < .01 ? "<" + dollars.format(.01) : dollars.format(value);
}

function estValue(balance: Balance, mark?: PortfolioReference) {
  if (balance.amountRaw === null) return null;
  if (BigInt(balance.amountRaw) === 0n) return 0;
  if (!mark || balance.lastKnown || balance.observation?.isStale !== false) return null;
  const value = Number(balance.amountRaw) / 10 ** balance.decimals * mark.priceUsd;
  return Number.isFinite(value) ? value : null;
}

function BalanceTable({ balances, marks }: { balances: Balance[]; marks: Map<string, PortfolioReference> }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [ascending, setAscending] = useState(false);
  const rows = balances.map(balance => ({ balance, mark: balance.address === null ? marks.get(balance.symbol) : undefined }))
    .map(item => ({ ...item, value: estValue(item.balance, item.mark) }))
    .toSorted((a, b) => a.value === null ? Number(b.value !== null) : b.value === null ? -1 :
      (ascending ? 1 : -1) * (a.value - b.value));
  return <table className="portfolio-table">
    <thead><tr><th scope="col">Asset</th><th scope="col">Balance</th>
      <th scope="col" aria-sort={ascending ? "ascending" : "descending"}>
        <button type="button" className="portfolio-sort" onClick={() => setAscending(value => !value)}>
          Est. USD <span aria-hidden="true">{ascending ? "↑" : "↓"}</span>
        </button>
      </th></tr></thead>
    <tbody>{rows.map(({ balance, value, mark }) => {
      const { symbol, amountRaw, decimals, observation, lastKnown } = balance;
      const id = balanceKey(balance);
      const open = expanded === id;
      const amount = amountRaw === null ? null : formatBalance(amountRaw, decimals);
      const currentAmount = amountRaw === null ? null : Number(amountRaw) / 10 ** decimals;
      const displayQuantity = currentAmount !== null && currentAmount > 0 && currentAmount < .00000001 ?
        "<0.00000001" : currentAmount === null ? "—" : quantity.format(currentAmount);
      const detailsId = "holding-" + id;
      return <Fragment key={id}>
        <tr data-expanded={open || undefined} onClick={event => {
          if (event.target instanceof Element && !event.target.closest("button")) setExpanded(open ? null : id);
        }}>
          <th scope="row"><button className="portfolio-asset" type="button"
            aria-expanded={open} aria-controls={detailsId} onClick={() => setExpanded(open ? null : id)}>
            <TokenArtwork chain={balance.chain} address={balance.address} symbol={symbol}/>
            <span><strong>{balance.name ?? assetName(symbol)}</strong><small>{symbol} · {balance.chainName}</small></span>
            <span className="portfolio-chevron" aria-hidden="true">›</span>
          </button></th>
          <td>{amount !== null ? <><strong className="portfolio-amount">{displayQuantity}</strong>
            {(lastKnown || observation?.isStale) && <small>Last known</small>}</> : <span className="muted">Unavailable</span>}</td>
          <td>{value === null ? <span className="muted" aria-label="Estimate unavailable">—</span> : shortDollars(value)}</td>
        </tr>
        <tr hidden={!open} id={detailsId} className="portfolio-evidence"><td colSpan={3}>
          <dl>
            <div><dt>Exact balance</dt><dd>{amount !== null ? amount + " " + symbol : "Unavailable"}</dd></div>
            <div><dt>Balance source</dt><dd>{observation ? <>
              <a className="portfolio-anchor" href={observation.sourceUrl} target="_blank" rel="noreferrer">
                {observation.source} ↗
              </a><br/>{observation.kind === "block" ? "Block" : "Slot"} {numbers.format(observation.position)}
              {observation.observedAt !== null && " · " + timestamp.format(observation.observedAt)}
            </> : "Unavailable"}</dd></div>
            {balance.address && <div><dt>Token address</dt><dd><code>{balance.address}</code></dd></div>}
            {mark && <div><dt>USD reference</dt><dd>{shortDollars(mark.priceUsd)} · {mark.source}<br/>{timestamp.format(mark.observedAt)}</dd></div>}
          </dl>
        </td></tr>
      </Fragment>;
    })}</tbody>
  </table>;
}

function ConnectedPortfolio({ network, account, wallet, references }: {
  network: Network; account: string; wallet: string; references: PortfolioReference[];
}) {
  const [view, setView] = useState<"tokens" | "nfts">("tokens");
  const [openedNfts, setOpenedNfts] = useState(false);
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
  const marks = new Map(references.map(mark => [mark.symbol, mark]));
  const nonzero = balances?.filter(balance => balance.amountRaw !== null && BigInt(balance.amountRaw) > 0n) ?? [];
  const estimates = nonzero.flatMap(balance => {
    const value = estValue(balance, balance.address === null ? marks.get(balance.symbol) : undefined);
    return value === null ? [] : [value];
  });
  const subtotal = estimates.reduce((sum, value) => sum + value, 0);
  const status = failed || snapshot?.status === "unavailable" ? "Balances are temporarily unavailable." :
    snapshot?.status === "partial" ? "Some balances are unavailable" : null;
  const retry = () => { setLoading(true); setRefresh(value => value + 1); };
  return <>
    <header className="portfolio-identity">
      <div className="portfolio-account-identity">
        <span className="portfolio-wallet-icon"><WalletGlyph kind="wallet"/></span>
        <h1>{wallet}</h1>
        <div className="portfolio-account">
          {snapshot ? <a className="portfolio-address" href={snapshot.accountUrl} target="_blank" rel="noreferrer" title={account}>
            {account.slice(0, 8)}…{account.slice(-6)} ↗
          </a> : <span className="portfolio-address">{account.slice(0, 8)}…{account.slice(-6)}</span>}
          <button className="portfolio-copy" type="button" aria-label="Copy address" title="Copy address" onClick={async () => {
            try {
              await navigator.clipboard.writeText(account);
              setCopyStatus("Address copied");
            } catch {
              setCopyStatus("Couldn’t copy address");
            }
          }}><WalletGlyph kind="copy"/></button>
          <small role="status">{copyStatus}</small>
        </div>
      </div>
      {estimates.length > 0 && <div className="portfolio-subtotal">
        <small>Estimated token subtotal</small>
        <strong>{shortDollars(subtotal)}</strong>
        <small>{estimates.length} of {nonzero.length} token balances priced in USD</small>
      </div>}
    </header>
    <section className="portfolio-balances" aria-labelledby="portfolio-balance-title">
      <div className="portfolio-panel-head">
        <h2 id="portfolio-balance-title" className="visually-hidden">Holdings</h2>
        <div className="chart-ranges" role="group" aria-label="Holding type">
          <button type="button" aria-pressed={view === "tokens"} onClick={() => setView("tokens")}>Tokens</button>
          <button type="button" aria-pressed={view === "nfts"} onClick={() => { setOpenedNfts(true); setView("nfts"); }}>NFTs</button>
        </div>
        {view === "tokens" && <div className="portfolio-controls">
          {chains.length > 1 && <select className="glass-control" aria-label="Network" value={chainFilter}
            onChange={event => setChainFilter(event.currentTarget.value)}>
            <option value="">All networks</option>
            {chains.map(([chain, name]) => <option key={chain} value={chain}>{name}</option>)}
          </select>}
          <details className="portfolio-display">
            <summary className="glass-control">Display</summary>
            <label className="portfolio-zero"><input type="checkbox" checked={showZero}
              onChange={event => setShowZero(event.currentTarget.checked)}/> Show zero balances</label>
          </details>
          <button className="glass-control portfolio-refresh" type="button" onClick={retry}
            aria-label="Refresh balances" title="Refresh balances" disabled={loading} aria-busy={loading}>↻</button>
        </div>}
      </div>
      {view === "tokens" && <>
      {loading && !snapshot && <RowSkeleton label="Reading token balances"/>}
      {loading && snapshot && <span className="visually-hidden" role="status">Refreshing balances</span>}
      {status && (!loading || snapshot) && <div className="portfolio-status portfolio-feedback">
        <p role="status">{status}</p>
        <button type="button" className="glass-control" disabled={loading} onClick={retry}>Retry</button>
      </div>}
      {balances && (balances.length > 0 ? <BalanceTable balances={balances} marks={marks}/> : snapshot?.status !== "unavailable" &&
        <p className="portfolio-status">{showZero ? "No balances for the selected networks." : "No nonzero balances for the selected networks."}</p>)}
      {snapshot && <footer className="portfolio-caption">
        <span>Finalized balances{estimates.length > 0 ? " · USD reference prices from Markets" : ""}</span>
        <span title={timestamp.format(snapshot.retrievedAt)}>Checked {time.format(snapshot.retrievedAt)}</span>
      </footer>}
      {snapshot && <details className="portfolio-coverage-note">
        <summary>Coverage</summary>
        <ul>{chains.map(([chain, name]) => <li key={chain}>
          <strong>{name}</strong> · {snapshot.balances.filter(balance => balance.chain === chain).map(balance => balance.symbol).join(", ")}
        </li>)}</ul>
        <p>The token feed covers the assets listed above. NFT coverage is available separately.</p>
      </details>}
      </>}
      {openedNfts && <div hidden={view !== "nfts"}><PortfolioNfts account={account} network={network}/></div>}
    </section>
  </>;
}

export function Portfolio({ references = [] }: { references?: PortfolioReference[] }) {
  const { connection, openWallet, switchNetwork } = useBrowserWallet();
  const network = connection?.network;
  const account = connection ? portfolioAddress(connection.network, connection.account) : null;
  const wrongNetwork = connection?.account && !connection.networkReady;
  const [switching, setSwitching] = useState(false);
  const [switchFailed, setSwitchFailed] = useState(false);

  const connected = connection?.networkReady && network && account;
  return <main className={connected ? "workspace portfolio-workspace" : "workspace portfolio-workspace centered-workspace"} aria-label="Portfolio">
    {connected ?
      <ConnectedPortfolio key={`${network}:${account}`} network={network} account={account} wallet={connection.wallet.name} references={references}/> :
      <section className="portfolio-balances portfolio-empty" aria-labelledby="portfolio-start-title">
        <span className="portfolio-wallet-icon"><WalletGlyph kind="wallet"/></span>
        {wrongNetwork ? <>
          <h1 id="portfolio-start-title">Switch networks</h1>
          <p>Switch to {networkNames[connection.network]} mainnet to see this account’s balances.</p>
          {connection.wallet.switchNetwork && <button className="glass-control" type="button" disabled={switching} onClick={async () => {
            setSwitching(true);
            setSwitchFailed(false);
            try { await switchNetwork(); } catch { setSwitchFailed(true); } finally { setSwitching(false); }
          }}>{switching ? "Switching network…" : `Switch to ${networkNames[connection.network]}`}</button>}
          {switchFailed && <p role="status">Switch networks in your wallet, then try again.</p>}
        </> : <>
          <div className="portfolio-start">
            <div>
              <h1 id="portfolio-start-title">Wallet balances</h1>
              {connection?.account ? <p role="status">Wallet address unavailable.</p> :
                <p>Connect a wallet to view tokens and Ethereum NFTs.</p>}
            </div>
            <div className="portfolio-start-action">
              <button className="glass-control portfolio-connect" type="button"
                onClick={event => openWallet(undefined, event.currentTarget)}>Connect wallet</button>
              <small>No signature required</small>
            </div>
          </div>
          <div className="portfolio-support">
            <div><small>Networks</small><ul className="portfolio-coverage" aria-label="Supported networks">
              <li title="Ethereum and supported L2s"><span className="visually-hidden">Ethereum and supported L2s</span><AssetMark id="ETH"/></li>
              <li title="Solana"><span className="visually-hidden">Solana</span><AssetMark id="SOL"/></li>
            </ul></div>
            <div><small>Wallets</small><SupportedWalletMarks/></div>
          </div>
        </>}
      </section>}
  </main>;
}
