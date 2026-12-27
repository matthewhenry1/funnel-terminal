import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { finalCursor, queryOverview } from "./fixtures.js";
import { liveSources, tendies } from "../market/instruments.js";
import { SearchIcon, SidebarIcon, TickerSearch } from "./TickerSearch.js";
import { AssetMark } from "./AssetMark.js";
import { Wire } from "./Wire.js";
import type { OfficialWire } from "./Wire.js";
import "./style.css";

type Snapshot = ReturnType<typeof queryOverview>;
type Market = {
  pool: string;
  pair: string;
  liquidity: number | null;
  volume24h: number | null;
};
type Quote = {
  id: string; name: string; group: string; unit: string;
  value: number | null; change: number | null; changeUnit: string; comparison: string;
  points: { at: number; value: number }[];
  observation: { source: string; observedAt: number | null; freshness: string; isStale: boolean; retrievedAt?: number } | null;
  state?: "available" | "unavailable" | "no-market" | "loading";
  source?: string;
  market?: Market;
};
type LiveQuote = Pick<Quote, "id" | "state" | "source"> & Partial<Pick<Quote,
  "value" | "change" | "changeUnit" | "comparison" | "points" | "observation" | "market">>;
const tendiesQuote: Quote = { ...tendies, value: null, change: null, changeUnit: "%",
  comparison: "Rolling 24 hours", observation: null, points: [] };
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const tokenPrice = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6 });
const number = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const time = (at: number) => clock.format(at);
const value = (quote: Quote, amount = quote.value) => amount === null ? "—" :
  quote.unit === "%" ? number.format(amount) + "%" :
    quote.id === tendies.id ? tokenPrice.format(amount) : number.format(amount);
const status = (quote: Quote) => quote.state === "loading" ? "Loading" :
  quote.state === "no-market" ? "No active pool" : !quote.observation ? "Unavailable" :
    quote.observation.isStale ? "Stale" : quote.observation.freshness === "live" ? "Intraday" : quote.observation.freshness;
const sample = (quote: Quote) => !quote.state;
function observationLabel(quote: Quote) {
  const observed = quote.observation;
  if (!observed) return status(quote);
  if (observed.observedAt !== null) {
    return (observed.freshness === "daily" ? "As of " + date.format(observed.observedAt) :
      "Observed " + date.format(observed.observedAt) + " · " + time(observed.observedAt) + " UTC");
  }
  return observed.retrievedAt ? "Retrieved " + date.format(observed.retrievedAt) + " · " +
    time(observed.retrievedAt) + " UTC" : "Observation time unavailable";
}
const providers: Record<string, string> = liveSources;

function compareChange(a: Quote, b: Quote) {
  const coverage = Number(sample(a)) - Number(sample(b));
  if (coverage) return coverage;
  if (a.change === null || b.change === null) return Number(a.change === null) - Number(b.change === null);
  const basis = a.changeUnit.localeCompare(b.changeUnit) || a.comparison.localeCompare(b.comparison);
  return basis || b.change - a.change;
}

function Change({ quote }: { quote: Quote }) {
  const { change, changeUnit } = quote;
  if (change === null) return <span className="muted">—</span>;
  const digits = changeUnit === "bp" ? 0 : 2;
  return <span className={change >= 0 ? "up" : "down"}>
    {change >= 0 ? "+" : "−"}{Math.abs(change).toFixed(digits)}{changeUnit === "bp" ? " bp" : "%"}
  </span>;
}

