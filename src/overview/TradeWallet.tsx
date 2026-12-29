import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TradeAssetPicker, swapNetworkName as chainLabel, type SwapAsset as Asset, type SwapRoute as Route } from "./TradeAssetPicker.js";
import { useBrowserWallet, walletDeclined } from "./WalletPicker.js";
import { sameWalletAccount } from "./trade-wallets.js";
import { AssetMark } from "./AssetMark.js";
import { SwapSkeleton } from "./Skeleton.js";
import type { WalletNetwork, WalletTransaction } from "./trade-wallets.js";

import { ethereumMainnetId, ethereumSepoliaChainId, ethereumSepoliaId, solanaMainnetId } from "../onchain/network-ids.js";
const endpoint = "/api/trade/onchain";
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" });

type Config = { routes: Route[] };
type Quote = {
  routeId: string; chain: string; account?: string | null; amountIn: string; expectedOut: string; minimumOut: string;
  slippageBps: number; observedAt: number; expiresAt: number; quoteSource: { provider: string; sourceUrl: string };
};
type Prepared = Quote & {
  intentId: string; transaction: WalletTransaction; simulation: { state: string; observedAt?: number };
  recipient?: string; programs?: string[];
};
type Receipt = { state: "pending" | "confirmed" | "failed" | "mismatch"; txId: string; amountOut?: string | null;
  observedAt?: number | null; sourceUrl?: string | null; reason?: string | null };
type Submission = { intentId: string; txId: string; account: string; route: Route };

function networkFor(chain: string | undefined): WalletNetwork | null {
  if (chain === ethereumMainnetId) return { chain: "ethereum", chainId: 1 };
  if (chain === ethereumSepoliaId) return { chain: "ethereum", chainId: ethereumSepoliaChainId };
  if (chain === solanaMainnetId) return { chain: "solana", cluster: "solana:mainnet" };
  return null;
}

function parseAmount(value: string, decimals: number) {
  const match = /^(\d{1,24})(?:\.(\d*))?$/.exec(value.trim());
  if (!match || (match[2]?.length ?? 0) > decimals) return null;
  const units = BigInt(match[1] + (match[2] ?? "").padEnd(decimals, "0"));
  return units > 0n ? units.toString() : null;
}

function sameAsset(left: Asset, right: Asset) {
  return left.symbol === right.symbol && (left.address ?? null) === (right.address ?? null);
}

function DirectionMark({ reversible = false }: { reversible?: boolean }) {
  return <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {reversible ? <path d="M6.5 3.5v12m-3-3 3 3 3-3m4 4v-12m-3 3 3-3 3 3"/>
      : <path d="M10 3.5v12m-4-4 4 4 4-4"/>}
  </svg>;
}

function formatAmount(value: string, asset: Asset, withSymbol = true) {
  const digits = value.padStart(asset.decimals + 1, "0");
  const whole = asset.decimals ? digits.slice(0, -asset.decimals) : digits;
  const fraction = asset.decimals ? digits.slice(-asset.decimals).replace(/0+$/, "") : "";
  return whole + (fraction ? "." + fraction : "") + (withSymbol ? " " + asset.symbol : "");
}

async function getTrade<Result>(operation?: string, args = {}, signal?: AbortSignal): Promise<Result> {
  const timeout = AbortSignal.timeout(25_000);
  const response = await fetch(endpoint, {
    ...(operation ? { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operation, args }) } : {}),
    cache: "no-store", redirect: "error", signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  const result = await response.json();
  if (!response.ok || result.error) throw new Error(typeof result.error?.message === "string" ? result.error.message : "Onchain service unavailable.");
  return result as Result;
}

function useReceipt(submission: Submission | null) {
  const [snapshot, setSnapshot] = useState<{ txId: string; receipt: Receipt } | null>(null);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    if (!submission) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      if (!submission) return;
      try {
        const receipt = await getTrade<Receipt>("get_swap_status", {
          intentId: submission.intentId, txId: submission.txId,
        }, controller.signal);
        if (controller.signal.aborted) return;
        if (receipt.txId !== submission.txId) throw new Error("Transaction ID changed");
        setSnapshot({ txId: submission.txId, receipt });
        setRetrying(false);
        if (receipt.state !== "pending") return;
      } catch {
        if (controller.signal.aborted) return;
        setRetrying(true);
      }
      timer = setTimeout(refresh, 7_000);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [submission]);
  return { receipt: snapshot?.txId === submission?.txId ? snapshot?.receipt ?? null : null, retrying };
}

