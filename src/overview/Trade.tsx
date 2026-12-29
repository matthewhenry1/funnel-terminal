import { useCallback, useEffect, useRef, useState } from "react";
import { InstrumentTitle } from "./MarketCard.js";
import {
  advancePaperClock, createPaperStore, discardPaperQuote, formatPaperAmount,
  PAPER_CLOCK_START, PAPER_ERRORS, PAPER_PAIR, PAPER_STORE_KEY,
  parsePaperAmount, quoteSwap, reviewChainSwap, setPaperScenario, submitPaperSwap,
} from "../trade/paper.js";
import type { Asset, Direction, PaperAmount, PaperLedger, PaperQuote, PaperReceipt, RejectCode, Scenario } from "../trade/paper.js";
import type { ExecutionPositions, ExecutionQuoteResult, ExecutionReceipt, ExecutionSubmitResult } from "../trade/execution-contract.js";
import { fixtureTicker, stockTokenPair, stockTokenPairs } from "../market/venue-markets.js";
import type { StockTokenPair } from "../market/venue-markets.js";
import { equitySessionCloseTime } from "../market/us-equity-sessions.js";
import { PaperWallet, TradeWallet } from "./TradeWallet.js";
import "./trade.css";

type Underlying = {
  name: string;
  value: number | null;
  source?: string;
  observation: { source: string; observedAt: number | null; freshness: string; isStale: boolean } | null;
};

const utcStamp = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
const utcClock = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const nyClock = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });
const nyDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function show(value: PaperAmount, onchain = false) {
  const precision = onchain ? stockTokenPair(value.asset)?.decimals : undefined;
  return formatPaperAmount(value.units, value.asset, value.asset === "USDG" ? 2 : 0, precision) + " " + value.asset;
}
const stamp = (at: number) => `${utcStamp.format(at)} UTC`;
const clock = (at: number) => `${utcClock.format(at)} UTC`;

function sessionLabel(at: number) {
  const close = equitySessionCloseTime(nyDate.format(at));
  const time = nyClock.format(at);
  return close && time >= "09:30" && time < close ? "Regular session" : "Outside regular session";
}

function QuoteRows({ quote }: { quote: PaperQuote }) {
  const onchain = quote.source === "robinhood_chain";
  const token = quote.direction === "buy" ? quote.output.asset : quote.input.asset;
  const feePpm = quote.feePpm ?? stockTokenPair(token)?.feePpm;
  return <dl className="trade-facts">
    <div><dt>You pay</dt><dd>{show(quote.input, onchain)}</dd></div>
    <div><dt>Expected output</dt><dd>{show(quote.output, onchain)}</dd></div>
    <div><dt>Minimum output</dt><dd>{show(quote.minimumOutput, onchain)}</dd></div>
    <div><dt>Venue fee</dt><dd>{onchain && feePpm !== undefined ? feePpm / 10_000 + "% pool fee, included" : show(quote.fee, onchain)}</dd></div>
    <div><dt>Network cost</dt><dd>{onchain ? "Excluded from simulated fills" : show(quote.networkFee)}</dd></div>
    {quote.gasUnits != null && <div><dt>Quoter gas units</dt><dd>{quote.gasUnits.toLocaleString()}</dd></div>}
    {quote.impactBps != null && <div><dt>Price impact</dt><dd>{(quote.impactBps / 100).toFixed(2)}%</dd></div>}
    <div><dt>Venue</dt><dd>{quote.venue}</dd></div>
    {quote.block && <div><dt>Quoted block</dt><dd><a href={"https://robinhoodchain.blockscout.com/block/" + quote.block.hash}>
      {quote.block.number} · {stamp(quote.block.at)}
    </a></dd></div>}
    <div><dt>Expires</dt><dd>{clock(quote.expiresAt)}</dd></div>
    {quote.exit && quote.roundTripCost && <>
      <div><dt>Exit preview</dt><dd>{show(quote.exit.output, onchain)}</dd></div>
      <div><dt>Round-trip cost</dt><dd>≈ {show(quote.roundTripCost, onchain)}</dd></div>
    </>}
  </dl>;
}