function Chart({ quote }: { quote: Quote }) {
  const [pointIndex, setPointIndex] = useState<number | null>(null);
  const points = quote.points;
  if (!points.length) return <div className="empty chart-empty">
    {quote.value !== null ? "Price history is unavailable for this pool." :
      quote.state === "loading" ? "Retrieving observations…" : "No observations available for " + quote.name + "."}
  </div>;
  const daily = quote.observation?.freshness === "daily";
  const min = Math.min(...points.map(point => point.value));
  const max = Math.max(...points.map(point => point.value));
  const pad = min === max ? Math.max(Math.abs(max) * .01, .01) : 0;
  const low = min - pad;
  const high = max + pad;
  const selected = Math.min(pointIndex ?? points.length - 1, points.length - 1);
  const active = points[selected];
  const first = points[0];
  const last = points[points.length - 1];
  const x = (at: number) => 780 * (at - first.at) / (last.at - first.at || 1);
  const y = (amount: number) => 218 - 194 * (amount - low) / (high - low);
  const line = points.map(point => x(point.at) + "," + y(point.value)).join(" ");
  return <div className="chart">
    <div className="chart-readout"><strong>{value(quote, active.value)} {quote.unit === "%" ? "" : quote.unit}</strong>
      <span>{daily ? date.format(active.at) : time(active.at) + " UTC"}</span></div>
    <div className="chart-body">
      <svg viewBox="0 0 780 242" preserveAspectRatio="none" aria-hidden="true"
        onPointerMove={event => {
          if (event.pointerType === "touch") return;
          const bounds = event.currentTarget.getBoundingClientRect();
          const target = first.at + (event.clientX - bounds.left) / bounds.width * (last.at - first.at);
          const nearest = points.reduce((best, point, index) =>
            Math.abs(point.at - target) < Math.abs(points[best].at - target) ? index : best, 0);
          setPointIndex(nearest);
        }}>
        <defs><linearGradient id="area" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="currentColor" stopOpacity=".13"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient></defs>
        {[24, 72.5, 121, 169.5, 218].map(level => <line key={level} className="gridline" x1="0" x2="780" y1={level} y2={level}/>)}
        <polygon points={"0,242 " + line + " 780,242"} fill="url(#area)"/>
        <polyline points={line} className="trace"/>
        <line className="marker" x1={x(active.at)} x2={x(active.at)} y1="0" y2="242"/>
      </svg>
      <div className="chart-axis">{[0, 1, 2, 3, 4].map(step => <span key={step}>{value(quote, high - step * (high - low) / 4)}</span>)}</div>
    </div>
    <div className="chart-times"><span>{daily ? date.format(first.at) : time(first.at)}</span>
      <span>{daily ? date.format(last.at) : time(last.at) + " UTC"}</span></div>
    <input type="range" min="0" max={points.length - 1} value={selected}
      aria-label="Inspect chart observations" aria-valuetext={value(quote, active.value) + " at " + date.format(active.at) + (daily ? "" : " " + time(active.at) + " UTC")}
      onChange={event => setPointIndex(Number(event.target.value))}/>
  </div>;
}

function Sparkline({ quote }: { quote: Quote }) {
  if (!quote.points.length) return null;
  const prices = quote.points.map(point => point.value);
  const low = Math.min(...prices);
  const span = Math.max(...prices) - low || 1;
  return <svg className={quote.change !== null && quote.change < 0 ? "down" : "up"} viewBox="0 0 68 20" width="68" height="20" aria-hidden="true">
    <polyline className="trace" points={prices.map((price, index) => (index * 67 / Math.max(1, prices.length - 1)) + "," + (18 - 16 * (price - low) / span)).join(" ")}/>
  </svg>;
}