function receiptLabel(receipt: Receipt | null, retrying: boolean) {
  if (retrying) return "Receipt check delayed";
  if (!receipt || receipt.state === "pending") return "Submitted · awaiting verification";
  if (receipt.state === "confirmed") return "Confirmed onchain";
  if (receipt.state === "failed") return "Transaction failed";
  return "Transaction did not match the prepared swap";
}

export function PaperWallet({ chainId }: { chainId: number }) {
  const { connection } = useBrowserWallet();
  if (connection?.network !== "ethereum" || !connection.account || connection.activeChainId !== chainId) return null;
  return <section className="trade-connection" aria-label="Watch-only wallet">
    <span className="trade-connection-account"><strong>{connection.wallet.name} · Watch-only</strong>
      <code>{connection.account}</code><span className="muted">Robinhood Chain · {chainId}</span></span>
  </section>;
}

export function TradeWallet() {
  const { connection, openWallet, switchNetwork: switchWalletNetwork } = useBrowserWallet();
  const [config, setConfig] = useState<Config | null>(null);
  const [configError, setConfigError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [routeId, setRouteId] = useState(() => new URLSearchParams(location.search).get("route") ?? "");
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState(50);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [busy, setBusy] = useState<"network" | "quote" | "prepare" | "wallet" | null>(null);
  const busyRef = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const generation = useRef(0);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const amountField = useRef<HTMLInputElement>(null);
  const focusAfterRecovery = useRef(false);
  const defaultRoute = config?.routes[0];
  const route = routeId ? config?.routes.find(item => item.id === routeId) : defaultRoute;
  const reverse = route && config?.routes.find(candidate => candidate.id !== route.id && candidate.chain === route.chain &&
    sameAsset(candidate.input, route.output) && sameAsset(candidate.output, route.input));
  const network = networkFor(route?.chain);
  const evmChain = network?.chain === "ethereum" ? network.chainId : undefined;
  const currentConnection = connection && connection.network === network?.chain ? connection : null;
  const account = currentConnection?.account ?? null;
  const amountIn = route ? parseAmount(amount, route.input.decimals) : null;
  const maximum = route?.maxAmountIn && /^\d+$/.test(route.maxAmountIn) ? route.maxAmountIn : null;
  const exceedsMaximum = amountIn != null && maximum != null && BigInt(amountIn) > BigInt(maximum);
  const accountIsReady = Boolean(account && (evmChain === undefined ? currentConnection?.networkReady : currentConnection?.activeChainId === evmChain));
  const expired = quote != null && now >= Math.min(quote.expiresAt, prepared?.expiresAt ?? Infinity);
  const submission = submissions.find(item => item.route.id === route?.id && network && sameWalletAccount(network, account, item.account)) ?? null;
  const { receipt, retrying } = useReceipt(submission);
  const awaitingReceipt = submission != null && (!receipt || receipt.state === "pending");

  useEffect(() => {
    const controller = new AbortController();
    getTrade<Config>(undefined, {}, controller.signal).then(result => {
      if (!controller.signal.aborted) setConfig(result);
    }).catch(() => {
      if (!controller.signal.aborted) setConfigError(true);
    });
    return () => controller.abort();
  }, [loadAttempt]);

  useEffect(() => {
    if (!quote) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [quote]);

  function invalidate() {
    generation.current += 1;
    setQuote(null);
    setPrepared(null);
  }

  useLayoutEffect(() => {
    if ((quote || prepared) && document.activeElement === document.body) reviewHeading.current?.focus();
  }, [quote, prepared]);

  useLayoutEffect(() => {
    if (!focusAfterRecovery.current || !route) return;
    focusAfterRecovery.current = false;
    amountField.current?.focus();
  }, [route]);

  const wallet = currentConnection?.wallet;
  const walletRevision = currentConnection?.revision;
  useLayoutEffect(() => { invalidate(); }, [wallet, walletRevision]);

  function begin(action: NonNullable<typeof busy>) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(action);
    setNotice(null);
    return true;
  }

  function finish() {
    busyRef.current = false;
    setBusy(null);
  }

  async function switchNetwork() {
    if (!currentConnection?.wallet.switchNetwork || !begin("network")) return;
    invalidate();
    try {
      await switchWalletNetwork(evmChain);
    } catch (error) {
      setNotice(walletDeclined(error) ? "Network switch was declined." : "Switch networks in your wallet and reconnect.");
    } finally { finish(); }
  }

  useEffect(() => {
    function syncRoute() {
      if (location.pathname !== "/trade") return;
      const requestedRoute = new URLSearchParams(location.search).get("route") ?? "";
      if (requestedRoute === routeId) return;
      generation.current += 1;
      setQuote(null);
      setPrepared(null);
      setNotice(null);
      setRouteId(requestedRoute);
      setAmount("");
    }
    window.addEventListener("popstate", syncRoute);
    return () => window.removeEventListener("popstate", syncRoute);
  }, [routeId]);

  function selectRoute(id: string) {
    invalidate();
    setNotice(null);
    setRouteId(id);
    setAmount("");
    if (location.pathname === "/trade") {
      const url = new URL(location.href);
      url.searchParams.set("route", id);
      history.replaceState(history.state, "", url);
    }
  }

  function matchesQuote(result: Quote) {
    return result.routeId === route?.id && result.chain === route?.chain &&
      result.amountIn === amountIn && result.slippageBps === slippage &&
      (!account || (network && sameWalletAccount(network, account, result.account ?? null))) &&
      /^\d+$/.test(result.expectedOut) && /^\d+$/.test(result.minimumOut) && BigInt(result.minimumOut) > 0n &&
      Number.isFinite(result.expiresAt) && result.expiresAt > Date.now();
  }

  async function requestQuote() {
    if (!route || !amountIn || exceedsMaximum || !network || !begin("quote")) return;
    invalidate();
    const revision = generation.current;
    try {
      const result = await getTrade<Quote>("quote_swap", { routeId: route.id, ...(account && { account }), amountIn, slippageBps: slippage });
      if (revision !== generation.current) return;
      if (!matchesQuote(result)) throw new Error("The quote no longer matches your order.");
      setNow(Date.now());
      setQuote(result);
    } catch (error) {
      if (revision === generation.current) setNotice((error as Error).message);
    } finally { finish(); }
  }

  async function prepare() {
    if (!route || !account || !accountIsReady || !quote || !amountIn || quote.expiresAt <= Date.now() || !begin("prepare")) return;
    const revision = generation.current;
    try {
      const result = await getTrade<Prepared>("prepare_swap", {
        routeId: route.id, account, amountIn, slippageBps: slippage, minimumOut: quote.minimumOut, expiresAt: quote.expiresAt,
      });
      if (revision !== generation.current) return;
      if (!matchesQuote(result) || BigInt(result.minimumOut) < BigInt(quote.minimumOut) ||
          (evmChain === undefined ? result.transaction?.kind !== "solana" :
            result.transaction?.kind !== "evm" || result.transaction.chainId !== evmChain)) throw new Error("The prepared swap no longer matches your quote.");
      setPrepared(result);
    } catch (error) {
      if (revision === generation.current) setNotice((error as Error).message);
    } finally { finish(); }
  }

  async function send() {
    if (!route?.testnet || route.chain !== ethereumSepoliaId || !currentConnection || !account || !prepared || !accountIsReady ||
        prepared.simulation?.state !== "passed" || prepared.expiresAt <= Date.now() || awaitingReceipt || !begin("wallet")) return;
    const revision = generation.current;
    setPrepared(null);
    try {
      const txId = await currentConnection.wallet.send(prepared.transaction, account);
      setSubmissions(current => [{ txId, intentId: prepared.intentId, account, route }, ...current].slice(0, 10));
      if (revision === generation.current) invalidate();
    } catch (error) {
      if (revision === generation.current) {
        setNotice(walletDeclined(error) ? "Transaction declined in your wallet."
          : "Your wallet did not return a transaction ID. Check its activity before preparing another swap.");
        invalidate();
      }
    } finally { finish(); }
  }

  const transaction = prepared?.transaction;
  const recordedAmount = receipt?.amountOut && submission && /^\d+$/.test(receipt.amountOut)
    ? formatAmount(receipt.amountOut, submission.route.output) : null;
  const freshPrepared = prepared != null && now < prepared.expiresAt;
  const quoteReady = amountIn != null && !exceedsMaximum && network != null;
  return <div className="trade-onchain swap-workspace">
    {!config && !configError ? <SwapSkeleton/> : <section className="trade-ticket swap-ticket-surface" aria-label="Swap">
      {route && <header className="trade-ticket-head">
        <div className="trade-route-context">
          <AssetMark id={network?.chain === "solana" ? "SOL" : "ETH"}/>
          <div>
            <strong className={route.testnet ? "trade-testnet-label" : undefined}>{chainLabel(route.chain)}</strong>
            {route.venue && <span>{route.venue}</span>}
          </div>
        </div>
        <div className="trade-slippage">
          <label htmlFor="trade-swap-slippage">Slippage</label>
          <select className="glass-control" id="trade-swap-slippage" value={slippage} disabled={Boolean(busy)} onChange={event => { setSlippage(Number(event.currentTarget.value)); invalidate(); }}>
            <option value={25}>0.25%</option>
            <option value={50}>0.5%</option>
            <option value={100}>1%</option>
          </select>
        </div>
      </header>}
      {configError ? <p className="trade-empty" role="status">Trade routes unavailable. <button className="trade-glass-control" type="button" onClick={() => {
        setConfigError(false); setLoadAttempt(attempt => attempt + 1);
      }}>Retry</button></p> : !route && defaultRoute ? <div className="trade-unavailable">
        <h2>This swap route is unavailable.</h2>
        <button className="trade-action trade-primary" type="button" onClick={() => {
          focusAfterRecovery.current = true;
          selectRoute(defaultRoute.id);
        }}>Open {defaultRoute.input.symbol} → {defaultRoute.output.symbol}{defaultRoute.testnet && " test swap"}</button>
      </div> : !route && <p className="trade-empty" role="status">No swap routes are configured.</p>}
      {config && <p className="trade-empty">Swaps use Sepolia test funds. <a href="/trade/NVDA">Paper trade NVDA</a></p>}
      {route && config && <form onSubmit={event => { event.preventDefault(); if (!quote || expired) void requestQuote(); }}>
        <div className="trade-amounts">
          <div className="trade-amount-panel trade-sell">
            <div className="trade-amount-label">
              <label htmlFor="trade-swap-amount">Sell</label>
              {maximum && <span id="trade-onchain-cap">
                Limit {formatAmount(maximum, route.input)}
              </span>}
            </div>
            <div className="trade-input">
              <input ref={amountField} id="trade-swap-amount" inputMode="decimal" autoComplete="off" value={amount} placeholder="0.00"
                aria-describedby={exceedsMaximum ? "trade-limit-error" : maximum ? "trade-onchain-cap" : undefined}
                aria-invalid={exceedsMaximum} disabled={Boolean(busy)}
                onChange={event => { setAmount(event.currentTarget.value); setNotice(null); invalidate(); }}/>
              <TradeAssetPicker side="input" selected={route} routes={config.routes} disabled={Boolean(busy)} onSelect={selectRoute}/>
            </div>
            {exceedsMaximum && maximum && <p id="trade-limit-error" className="trade-input-meta down" role="status">
              Enter {formatAmount(maximum, route.input)} or less.
            </p>}
          </div>
          <div className="trade-direction">
            {reverse ? <button className="glass-control" type="button" aria-label="Reverse swap"
              title="Reverse swap" disabled={Boolean(busy)} onClick={() => selectRoute(reverse.id)}>
              <DirectionMark reversible/>
            </button> : <span aria-hidden="true"><DirectionMark/></span>}
          </div>
          <div className="trade-amount-panel trade-buy">
            <div className="trade-amount-label">
              <label htmlFor="trade-buy-amount">Buy</label>
              {quote && !expired && <span>Estimated</span>}
            </div>
            <div className="trade-input">
              <output id="trade-buy-amount" htmlFor="trade-swap-amount" data-unquoted={!quote || expired}>
                {quote && !expired ? formatAmount(quote.expectedOut, route.output, false) : "—"}
              </output>
              <TradeAssetPicker side="output" selected={route} routes={config.routes} disabled={Boolean(busy)} onSelect={selectRoute}/>
            </div>
          </div>
        </div>
        {(!quote || expired) && <button className="trade-action trade-primary" type="submit"
          disabled={!quoteReady || Boolean(busy) || awaitingReceipt}>
          {busy === "quote" ? "Getting quote…" : expired ? "Refresh quote" : !amountIn ? "Enter an amount" : "Get quote"}
        </button>}
      </form>}
      {notice && <p role="status" className="trade-notice">{notice}</p>}
      {route && quote && (!prepared || expired) && <div className="trade-preview trade-surface">
        <h3 ref={reviewHeading} tabIndex={-1}>{expired ? "Expired quote" : "Quote"}</h3>
        <dl className="trade-facts">
          <div><dt>Slippage tolerance</dt><dd>{quote.slippageBps / 100}%</dd></div>
          <div><dt>Minimum received</dt><dd>{formatAmount(quote.minimumOut, route.output)}</dd></div>
          <div><dt>Quote source</dt><dd><a href={quote.quoteSource.sourceUrl} target="_blank" rel="noreferrer">{quote.quoteSource.provider} ↗</a></dd></div>
          <div><dt>Expires</dt><dd><time dateTime={new Date(quote.expiresAt).toISOString()}>{time.format(quote.expiresAt)}</time></dd></div>
        </dl>
        {!prepared && !expired && network && (accountIsReady ?
          <button className="trade-action trade-primary" type="button" onClick={() => void prepare()}
            disabled={Boolean(busy) || awaitingReceipt}>{busy === "prepare" ? "Preparing and simulating…" : "Review swap"}</button> :
          account && currentConnection?.wallet.switchNetwork ?
            <button className="trade-action trade-primary" type="button" disabled={Boolean(busy)}
              onClick={() => void switchNetwork()}>{busy === "network" ? "Switching network…" : "Switch network"}</button> :
            <button className="trade-action trade-primary" type="button" disabled={Boolean(busy)}
              onClick={event => openWallet(network.chain, event.currentTarget, evmChain)}>Connect wallet</button>)}
      </div>}
      {route && prepared && transaction && !expired && <div className="trade-preview trade-surface">
        <h3 ref={reviewHeading} tabIndex={-1}>Review transaction</h3>
        <dl className="trade-facts">
          <div><dt>Simulation</dt><dd>{prepared.simulation?.state === "passed" ? "Passed" : "Unavailable or failed"}</dd></div>
          <div><dt>Recipient</dt><dd><code>{prepared.recipient ?? account}</code></dd></div>
          <div><dt>Minimum received</dt><dd>{formatAmount(prepared.minimumOut, route.output)}</dd></div>
          <div><dt>Slippage tolerance</dt><dd>{prepared.slippageBps / 100}%</dd></div>
          <div><dt>Expires</dt><dd><time dateTime={new Date(prepared.expiresAt).toISOString()}>{time.format(prepared.expiresAt)}</time></dd></div>
          <div><dt>Quote source</dt><dd><a href={prepared.quoteSource.sourceUrl} target="_blank" rel="noreferrer">{prepared.quoteSource.provider} ↗</a></dd></div>
          <div><dt>Network fee</dt><dd>Shown in your wallet</dd></div>
        </dl>
        {(transaction.kind === "evm" || Boolean(prepared.programs?.length)) && <details className="trade-transaction-details">
          <summary>{transaction.kind === "evm" ? "Router" : "Programs"}</summary>
          {transaction.kind === "evm" ? <code>{transaction.to}</code> :
            prepared.programs?.map(program => <code key={program}>{program}</code>)}
        </details>}
        <button className="trade-action trade-primary" type="button" onClick={() => void send()}
          disabled={!freshPrepared || prepared.simulation?.state !== "passed" || !accountIsReady || Boolean(busy) || awaitingReceipt}>Send to wallet</button>
      </div>}
    </section>}
    {route?.testnet && <a className="trade-test-faucet" href="https://ethereum.org/developers/docs/networks/#sepolia" target="_blank" rel="noreferrer">Get test ETH ↗</a>}
    {(submission || busy === "wallet") &&
    <section className="trade-surface" aria-labelledby="trade-receipt-title">
      <header className="section-head trade-section-head"><h2 id="trade-receipt-title">Receipt</h2></header>
      <div className="trade-wallet-panel" role="status">
        {busy === "wallet" ? <p>Waiting for your wallet…</p> : submission ? <>
          <strong>{receiptLabel(receipt, retrying)}</strong>
          <code className="trade-tx-id">{submission.txId}</code>
          {recordedAmount && <p>Received {recordedAmount}</p>}
          {receipt?.reason && <p className="muted">{receipt.reason.replaceAll("_", " ")}</p>}
          {receipt?.sourceUrl && /^https:\/\//.test(receipt.sourceUrl) &&
            <a href={receipt.sourceUrl} target="_blank" rel="noreferrer">View transaction ↗</a>}
        </> : null}
      </div>
    </section>}
  </div>;
}