function Receipt({ receipt }: { receipt: PaperReceipt | ExecutionReceipt }) {
  const { quote } = receipt;
  const evidence = "evidence" in receipt ? receipt.evidence : null;
  const title = receipt.state === "filled" ? (receipt.direction === "buy" ? "Paper buy" : "Paper sell")
    : receipt.stage === "preview" ? "Preview rejected" : "Simulated trade rejected";
  return <details className="trade-receipt">
    <summary>
      <span><strong>{title}</strong><span className="muted">{stamp(receipt.recordedAt)}</span></span>
      {receipt.state === "filled" && quote ? <span>{show(quote.output, quote.source === "robinhood_chain")}</span> : <span className="muted">Rejected</span>}
    </summary>
    <div className="trade-receipt-body">
      {receipt.reason && <p>{PAPER_ERRORS[receipt.reason]}</p>}
      {quote && <QuoteRows quote={quote}/>}
      <dl className="trade-facts">
        <div><dt>Intent</dt><dd><code>{receipt.id}</code></dd></div>
        {receipt.quoteId && <div><dt>Preview</dt><dd><code>{receipt.quoteId}</code></dd></div>}
        {evidence && <>
          <div><dt>Run</dt><dd><code>{evidence.runId}</code></dd></div>
          <div><dt>Research event</dt><dd><code>{evidence.eventId}</code> · Cursor {evidence.cursor}</dd></div>
          <div><dt>Decision</dt><dd><code>{evidence.decisionId}</code></dd></div>
          <div><dt>Strategy</dt><dd>{evidence.strategyVersion} · {stamp(evidence.evidenceAt)}</dd></div>
        </>}
        {receipt.balancesAfter && <div><dt>USDG balance after</dt>
          <dd>{show({ units: receipt.balancesAfter.USDG, asset: "USDG" })}</dd></div>}
      </dl>
    </div>
  </details>;
}

type TradeProps = {
  market: StockTokenPair; fixture: boolean; underlying?: Underlying; openUnderlying: () => void;
  selectPair: (ticker: string, fixture?: boolean) => void;
};

const executionErrors = {
  ...PAPER_ERRORS,
  not_found: "This paper trade is unavailable for the linked account.",
  invalid_request: "The paper request is invalid.",
  unauthorized: "The paper account credential was rejected.",
  executor_unavailable: "The shared paper service is unavailable.",
};

async function paperCall<Result extends ExecutionPositions | ExecutionQuoteResult | ExecutionSubmitResult>(
  token: string, operation: string, args: object, signal?: AbortSignal,
): Promise<Result> {
  const timeout = AbortSignal.timeout(25_000);
  const response = await fetch("/api/trade/paper", {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    body: JSON.stringify({ operation, args }), signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  return response.json() as Promise<Result>;
}

export function Trade(props: TradeProps) {
  const [mode, setMode] = useState<"paper" | "onchain">("paper");
  const [openedOnchain, setOpenedOnchain] = useState(false);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [sharedBusy, setSharedBusy] = useState(false);
  const [showLink, setShowLink] = useState(false);
  useEffect(() => setMode("paper"), [props.market.ticker, props.fixture]);

  async function link(token: string) {
    setLinking(true);
    setLinkError(null);
    try {
      const result = await paperCall<ExecutionPositions>(token, "get_positions", {
        ticker: props.market.ticker, mode: props.fixture ? "fixture" : "observed",
      });
      if (result.error) setLinkError(executionErrors[result.error]);
      else if (result.balances) { setAccessToken(token); setShowLink(false); }
      else setLinkError(executionErrors.executor_unavailable);
    } catch {
      setLinkError(executionErrors.executor_unavailable);
    } finally {
      setLinking(false);
    }
  }

  const connections = <div className="trade-connections">
    <PaperWallet chainId={props.market.chainId}/>
    <section className="trade-connection" aria-label="Paper account">
      {accessToken ? <button type="button" disabled={sharedBusy} onClick={() => setAccessToken(null)}>Unlink paper account</button>
        : <button type="button" aria-expanded={showLink} disabled={linking || sharedBusy} onClick={() => { setShowLink(!showLink); setLinkError(null); }}>Link paper account</button>}
      {!accessToken && showLink && <form className="trade-link-form" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const token = String(new FormData(form).get("paper-token") ?? "").trim();
        form.reset();
        void link(token);
      }}>
        <label>Paper account token <input type="password" name="paper-token" required autoComplete="off" minLength={32} maxLength={128} disabled={linking}/></label>
        <button type="submit" disabled={linking || sharedBusy}>{linking ? "Linking…" : "Link"}</button>
      </form>}
      {linkError && <p role="status" className="down">{linkError}</p>}
    </section>
  </div>;
  return <main className="workspace trade-workspace" aria-label="Trade">
    <nav className="trade-mode" aria-label="Trade mode">
      <div className="trade-directions">
        <button type="button" aria-pressed={mode === "paper"} onClick={() => setMode("paper")}>Paper</button>
        <button type="button" aria-pressed={mode === "onchain"} onClick={() => { setMode("onchain"); setOpenedOnchain(true); }}>Onchain</button>
      </div>
    </nav>
    <div hidden={mode !== "paper"}>
      {connections}
      <TradeTicket key={`${props.market.ticker}:${props.fixture}:${Boolean(accessToken)}`} {...props}
        accessToken={accessToken} linking={linking} setSharedBusy={setSharedBusy}/>
    </div>
    {openedOnchain && <div hidden={mode !== "onchain"}><TradeWallet/></div>}
  </main>;
}

