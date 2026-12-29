import { useEffect, useRef, useState } from "react";
import { sameWalletAccount, watchWalletChoices } from "./trade-wallets.js";
import type { WalletChoice, WalletNetwork, WalletSession, WalletTransaction } from "./trade-wallets.js";

import { ethereumMainnetId, solanaMainnetId } from "../onchain/network-ids.js";
const endpoint = "/api/trade/onchain";
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" });

type Asset = { symbol: string; decimals: number };
type Route = { id: string; chain: string; input: Asset; output: Asset; venue?: string; maxAmountIn?: string };
type Config = { routes: Route[]; walletConnectProjectId: string | null };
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
type Connection = { wallet: WalletSession; chain: string; account: string | null; networkReady: boolean };
type Submission = { intentId: string; txId: string; account: string; route: Route };

function networkFor(chain: string | undefined): WalletNetwork | null {
  if (chain === ethereumMainnetId) return { chain: "ethereum", chainId: 1 };
  if (chain === solanaMainnetId) return { chain: "solana", cluster: "solana:mainnet" };
  return null;
}

function chainLabel(chain: string | undefined) {
  return chain === ethereumMainnetId ? "Ethereum" : chain === solanaMainnetId ? "Solana" : "Unavailable";
}

function parseAmount(value: string, decimals: number) {
  const match = /^(\d{1,24})(?:\.(\d*))?$/.exec(value.trim());
  if (!match || (match[2]?.length ?? 0) > decimals) return null;
  const units = BigInt(match[1] + (match[2] ?? "").padEnd(decimals, "0"));
  return units > 0n ? units.toString() : null;
}

function formatAmount(value: string, asset: Asset) {
  const digits = value.padStart(asset.decimals + 1, "0");
  const whole = asset.decimals ? digits.slice(0, -asset.decimals) : digits;
  const fraction = asset.decimals ? digits.slice(-asset.decimals).replace(/0+$/, "") : "";
  return whole + (fraction ? "." + fraction : "") + " " + asset.symbol;
}