function App() {
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [instrument, setInstrument] = useState("US10Y");
  const [wireMode, setWireMode] = useState<"official" | "sample">("official");
  const [officialWire, setOfficialWire] = useState<OfficialWire | null>(null);
  const [sort, setSort] = useState("default");
  const [theme, setTheme] = useState(() => localStorage.getItem("market-theme") ?? "system");
  const [searchOpen, setSearchOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem("market-sidebar") !== "closed");
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl ";
  const [live, setLive] = useState<LiveQuote[] | null>(null);
  const snapshot = queryOverview(cursor);
  const quotes = [...snapshot.quotes, tendiesQuote].map<Quote>(item => {
    const result = live?.find(entry => entry.id === item.id);
    const source = result?.source ?? providers[item.id];
    if (!source) return item;
    return { ...item, value: null, change: null, observation: null, points: [],
      source, state: live ? "unavailable" : "loading", ...result };
  });
  const quote = quotes.find(item => item.id === instrument)!;
  const timeFrame = quote.observation?.freshness === "daily" ? "Daily observations" :
    quote.id === tendies.id ? "Pool snapshot" : sample(quote) ? "Intraday replay" : quote.comparison;

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const response = await fetch("/api/market-data", { signal: controller.signal });
        if (!response.ok) throw new Error("Market data request failed");
        const data = await response.json();
        if (!Array.isArray(data.quotes)) throw new Error("Invalid market data response");
        if (!controller.signal.aborted) {
          setOfficialWire(data.wire ?? { source: "Federal Reserve", state: "unavailable", items: [] });
          setLive(previous => (data.quotes as LiveQuote[]).map(entry => {
            if (entry.state !== "unavailable") return entry;
            const last = previous?.find(item => item.id === entry.id);
            return last?.observation ? { ...last, observation: { ...last.observation, isStale: true } } : entry;
          }));
        }
      } catch {
        if (!controller.signal.aborted) {
          setOfficialWire({ source: "Federal Reserve", state: "unavailable", items: [] });
          setLive(previous => previous?.map(entry => entry.observation
            ? { ...entry, observation: { ...entry.observation, isStale: true } }
            : entry) ?? []);
        }
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(refresh, 60_000);
      }
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (!playing || cursor === finalCursor) return;
    const timer = window.setTimeout(() => {
      setCursor(cursor + 1);
      if (cursor + 1 === finalCursor) setPlaying(false);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [playing, cursor]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("market-theme", theme);
  }, [theme]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        setSearchOpen(true);
      } else if (key === "b" && !searchOpen &&
        !(event.target instanceof HTMLElement && event.target.matches("input:not([type=range]), textarea, [contenteditable=true]"))) {
        event.preventDefault();
        setSidebarOpen(open => !open);
      }
    }
    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, [searchOpen]);

  useEffect(() => {
    localStorage.setItem("market-sidebar", sidebarOpen ? "open" : "closed");
  }, [sidebarOpen]);

  function focusInstrument(id: string) {
    setInstrument(id);
    requestAnimationFrame(() => document.getElementById("instrument-name")?.focus());
  }

  function closeSearch() {
    setSearchOpen(false);
    requestAnimationFrame(() => document.getElementById("open-search")?.focus({ preventScroll: true }));
  }

  const tracked = quotes.filter(item => item.group !== "macro");
  if (sort === "symbol") tracked.sort((a, b) => a.id.localeCompare(b.id));
  if (sort === "change") tracked.sort(compareChange);

  return <>
    <header className="bar"><div className="bar-inner">
      <h1>Market Overview</h1>
      <button type="button" className="search-trigger" id="open-search" aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K" aria-label="Find a ticker" onClick={() => setSearchOpen(true)}>
        <SearchIcon/><span>Find a ticker</span><kbd>{shortcut}K</kbd>
      </button>
      <div className="controls header-tools">
        <button type="button" className="icon-button" aria-controls="market-sidebar" aria-expanded={sidebarOpen}
          aria-keyshortcuts="Meta+B Control+B" title={`Toggle sidebar (${shortcut}B)`}
          aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"} onClick={() => setSidebarOpen(open => !open)}>
          <SidebarIcon/>
        </button>
        <label className="visually-hidden" htmlFor="theme">Color theme</label>
        <select id="theme" value={theme} onChange={event => setTheme(event.target.value)}>
          <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
        </select>
      </div>
    </div></header>
    {searchOpen && <TickerSearch instruments={quotes} onClose={closeSearch} onSelect={id => { setSearchOpen(false); focusInstrument(id); }}/>}
    <main>
      <div className="session">
        <div><strong>Sample session</strong><span className="session-time" aria-live="polite">{date.format(snapshot.asOf)} · {time(snapshot.asOf)} UTC</span></div>
        <div className="controls">
          <button onClick={() => { setCursor(0); setInstrument("SPX"); setWireMode("sample"); setPlaying(true); }} disabled={cursor === 0 && !playing}>Restart</button>
          <button className="primary" onClick={() => {
            if (cursor === finalCursor) setCursor(0);
            if (!playing) {
              if (cursor === 0 || cursor === finalCursor) setInstrument("SPX");
              setWireMode("sample");
            }
            setPlaying(!playing);
          }}>{playing ? "Pause" : cursor === finalCursor ? "Replay session" : cursor === 0 ? "Play session" : "Resume"}</button>
        </div>
      </div>
      <section aria-label="Macro markets" className="macro">
        {quotes.filter(item => item.group === "macro").map(item =>
          <button key={item.id} aria-pressed={instrument === item.id} onClick={() => setInstrument(item.id)}>
            <span className="macro-label muted"><span>{item.name}</span><b>{item.id}</b></span>
            <strong>{value(item)} {item.value !== null && item.unit !== "%" && <small>{item.unit}</small>}</strong>
            <span className="macro-meta"><Change quote={item}/>
              <small>{sample(item) ? "Sample" : item.observation?.observedAt != null
                ? date.format(item.observation.observedAt).slice(0, 6) : status(item)}</small></span>
          </button>)}
      </section>
      <div className={sidebarOpen ? "dashboard" : "dashboard sidebar-closed"}>
        <section className="panel instrument" aria-labelledby="instrument-name">
          <div className="instrument-top">
            <div className="instrument-title"><AssetMark id={quote.id}/><div>
              <span className="eyebrow">{quote.id === tendies.id ? tendies.chain : quote.group + " / " + quote.id}</span>
              <h2 id="instrument-name" tabIndex={-1}>{quote.name}</h2></div></div>
            <span className="pill">{sample(quote) ? "Sample · " : ""}{status(quote)}</span>
          </div>
          <div className="quote"><strong>{value(quote)}</strong>{quote.unit !== "%" && <span>{quote.unit}</span>}<Change quote={quote}/></div>
          <p className="muted quote-meta">{observationLabel(quote)}
            {quote.id === tendies.id && quote.observation?.observedAt === null && " · Observation time unavailable"}
            {" · "}{quote.comparison}</p>
          {quote.id === tendies.id && <dl className="token-stats">
            <div><dt>Pool</dt><dd>{quote.market?.pair ?? "—"}</dd></div>
            <div><dt>Pool liquidity</dt><dd>{quote.market?.liquidity == null ? "—" : usd.format(quote.market.liquidity)}</dd></div>
            <div><dt>24h volume</dt><dd>{quote.market?.volume24h == null ? "—" : usd.format(quote.market.volume24h)}</dd></div>
            <div className="contract-detail"><dt>Contract</dt><dd><code>{tendies.contract}</code></dd></div>
          </dl>}
          <Chart key={quote.id} quote={quote}/>
          <div className="chart-foot"><span>{timeFrame}</span><span>{quote.source ?? snapshot.source}</span></div>
        </section>
        <section className="panel watchlist" aria-labelledby="watch-title">
          <div className="section-head"><h2 id="watch-title">Watchlist</h2><label>Sort <select value={sort} onChange={event => setSort(event.target.value)}><option value="default">Default</option><option value="symbol">Symbol</option><option value="change">Change</option></select></label></div>
          <table><thead><tr><th scope="col">Instrument</th><th scope="col">Price (USD)</th><th scope="col">Change</th><th scope="col" className="trend">Session</th><th scope="col">Freshness</th></tr></thead>
            <tbody>{tracked.map(item => <tr key={item.id} className={item.id === instrument ? "selected" : ""}>
              <th scope="row"><button aria-pressed={item.id === instrument} onClick={event => {
                if (event.detail === 0 || window.matchMedia("(max-width: 800px)").matches) focusInstrument(item.id);
                else setInstrument(item.id);
              }}><AssetMark id={item.id}/><span>{item.id}<small>{item.name}</small></span></button></th>
              <td>{value(item)}</td><td><Change quote={item}/></td><td className="trend"><Sparkline quote={item}/></td>
              <td className="muted"><span className="status-text">{sample(item) ? "Sample" : status(item)}</span>
                {sample(item) && item.observation?.freshness !== "live" && <small>{status(item)}</small>}
                {item.observation?.observedAt != null && <small>{item.observation.freshness === "daily"
                  ? date.format(item.observation.observedAt) : time(item.observation.observedAt) + " UTC"}</small>}
                {item.observation?.observedAt === null && item.observation.retrievedAt &&
                  <small>{time(item.observation.retrievedAt)} UTC fetched</small>}</td>
            </tr>)}</tbody></table>
        </section>
        <aside className="sidebar" id="market-sidebar" aria-label="Market context" hidden={!sidebarOpen}>
          <Wire official={officialWire} sample={snapshot.news} mode={wireMode} onMode={setWireMode}
            instrument={instrument} onSelect={focusInstrument}/>
          <section className="panel discovery" aria-labelledby="chain-title">
            <div className="section-head"><h2 id="chain-title">Token discovery</h2><span className="muted">Sample launches · Robinhood Chain</span></div>
            <ul aria-live="polite">{snapshot.launches.map(item => <li key={item.id}>
              <div><strong>{item.symbol}</strong><small>{item.name} · {time(item.observedAt)} UTC</small></div>
              <div><strong>{usd.format(item.liquidity)}</strong><small>Liquidity</small></div>
            </li>)}</ul>
          </section>
        </aside>
      </div>
    </main>
  </>;
}

createRoot(document.getElementById("root")!).render(<App/>);