function TradeTicket({ market, fixture, underlying, openUnderlying, selectPair, accessToken, linking, setSharedBusy }: TradeProps & {
  accessToken: string | null; linking: boolean; setSharedBusy: (busy: boolean) => void;
}) {
  const { ticker } = market;
  const onchain = !fixture;
  const pair = onchain ? market : PAPER_PAIR;
  const ledgerKey = onchain ? market.ledgerKey : PAPER_STORE_KEY;
  const tokenDecimals = onchain ? market.decimals : undefined;
  const [side, setSide] = useState<Direction>("buy");
  const [input, setInput] = useState("100");
  const [browserLedger, setBrowserLedger] = useState<PaperLedger | null>(() => {
    try { return createPaperStore(window.localStorage, ledgerKey).read(); } catch { return null; }
  });
  const [sharedPositions, setSharedPositions] = useState<ExecutionPositions | null>(null);
  const [sharedQuote, setSharedQuote] = useState<PaperQuote | null>(null);
  const [uncertainSubmission, setUncertainSubmission] = useState(false);
  const [wallTime, setWallTime] = useState(Date.now);
  const [quoting, setQuoting] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const amountField = useRef<HTMLInputElement>(null);
  const positionsRequest = useRef(0);
  const mode = onchain ? "observed" : "fixture";

  const refreshPositions = useCallback(async (signal?: AbortSignal) => {
    if (!accessToken) return;
    const requestId = ++positionsRequest.current;
    try {
      const result = await paperCall<ExecutionPositions>(accessToken, "get_positions", { ticker, mode }, signal);
      if (signal?.aborted || requestId !== positionsRequest.current) return;
      if (result.error) setNotice({ text: executionErrors[result.error], error: true });
      else setSharedPositions(result);
    } catch {
      if (!signal?.aborted && requestId === positionsRequest.current) setNotice({ text: executionErrors.executor_unavailable, error: true });
    }
  }, [accessToken, ticker, mode]);

  useEffect(() => {
    if (!accessToken) return;
    const controller = new AbortController();
    void refreshPositions(controller.signal);
    return () => controller.abort();
  }, [accessToken, refreshPositions]);

  const ledger = accessToken ? sharedPositions?.balances && {
    balances: sharedPositions.balances, activity: sharedPositions.activity, now: wallTime, scenario: "normal" as const,
  } : browserLedger;

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== ledgerKey && event.key !== null) return;
      try {
        setBrowserLedger(createPaperStore(window.localStorage, ledgerKey).read());
      } catch {
        setBrowserLedger(null);
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [ledgerKey]);

  async function transact<Result extends { ledger: PaperLedger }>(change: (state: PaperLedger) => Result) {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    setSharedBusy(true);
    try {
      const execute = () => createPaperStore(window.localStorage, ledgerKey).transact(change);
      const result = navigator.locks ? await navigator.locks.request(ledgerKey, execute) : execute();
      setBrowserLedger(result.ledger);
      return result;
    } catch {
      setNotice({ text: "Paper storage is unavailable. No change was saved.", error: true });
      return null;
    } finally {
      busy.current = false;
      setPending(false);
      setSharedBusy(false);
    }
  }

  useEffect(() => {
    if ((!onchain && !accessToken) || !reviewId) return;
    setWallTime(Date.now());
    const timer = window.setInterval(() => setWallTime(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [onchain, accessToken, reviewId]);

  const inputAsset: Asset = side === "buy" ? "USDG" : ticker;
  const inputUnits = parsePaperAmount(input, inputAsset, side === "sell" ? tokenDecimals : undefined);
  const candidateQuote = accessToken ? sharedQuote : browserLedger?.activeQuote;
  const quote = candidateQuote?.id === reviewId ? candidateQuote : null;
  const expired = Boolean(quote && ledger && (onchain || accessToken ? wallTime : ledger.now) >= quote.expiresAt);
  const canSubmit = Boolean(quote && (uncertainSubmission || !expired) && quote.direction === side && quote.input.units === inputUnits);

  function revokePreview() {
    if (reviewId !== null && !accessToken) void transact(state => ({ ledger: discardPaperQuote(state, reviewId) }));
    setSharedQuote(null);
    setUncertainSubmission(false);
    setReviewId(null);
  }

  function changeSide(value: Direction) {
    if (value === side) return;
    revokePreview();
    setNotice(null);
    setSide(value);
    setInput(value === "buy" ? "100" : ledger?.balances[ticker] !== "0" ? formatPaperAmount(ledger?.balances[ticker] ?? "0", ticker, 0, tokenDecimals) : "");
  }

  async function preview() {
    setReviewId(null);
    setNotice(null);
    setUncertainSubmission(false);
    if (quoting) return;
    const request = { ticker, direction: side, inputUnits };
    if (accessToken) {
      if (!inputUnits) { setNotice({ text: PAPER_ERRORS.invalid_amount, error: true }); return; }
      setQuoting(true);
      setSharedBusy(true);
      try {
        const result = await paperCall<ExecutionQuoteResult>(accessToken, "quote_swap", { ...request, mode, requestId: crypto.randomUUID() });
        if (result.error) setNotice({ text: executionErrors[result.error], error: true });
        if (result.quote) {
          setSharedQuote(result.quote);
          setWallTime(Date.now());
          setReviewId(result.quote.id);
        }
        if (result.receipt) await refreshPositions();
      } catch {
        setNotice({ text: executionErrors.executor_unavailable, error: true });
      } finally {
        setQuoting(false);
        setSharedBusy(false);
      }
      return;
    }
    if (onchain) {
      setQuoting(true);
      setSharedBusy(true);
      let snapshot: unknown = null;
      let failure: RejectCode = inputUnits ? "service_unavailable" : "invalid_amount";
      try {
        if (inputUnits) {
          const params = new URLSearchParams({ id: ticker, direction: side, inputUnits });
          const response = await fetch("/api/trade/quote?" + params, { signal: AbortSignal.timeout(22_000) });
          const data = await response.json();
          if (response.ok) snapshot = data;
          else if (data.error === "exit_unavailable" || data.error === "invalid_amount") failure = data.error;
        }
      } catch {
        // Record the unavailable route with the other paper attempts.
      } finally {
        setQuoting(false);
        setSharedBusy(false);
      }
      const result = await transact(state => reviewChainSwap(state, snapshot, request, Date.now(), failure));
      if (result?.quote) {
        setWallTime(Date.now());
        setReviewId(result.quote.id);
      }
      if (result?.error) setNotice({ text: result.error === "invalid_amount"
        ? "Enter 1–1,000 USDG or up to 100 " + ticker + " within the supported precision."
        : result.error === "exit_unavailable" ? "A paper buy requires a current exit quote."
        : "The Robinhood Chain quote is unavailable. Try again.", error: true });
      return;
    }
    const result = await transact(state => quoteSwap(state, { pairId: pair.id, ...request }));
    if (!result) return;
    if (result.error) setNotice({ text: PAPER_ERRORS[result.error], error: true });
    if (result.quote) setReviewId(result.quote.id);
  }

  async function submit() {
    if (!quote || !canSubmit) return;
    if (accessToken) {
      if (busy.current) return;
      busy.current = true;
      setPending(true);
      setSharedBusy(true);
      try {
        const result = await paperCall<ExecutionSubmitResult>(accessToken, "submit_paper_swap", {
          quoteId: quote.id, idempotencyKey: "confirm:" + quote.id,
        });
        if (result.error === "executor_unavailable") throw new Error("Paper confirmation did not return a status");
        setUncertainSubmission(false);
        setReviewId(null);
        if (result.error) setNotice({ text: executionErrors[result.error], error: true });
        else if (result.receipt?.quote) setNotice({ text: `Paper ${side} filled. Received ${show(result.receipt.quote.output, onchain)}.`, error: false });
        await refreshPositions();
      } catch {
        setUncertainSubmission(true);
        setNotice({ text: "The confirmation status is unknown. Retry the same confirmation to recover the result.", error: true });
      } finally {
        busy.current = false;
        setSharedBusy(false);
        setPending(false);
      }
      return;
    }
    const result = await transact(state => submitPaperSwap(state, { quoteId: quote.id, idempotencyKey: "confirm:" + quote.id }));
    if (!result) return;
    if (result.error) setNotice({ text: PAPER_ERRORS[result.error as keyof typeof PAPER_ERRORS], error: true });
    else if (result.receipt?.quote)
      setNotice({ text: `Paper ${side} filled. Received ${show(result.receipt.quote.output, onchain)}.`, error: false });
    setReviewId(null);
  }

  const observedAt = underlying?.observation?.observedAt ?? null;
  const actual = underlying?.value != null && observedAt !== null;
  const stockPrice = actual ? underlying.value : onchain ? null : 141.34;
  const stockAt = actual ? observedAt ?? PAPER_CLOCK_START : PAPER_CLOCK_START;
  const stockSource = actual ? underlying.observation?.source ?? underlying.source : onchain ? "Reference unavailable" : "Synthetic reference";
  const estimatedSale = quote?.direction === "sell" && !expired && quote.input.units === ledger?.balances[ticker]
    ? quote.output : null;
  const editingLocked = pending || quoting || uncertainSubmission || linking;

  return <>
    <div className="trade-workbench">
      <section className="trade-context" aria-labelledby="trade-heading">
        <header className="trade-context-heading">
          <InstrumentTitle id={ticker} eyebrow="Robinhood Stock Token" title={pair.symbol} headingId="trade-heading"/>
          <span className="trade-paper-label">{accessToken ? "Shared paper simulation" : "Simulation"}</span>
        </header>
        <p className="trade-chain muted">{pair.chain} · Chain {pair.chainId} · {pair.issuer}</p>
        <label className="trade-pair-select">Pair <select value={fixture ? "fixture" : ticker} disabled={editingLocked}
          onChange={event => {
            const selected = event.currentTarget.value;
            if (selected === "fixture") selectPair(fixtureTicker, true);
            else selectPair(selected);
          }}>
          {Object.values(stockTokenPairs).map(item => <option key={item.id} value={item.ticker}>{item.symbol} · Chain quote</option>)}
          <option value="fixture">{PAPER_PAIR.symbol} · Fixture</option>
        </select></label>
        <div className="trade-reference">
          <div>
            <button className="trade-underlying" type="button" onClick={openUnderlying}>{underlying?.name ?? ticker} in Markets ↗</button>
            {stockPrice != null && <p className="trade-reference-value">{usd.format(stockPrice)} <span className="muted">USD / share</span></p>}
          </div>
          <p className="trade-source muted">
            {stockSource}{actual && underlying?.observation?.isStale ? " · Last known" : ""}<br/>
            {stockPrice != null && <>{stamp(stockAt)} · {actual && underlying?.observation?.freshness === "daily" ? "Reported close" : sessionLabel(stockAt)}</>}
          </p>
        </div>
      </section>

      <section className="trade-ticket" aria-labelledby="trade-ticket-heading">
        <div className="trade-section-head">
          <h2 id="trade-ticket-heading">Swap ticket</h2>
          <div className="trade-directions" role="group" aria-label="Swap direction">
            <button type="button" aria-pressed={side === "buy"} disabled={editingLocked} onClick={() => changeSide("buy")}>Buy</button>
            <button type="button" aria-pressed={side === "sell"} disabled={editingLocked} onClick={() => changeSide("sell")}>Sell</button>
          </div>
        </div>
        <form onSubmit={event => { event.preventDefault(); void preview(); }}>
          <label htmlFor="paper-trade-amount">You pay</label>
          <div className="trade-input">
            <input id="paper-trade-amount" ref={amountField} inputMode="decimal" autoComplete="off" value={input}
              placeholder="0.00" disabled={editingLocked}
              onChange={event => { setInput(event.currentTarget.value); setNotice(null); revokePreview(); }} />
            {side === "sell" && ledger?.balances[ticker] !== "0" && ledger && <button type="button" disabled={editingLocked}
              onClick={() => { revokePreview(); setInput(formatPaperAmount(ledger.balances[ticker], ticker, 0, tokenDecimals)); amountField.current?.focus(); }}>Max</button>}
            <span>{inputAsset}</span>
          </div>
          <p className="trade-input-meta muted">{ledger
            ? `Available ${show({ units: ledger.balances[inputAsset], asset: inputAsset }, onchain)}`
            : accessToken ? "Shared paper balances are unavailable." : "Paper storage is unavailable."}</p>
          <button className="trade-action" type="submit" disabled={!ledger || editingLocked}>{quoting ? "Quoting…" : "Preview swap"}</button>
        </form>

        <div className="trade-notice" aria-live="polite" aria-atomic="true">
          {notice && <p className={notice.error ? "down" : "up"}>{notice.text}</p>}
          {expired && !uncertainSubmission && <p className="down">Preview expired. Request a new preview.</p>}
        </div>
        {quote && <section className="trade-preview" aria-label="Swap preview">
          <h3>{onchain ? "Onchain quote · Simulated fill" : "Simulated preview"}</h3>
          <QuoteRows quote={quote}/>
          {onchain ? <p className="muted trade-estimate-note">The exit preview uses the same block. Simulated fills use the quoted output and exclude gas. A sale needs a fresh quote.</p> :
            quote.exit && <p className="muted trade-estimate-note">Round-trip cost includes both venue fees, price impact and both network costs.
              Network fees are charged to the simulated ETH balance.</p>}
          <button className="trade-action trade-confirm" type="button" onClick={() => void submit()}
            disabled={!canSubmit || pending}>{uncertainSubmission ? "Retry confirmation" : "Simulate trade"}</button>
        </section>}
      </section>

      <section className="trade-positions" aria-labelledby="trade-positions-heading">
        <div className="trade-section-head">
          <h2 id="trade-positions-heading">Paper balances</h2>
          <span className="trade-position-actions">
            {accessToken && <button type="button" className="trade-text-button" disabled={pending || quoting}
              onClick={() => { setNotice(null); void refreshPositions(); }}>Refresh</button>}
            {ledger && BigInt(ledger.balances[ticker]) > 0n && <button type="button" className="trade-text-button"
              disabled={editingLocked} onClick={() => { revokePreview(); setNotice(null); setSide("sell"); setInput(formatPaperAmount(ledger.balances[ticker], ticker, 0, tokenDecimals)); amountField.current?.focus(); }}>
              Sell position
            </button>}
          </span>
        </div>
        {ledger && <dl className="trade-facts">
          {([ "USDG", ticker, ...(onchain ? [] : ["ETH"]) ] as Asset[]).map(asset => <div key={asset}>
            <dt>{asset === ticker ? ticker + " token position" : asset === "ETH" ? "ETH for network fees" : "USDG cash"}</dt>
            <dd>{show({ units: ledger.balances[asset], asset }, onchain)}</dd>
          </div>)}
          {estimatedSale && <div><dt>Estimated sale proceeds</dt><dd>{show(estimatedSale, onchain)}</dd></div>}
        </dl>}
        <div className="trade-section-head trade-activity-head"><h2 id="trade-activity-heading">Paper activity</h2></div>
        <div aria-labelledby="trade-activity-heading">
          {ledger?.activity.length ? <ol className="trade-activity">
            {ledger.activity.slice().reverse().map(receipt => <li key={receipt.id}><Receipt receipt={receipt}/></li>)}
          </ol> : <p className="muted trade-no-activity">Simulated fills and rejected attempts appear here.</p>}
        </div>
      </section>
    </div>

    {ledger && !onchain && !accessToken && <details className="trade-fixture">
      <summary>Fixture controls <time dateTime={new Date(ledger.now).toISOString()}>{stamp(ledger.now)}</time></summary>
      <div>
        <label htmlFor="trade-fixture-mode">Quote scenario</label>
        <select id="trade-fixture-mode" value={ledger.scenario} disabled={pending || quoting}
          onChange={event => {
            const value = event.currentTarget.value as Scenario;
            setReviewId(null);
            setNotice(null);
            void transact(state => ({ ledger: setPaperScenario(state, value) }));
          }}>
          <option value="normal">Two-way route</option>
          <option value="missing-exit">Missing exit route</option>
          <option value="outage">Quote service unavailable</option>
        </select>
        <button type="button" disabled={pending || quoting} onClick={() => void transact(state => ({ ledger: advancePaperClock(state) }))}>Advance clock by 60s</button>
      </div>
    </details>}
  </>;
}