function walletDeclined(error: unknown) {
  const code = (error as { code?: number })?.code;
  return code === 4001 || code === 5000 || code === 5001;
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

function PairingDialog({ pairing, cancel }: { pairing: { uri: string | null }; cancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [image, setImage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    if (pairing.uri) void import("qrcode").then(code => code.toDataURL(pairing.uri!, { width: 224, margin: 2 }))
      .then(qr => { if (active) setImage(qr); }).catch(() => {});
    return () => { active = false; };
  }, [pairing.uri]);
  return <dialog ref={dialog} className="trade-pairing" aria-labelledby="trade-pairing-heading" onCancel={event => { event.preventDefault(); cancel(); }}>
    <h3 id="trade-pairing-heading">WalletConnect</h3>
    <p>{pairing.uri ? "Scan with your wallet or copy the pairing link." : "Starting wallet pairing…"}</p>
    {image && <img src={image} alt="WalletConnect pairing QR code" width={224} height={224}/>}
    <div className="trade-connection">
      {pairing.uri && <button type="button" onClick={() => void navigator.clipboard.writeText(pairing.uri!)
        .then(() => setCopied(true)).catch(() => setCopied(false))}>{copied ? "Pairing link copied" : "Copy pairing link"}</button>}
      <button type="button" onClick={cancel}>Cancel pairing</button>
    </div>
  </dialog>;
}

export function PaperWallet({ chainId }: { chainId: number }) {
  const [choices, setChoices] = useState<WalletChoice[]>([]);
  const [picked, setPicked] = useState("");
  const [wallet, setWallet] = useState<WalletSession | null>(null);
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<WalletSession["snapshot"]>> | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState(false);
  const ethereum = choices.filter(choice => choice.chain === "ethereum");
  const selected = ethereum.find(choice => choice.id === picked) ?? ethereum[0];

  useEffect(() => watchWalletChoices(setChoices), []);
  useEffect(() => {
    if (!wallet) return;
    let active = true;
    let revision = 0;
    const refresh = () => {
      const current = ++revision;
      void wallet.snapshot().then(value => {
        if (active && current === revision) setSnapshot(value);
      }).catch(() => { if (active && current === revision) setSnapshot(null); });
    };
    const stop = wallet.onChange(refresh);
    refresh();
    return () => { active = false; stop(); };
  }, [wallet]);

  async function connect() {
    if (!selected || connecting) return;
    setConnecting(true);
    setError(false);
    try {
      const session = await selected.connect({ chain: "ethereum", chainId });
      const state = await session.snapshot();
      if (!state.account) throw new Error("No wallet account");
      setWallet(session);
      setSnapshot(state);
    } catch { setError(true); }
    finally { setConnecting(false); }
  }

  return <section className="trade-connection" aria-label="Watch-only wallet">
    {wallet && snapshot?.account ? <>
      <span className="trade-connection-account"><strong>{wallet.name} · Watch-only</strong>
        <code>{snapshot.account}</code><span className="muted">{snapshot.networkReady ? `Robinhood Chain · ${chainId}` : `Select Robinhood Chain · ${chainId} in your wallet`}</span></span>
      <button type="button" onClick={() => { setWallet(null); setSnapshot(null); setError(false); }}>Disconnect wallet</button>
    </> : <>
      {ethereum.length > 1 && <select aria-label="Ethereum wallet" disabled={connecting} value={selected?.id ?? ""}
        onChange={event => setPicked(event.currentTarget.value)}>{ethereum.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}</select>}
      <button type="button" disabled={connecting || !selected} onClick={() => void connect()}>{connecting ? "Connecting…" : "Connect wallet"}</button>
    </>}
    {error && <p role="status" className="muted">Couldn’t connect the watch-only wallet.</p>}
  </section>;
}

export function TradeWallet() {
  const [config, setConfig] = useState<Config | null>(null);
  const [configError, setConfigError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [wallets, setWallets] = useState<WalletChoice[]>([]);
  const [picked, setPicked] = useState("");
  const [routeId, setRouteId] = useState("");
  const [connection, setConnection] = useState<Connection | null>(null);
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState(50);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [pairing, setPairing] = useState<{ uri: string | null } | null>(null);
  const pairingController = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<"connect" | "network" | "quote" | "prepare" | "wallet" | null>(null);
  const busyRef = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const generation = useRef(0);
  const route = config?.routes.find(item => item.id === routeId) ?? config?.routes[0];
  const network = networkFor(route?.chain);
  const connectedWallet = connection?.wallet;
  const connectedChain = connection?.chain;
  const currentConnection = connection?.chain === route?.chain ? connection : null;
  const account = currentConnection?.account ?? null;
  const amountIn = route ? parseAmount(amount, route.input.decimals) : null;
  const maximum = route?.maxAmountIn && /^\d+$/.test(route.maxAmountIn) ? route.maxAmountIn : null;
  const exceedsMaximum = amountIn != null && maximum != null && BigInt(amountIn) > BigInt(maximum);
  const walletChoices = wallets.filter(wallet => wallet.chain === network?.chain);
  const selectedWallet = walletChoices.find(wallet => wallet.id === picked) ?? walletChoices[0];
  const accountIsReady = Boolean(account && currentConnection?.networkReady);
  const expired = quote != null && now >= quote.expiresAt;
  const submission = submissions.find(item => item.route.chain === route?.chain && network && sameWalletAccount(network, account, item.account)) ?? null;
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

  useEffect(() => watchWalletChoices(setWallets), []);
  useEffect(() => () => pairingController.current?.abort(), []);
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

  useEffect(() => {
    if (!connectedWallet || !connectedChain) return;
    let alive = true;
    let refresh = 0;
    function update(invalidateQuote: boolean) {
      const request = ++refresh;
      if (invalidateQuote) {
        invalidate();
        setConnection(current => current && current.wallet === connectedWallet ? { ...current, account: null, networkReady: false } : current);
        setNotice("Wallet changed. Request a fresh quote before sending.");
      }
      void connectedWallet!.snapshot().then(snapshot => {
        if (alive && request === refresh) setConnection(current => current && current.wallet === connectedWallet
          ? { ...current, ...snapshot } : current);
      }).catch(() => {
        if (alive && request === refresh) setConnection(current => current && current.wallet === connectedWallet
          ? { ...current, account: null, networkReady: false } : current);
      });
    }
    const off = connectedWallet.onChange(() => update(true));
    update(false);
    return () => { alive = false; off(); };
  }, [connectedWallet, connectedChain]);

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

  async function connect(remote: boolean) {
    if (!network || !route || !begin("connect")) return;
    const revision = generation.current;
    const controller = new AbortController();
    try {
      let wallet: WalletSession | undefined;
      if (remote && config?.walletConnectProjectId) {
        pairingController.current = controller;
        setPairing({ uri: null });
        wallet = await (await import("./trade-walletconnect.js")).connectWalletConnect(config.walletConnectProjectId, network,
          uri => setPairing({ uri }), controller.signal);
      } else wallet = await selectedWallet?.connect(network);
      if (!wallet) return;
      const snapshot = await wallet.snapshot();
      if (revision !== generation.current) { await wallet.disconnect(); return; }
      if (!snapshot.account) { await wallet.disconnect(); throw new Error("No matching wallet account."); }
      invalidate();
      setConnection({ wallet, ...snapshot, chain: route.chain });
    } catch (error) {
      setNotice(controller.signal.aborted ? "Wallet pairing cancelled." : walletDeclined(error) ? "Wallet connection was declined."
        : "Couldn’t connect a wallet for this network.");
    } finally { pairingController.current = null; setPairing(null); finish(); }
  }

  async function disconnect() {
    if (!currentConnection) return;
    invalidate();
    setNotice(null);
    setConnection(null);
    await currentConnection.wallet.disconnect().catch(() => {});
  }

  async function switchNetwork() {
    if (!currentConnection?.wallet.switchNetwork || !begin("network")) return;
    invalidate();
    try {
      await currentConnection.wallet.switchNetwork();
      const snapshot = await currentConnection.wallet.snapshot();
      setConnection(current => current?.wallet === currentConnection.wallet ? { ...current, ...snapshot } : current);
    } catch (error) {
      setNotice(walletDeclined(error) ? "Network switch was declined." : "Switch networks in your wallet and reconnect.");
    } finally { finish(); }
  }

  function selectRoute(id: string) {
    invalidate();
    setNotice(null);
    if (connectedChain !== config?.routes.find(item => item.id === id)?.chain) {
      if (connectedWallet) void connectedWallet.disconnect().catch(() => {});
      setConnection(null);
      setPicked("");
    }
    setRouteId(id);
    setAmount("");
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
      if (!matchesQuote(result) || BigInt(result.minimumOut) < BigInt(quote.minimumOut) || !result.transaction) throw new Error("The prepared swap no longer matches your quote.");
      setPrepared(result);
    } catch (error) {
      if (revision === generation.current) setNotice((error as Error).message);
    } finally { finish(); }
  }

  async function send() {
    if (!route || !currentConnection || !account || !prepared || !accountIsReady ||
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
  const pageTitle = "Onchain swap";

  return <div className="trade-workbench trade-onchain">
    <section className="trade-context" aria-labelledby="trade-onchain-heading">
      <div className="trade-context-heading"><h2 id="trade-onchain-heading">{pageTitle}</h2><span className="trade-live-label">Live networks</span></div>
      <p className="trade-chain muted">{route ? [chainLabel(route.chain), route.venue, "Exact input"].filter(Boolean).join(" · ") : "Same-chain exact input"}</p>
      {configError ? <p role="status">Trade routes unavailable. <button type="button" onClick={() => { setConfigError(false); setLoadAttempt(attempt => attempt + 1); }}>Retry</button></p> :
        !config ? <p className="trade-chain muted" role="status">Loading trade routes…</p> : !route ?
          <p className="trade-chain muted" role="status">No onchain routes are configured.</p> : null}
    </section>
    {route && <section className="trade-ticket" aria-label="Swap ticket">
      <div className="trade-section-head"><h3>Order</h3>
        <select aria-label="Onchain trade route" value={route.id} disabled={Boolean(busy)} onChange={event => selectRoute(event.currentTarget.value)}>
          {config?.routes.map(item => <option key={item.id} value={item.id}>{item.input.symbol} → {item.output.symbol} · {chainLabel(item.chain)}</option>)}
        </select>
      </div>
      <form onSubmit={event => { event.preventDefault(); void requestQuote(); }}>
        <label htmlFor="trade-swap-amount">Pay</label>
        <div className="trade-input"><input id="trade-swap-amount" inputMode="decimal" autoComplete="off" value={amount} placeholder="0"
          aria-describedby={maximum ? "trade-onchain-cap" : undefined} aria-invalid={exceedsMaximum}
          disabled={Boolean(busy)} onChange={event => { setAmount(event.currentTarget.value); invalidate(); }}/><span>{route.input.symbol}</span></div>
        {maximum && <p id="trade-onchain-cap" className={`trade-input-meta ${exceedsMaximum ? "down" : "muted"}`}>
          {exceedsMaximum ? "Amount exceeds route maximum of " : "Route maximum "}{formatAmount(maximum, route.input)}</p>}
        <div className="trade-slippage">
          <label htmlFor="trade-swap-slippage">Slippage tolerance</label>
          <select id="trade-swap-slippage" value={slippage} disabled={Boolean(busy)} onChange={event => { setSlippage(Number(event.currentTarget.value)); invalidate(); }}>
            <option value={25}>0.25%</option><option value={50}>0.5%</option><option value={100}>1%</option>
          </select>
        </div>
        <button className="trade-action" type="submit" disabled={!amountIn || exceedsMaximum || !network || Boolean(busy) || awaitingReceipt}>
          {busy === "quote" ? "Getting quote…" : "Get quote"}</button>
      </form>
      {notice && <p role="status" className="trade-notice">{notice}</p>}
      {quote && <div className="trade-preview">
        <h3>{expired ? "Expired quote" : "Quote"}</h3>
        <dl className="trade-facts">
          <div><dt>Expected output</dt><dd>{formatAmount(quote.expectedOut, route.output)}</dd></div>
          <div><dt>Minimum received</dt><dd>{formatAmount(quote.minimumOut, route.output)}</dd></div>
          <div><dt>Quote source</dt><dd><a href={quote.quoteSource.sourceUrl} target="_blank" rel="noreferrer">{quote.quoteSource.provider} ↗</a></dd></div>
          <div><dt>Expires</dt><dd><time dateTime={new Date(quote.expiresAt).toISOString()}>{time.format(quote.expiresAt)}</time></dd></div>
        </dl>
        {!prepared && <button className="trade-action" type="button" onClick={() => void prepare()}
          disabled={expired || !accountIsReady || Boolean(busy) || awaitingReceipt}>
          {busy === "prepare" ? "Preparing and simulating…" : "Review swap"}</button>}
        {!accountIsReady && !expired && <p className="trade-estimate-note muted">Connect a wallet on {chainLabel(route.chain)} to prepare this swap.</p>}
      </div>}
      {prepared && transaction && <div className="trade-preview">
        <h3>Review transaction</h3>
        <dl className="trade-facts">
          <div><dt>Simulation</dt><dd>{prepared.simulation?.state === "passed" ? "Passed" : "Unavailable or failed"}</dd></div>
          <div><dt>Recipient</dt><dd><code>{prepared.recipient ?? account}</code></dd></div>
          <div><dt>Minimum received</dt><dd>{formatAmount(prepared.minimumOut, route.output)}</dd></div>
          {transaction.kind === "evm" ? <div><dt>Router</dt><dd><code>{transaction.to}</code></dd></div> :
            <div><dt>Programs</dt><dd>{prepared.programs?.length ? prepared.programs.map(program => <code key={program}>{program}<br/></code>) : "See your wallet preview"}</dd></div>}
        </dl>
        <button className="trade-action trade-confirm" type="button" onClick={() => void send()}
          disabled={!freshPrepared || prepared.simulation?.state !== "passed" || !accountIsReady || Boolean(busy) || awaitingReceipt}>Send to wallet</button>
      </div>}
    </section>}
    {route && <section className="trade-positions" aria-label="Wallet and receipt">
      <div className="trade-section-head"><h3>Wallet</h3></div>
      <div className="trade-wallet-panel">
        {currentConnection ? <>
          <span className="trade-connection-account"><strong>{currentConnection.wallet.name}</strong>
            {currentConnection.account && <code>{currentConnection.account}</code>}
            <small>{accountIsReady ? chainLabel(route.chain) : "Connect an account on " + chainLabel(route.chain)}</small>
          </span>
          <div className="trade-connection">
            {!currentConnection.networkReady && currentConnection.wallet.switchNetwork && <button type="button" disabled={Boolean(busy)}
              onClick={() => void switchNetwork()}>Switch wallet network</button>}
            <button type="button" disabled={busy === "connect"} onClick={() => void disconnect()}>Disconnect wallet</button>
          </div>
        </> : <>
          <div className="trade-connection">
            {walletChoices.length > 0 && <>
              <select aria-label="Detected wallet" value={selectedWallet?.id} disabled={Boolean(busy)} onChange={event => setPicked(event.currentTarget.value)}>
                {walletChoices.map(wallet => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}
              </select>
              <button type="button" disabled={Boolean(busy)} onClick={() => void connect(false)}>{busy === "connect" ? "Connecting…" : "Connect wallet"}</button>
            </>}
            {config?.walletConnectProjectId && <button type="button" disabled={Boolean(busy)} onClick={() => void connect(true)}>WalletConnect</button>}
          </div>
          {!walletChoices.length && <p className="muted">Open Trade in a compatible browser or wallet browser to connect {chainLabel(route.chain)}.</p>}
          {!config?.walletConnectProjectId && <small>WalletConnect QR pairing is unavailable.</small>}
        </>}
      </div>
      <div className="trade-section-head trade-activity-head"><h3>Receipt</h3></div>
      <div className="trade-wallet-panel" role="status">
        {busy === "wallet" ? <p>Waiting for your wallet…</p> : submission ? <>
          <strong>{receiptLabel(receipt, retrying)}</strong>
          <code className="trade-tx-id">{submission.txId}</code>
          {recordedAmount && <p>Received {recordedAmount}</p>}
          {receipt?.reason && <p className="muted">{receipt.reason.replaceAll("_", " ")}</p>}
          {receipt?.sourceUrl && /^https:\/\//.test(receipt.sourceUrl) &&
            <a href={receipt.sourceUrl} target="_blank" rel="noreferrer">View transaction ↗</a>}
        </> : <p className="muted">Submitted swaps appear here for the connected wallet.</p>}
      </div>
    </section>}
    {pairing && <PairingDialog pairing={pairing} cancel={() => { pairingController.current?.abort(); setPairing(null); }}/>}
  </div>;
}
