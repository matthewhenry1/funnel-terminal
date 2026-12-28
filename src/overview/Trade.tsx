import { useEffect, useRef, useState } from "react";
import { AssetMark } from "./AssetMark.js";
import {
  advancePaperClock, createPaperStore, discardPaperQuote, formatPaperAmount,
  PAPER_ASSETS, PAPER_CLOCK_START, PAPER_ERRORS, PAPER_PAIR, PAPER_STORE_KEY,
  parsePaperAmount, quoteSwap, setPaperScenario, submitPaperSwap,
} from "../trade/paper.js";
import type { Asset, Direction, PaperAmount, PaperLedger, PaperQuote, PaperReceipt, Scenario } from "../trade/paper.js";
import { equitySessionCloseTime } from "../market/us-equity-sessions.js";
import "./trade.css";

type Underlying = {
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

const show = (value: PaperAmount) => `${formatPaperAmount(value.units, value.asset, value.asset === "USDG" ? 2 : 0)} ${value.asset}`;
const stamp = (at: number) => `${utcStamp.format(at)} UTC`;
const clock = (at: number) => `${utcClock.format(at)} UTC`;

function sessionLabel(at: number) {
  const close = equitySessionCloseTime(nyDate.format(at));
  const time = nyClock.format(at);
  return close && time >= "09:30" && time < close ? "Regular session" : "Outside regular session";
}

function QuoteRows({ quote }: { quote: PaperQuote }) {
  return <dl className="trade-facts">
    <div><dt>You pay</dt><dd>{show(quote.input)}</dd></div>
    <div><dt>Expected output</dt><dd>{show(quote.output)}</dd></div>
    <div><dt>Minimum output</dt><dd>{show(quote.minimumOutput)}</dd></div>
    <div><dt>Venue fee</dt><dd>{show(quote.fee)}</dd></div>
    <div><dt>Network cost</dt><dd>{show(quote.networkFee)}</dd></div>
    <div><dt>Price impact</dt><dd>{(quote.impactBps / 100).toFixed(2)}%</dd></div>
    <div><dt>Venue</dt><dd>{quote.venue}</dd></div>
    <div><dt>Expires</dt><dd>{clock(quote.expiresAt)}</dd></div>
    {quote.exit && quote.roundTripCost && <>
      <div><dt>Exit preview</dt><dd>{show(quote.exit.output)}</dd></div>
      <div><dt>Round-trip cost</dt><dd>≈ {show(quote.roundTripCost)}</dd></div>
    </>}
  </dl>;
}

function Receipt({ receipt }: { receipt: PaperReceipt }) {
  const { quote } = receipt;
  const title = receipt.state === "filled" ? (receipt.direction === "buy" ? "Paper buy" : "Paper sell")
    : receipt.stage === "preview" ? "Preview rejected" : "Paper trade rejected";
  return <details className="trade-receipt">
    <summary>
      <span><strong>{title}</strong><span className="muted">{stamp(receipt.recordedAt)}</span></span>
      {receipt.state === "filled" && quote ? <span>{show(quote.output)}</span> : <span className="muted">Rejected</span>}
    </summary>
    <div className="trade-receipt-body">
      {receipt.reason && <p>{PAPER_ERRORS[receipt.reason]}</p>}
      {quote && <QuoteRows quote={quote}/>}
      <dl className="trade-facts">
        <div><dt>Intent</dt><dd><code>{receipt.id}</code></dd></div>
        {receipt.quoteId && <div><dt>Preview</dt><dd><code>{receipt.quoteId}</code></dd></div>}
        {receipt.balancesAfter && <div><dt>USDG balance after</dt>
          <dd>{show({ units: receipt.balancesAfter.USDG, asset: "USDG" })}</dd></div>}
      </dl>
    </div>
  </details>;
}

function readLedger() {
  return createPaperStore(window.localStorage).read();
}

export function Trade({ underlying, openUnderlying }: { underlying?: Underlying; openUnderlying: () => void }) {
  const [side, setSide] = useState<Direction>("buy");
  const [input, setInput] = useState("100");
  const [ledger, setLedger] = useState<PaperLedger | null>(() => {
    try { return readLedger(); } catch { return null; }
  });
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const amountField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== PAPER_STORE_KEY && event.key !== null) return;
      try {
        setLedger(readLedger());
      } catch {
        setLedger(null);
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  async function transact<Result extends { ledger: PaperLedger }>(change: (state: PaperLedger) => Result) {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    try {
      const execute = () => createPaperStore(window.localStorage).transact(change);
      const result = navigator.locks ? await navigator.locks.request(PAPER_STORE_KEY, execute) : execute();
      setLedger(result.ledger);
      return result;
    } catch {
      setNotice({ text: "Paper storage is unavailable. No change was saved.", error: true });
      return null;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const inputAsset: Asset = side === "buy" ? "USDG" : "NVDA";
  const inputUnits = parsePaperAmount(input, inputAsset);
  const quote = ledger?.activeQuote?.id === reviewId ? ledger?.activeQuote : null;
  const expired = Boolean(quote && ledger && ledger.now >= quote.expiresAt);
  const canSubmit = Boolean(quote && !expired && quote.direction === side && quote.input.units === inputUnits);

  function revokePreview() {
    if (reviewId !== null) void transact(state => ({ ledger: discardPaperQuote(state, reviewId) }));
    setReviewId(null);
  }

  function changeSide(value: Direction) {
    if (value === side) return;
    revokePreview();
    setNotice(null);
    setSide(value);
    setInput(value === "buy" ? "100" : ledger?.balances.NVDA !== "0" ? formatPaperAmount(ledger?.balances.NVDA ?? "0", "NVDA") : "");
  }

  async function preview() {
    setReviewId(null);
    setNotice(null);
    const result = await transact(state => quoteSwap(state, { pairId: PAPER_PAIR.id, direction: side, inputUnits }));
    if (!result) return;
    if (result.error) setNotice({ text: PAPER_ERRORS[result.error], error: true });
    if (result.quote) setReviewId(result.quote.id);
  }

  async function submit() {
    if (!quote || !canSubmit) return;
    const result = await transact(state => submitPaperSwap(state, { quoteId: quote.id, idempotencyKey: "confirm:" + quote.id }));
    if (!result) return;
    if (result.error) setNotice({ text: PAPER_ERRORS[result.error as keyof typeof PAPER_ERRORS], error: true });
    else if (result.receipt?.quote)
      setNotice({ text: `Paper ${side} filled. Received ${show(result.receipt.quote.output)}.`, error: false });
    setReviewId(null);
  }

  const observedAt = underlying?.observation?.observedAt ?? null;
  const actual = underlying?.value != null && observedAt !== null;
  const stockPrice = actual ? underlying.value ?? 141.34 : 141.34;
  const stockAt = actual ? observedAt ?? PAPER_CLOCK_START : PAPER_CLOCK_START;
  const stockSource = actual ? underlying.observation?.source ?? underlying.source : "Synthetic reference";
  const estimatedSale = quote?.direction === "sell" && !expired && quote.input.units === ledger?.balances.NVDA
    ? quote.output : null;

  return <main className="workspace trade-workspace" aria-labelledby="trade-heading">
    <div className="trade-workbench">
      <section className="trade-context" aria-labelledby="trade-heading">
        <header className="trade-context-heading">
          <div className="instrument-title">
            <AssetMark id="NVDA"/>
            <div><p className="eyebrow">Robinhood Stock Token</p><h2 id="trade-heading">{PAPER_PAIR.symbol}</h2></div>
          </div>
          <span className="trade-paper-label">Paper trading</span>
        </header>
        <p className="trade-chain muted">{PAPER_PAIR.chain} · Chain {PAPER_PAIR.chainId} · {PAPER_PAIR.issuer}</p>
        <div className="trade-reference">
          <div>
            <button className="trade-underlying" type="button" onClick={openUnderlying}>NVIDIA stock in Markets ↗</button>
            <p className="trade-reference-value">{usd.format(stockPrice)} <span className="muted">USD / share</span></p>
          </div>
          <p className="trade-source muted">
            {stockSource}{actual && underlying?.observation?.isStale ? " · Last known" : ""}<br/>
            {stamp(stockAt)} · {actual && underlying?.observation?.freshness === "daily" ? "Reported close" : sessionLabel(stockAt)}
          </p>
        </div>
      </section>

      <section className="trade-ticket" aria-labelledby="trade-ticket-heading">
        <div className="trade-section-head">
          <h2 id="trade-ticket-heading">Swap ticket</h2>
          <div className="trade-directions" role="group" aria-label="Swap direction">
            <button type="button" aria-pressed={side === "buy"} disabled={pending} onClick={() => changeSide("buy")}>Buy</button>
            <button type="button" aria-pressed={side === "sell"} disabled={pending} onClick={() => changeSide("sell")}>Sell</button>
          </div>
        </div>
        <form onSubmit={event => { event.preventDefault(); void preview(); }}>
          <label htmlFor="paper-trade-amount">You pay</label>
          <div className="trade-input">
            <input id="paper-trade-amount" ref={amountField} inputMode="decimal" autoComplete="off" value={input}
              placeholder="0.00" disabled={pending}
              onChange={event => { setInput(event.currentTarget.value); setNotice(null); revokePreview(); }} />
            {side === "sell" && ledger?.balances.NVDA !== "0" && ledger && <button type="button" disabled={pending}
              onClick={() => { revokePreview(); setInput(formatPaperAmount(ledger.balances.NVDA, "NVDA")); amountField.current?.focus(); }}>Max</button>}
            <span>{inputAsset}</span>
          </div>
          <p className="trade-input-meta muted">{ledger
            ? `Available ${show({ units: ledger.balances[inputAsset], asset: inputAsset })}`
            : "Paper storage is unavailable."}</p>
          <button className="trade-action" type="submit" disabled={!ledger || pending}>Preview swap</button>
        </form>

        <div className="trade-notice" aria-live="polite" aria-atomic="true">
          {notice && <p className={notice.error ? "down" : "up"}>{notice.text}</p>}
          {expired && <p className="down">Preview expired. Request a new preview.</p>}
        </div>
        {quote && <section className="trade-preview" aria-label="Swap preview">
          <h3>Simulated preview</h3>
          <QuoteRows quote={quote}/>
          {quote.exit && <p className="muted trade-estimate-note">Round-trip cost includes both venue fees, price impact and both network costs.
            Network fees are charged to the simulated ETH balance.</p>}
          <button className="trade-action trade-confirm" type="button" onClick={() => void submit()}
            disabled={!canSubmit || pending}>Place paper trade</button>
        </section>}
      </section>

      <section className="trade-positions" aria-labelledby="trade-positions-heading">
        <div className="trade-section-head">
          <h2 id="trade-positions-heading">Paper balances</h2>
          {ledger && BigInt(ledger.balances.NVDA) > 0n && <button type="button" className="trade-text-button"
            disabled={pending} onClick={() => { revokePreview(); setNotice(null); setSide("sell"); setInput(formatPaperAmount(ledger.balances.NVDA, "NVDA")); amountField.current?.focus(); }}>
            Sell position
          </button>}
        </div>
        {ledger && <dl className="trade-facts">
          {(Object.keys(PAPER_ASSETS) as Asset[]).map(asset => <div key={asset}>
            <dt>{asset === "NVDA" ? "NVDA token position" : asset === "ETH" ? "ETH for network fees" : "USDG cash"}</dt>
            <dd>{show({ units: ledger.balances[asset], asset })}</dd>
          </div>)}
          {estimatedSale && <div><dt>Estimated sale proceeds</dt><dd>{show(estimatedSale)}</dd></div>}
        </dl>}
        <div className="trade-section-head trade-activity-head"><h2 id="trade-activity-heading">Paper activity</h2></div>
        <div aria-labelledby="trade-activity-heading">
          {ledger?.activity.length ? <ol className="trade-activity">
            {ledger.activity.slice().reverse().map(receipt => <li key={receipt.id}><Receipt receipt={receipt}/></li>)}
          </ol> : <p className="muted trade-no-activity">Paper fills and rejected attempts appear here.</p>}
        </div>
      </section>
    </div>

    {ledger && <details className="trade-fixture">
      <summary>Fixture controls <time dateTime={new Date(ledger.now).toISOString()}>{stamp(ledger.now)}</time></summary>
      <div>
        <label htmlFor="trade-fixture-mode">Quote scenario</label>
        <select id="trade-fixture-mode" value={ledger.scenario} disabled={pending}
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
        <button type="button" disabled={pending} onClick={() => void transact(state => ({ ledger: advancePaperClock(state) }))}>Advance clock by 60s</button>
      </div>
    </details>}
  </main>;
}
