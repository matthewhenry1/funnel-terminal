import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { queryCompanyValuations } from "../market/company-valuations.js";
import { instruments, liveSources, tendies } from "../market/instruments.js";
import { SearchIcon, SidebarIcon, TickerSearch } from "./TickerSearch.js";
import { AssetMark } from "./AssetMark.js";
import { Watchlist } from "./Watchlist.js";
import { Wire } from "./Wire.js";
import type { OfficialWire } from "./Wire.js";
import "@fontsource-variable/inter";
import "./style.css";

type Market = {
  pool: string;
  pair: string;
  liquidity: number | null;
  volume24h: number | null;
};
const privateCompanies = queryCompanyValuations(undefined).valuations
  .filter(record => !record.symbol)
  .map(record => ({
    id: record.companyId, name: record.company, group: "private", unit: "USD", disclosure: record,
  }));

function valuationLabel(amount: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact" }).format(amount);
}

type Quote = {
  disclosure?: typeof privateCompanies[number]["disclosure"];
  id: string; name: string; group: string; unit: string;
  value: number | null; change: number | null; changeUnit: string; comparison: string;
  points: { at: number; value: number }[];
  observation: { source: string; observedAt: number | null; freshness: string; isStale: boolean; retrievedAt?: number } | null;
  state?: "available" | "unavailable" | "no-market" | "loading" | "unconnected";
  source?: string;
  market?: Market;
};
type LiveQuote = Pick<Quote, "id" | "state" | "source"> & Partial<Pick<Quote,
  "value" | "change" | "changeUnit" | "comparison" | "points" | "observation" | "market">>;
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const tokenPrice = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6 });
const number = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
const preciseClock = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const date = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const shortDate = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
const dateStamp = (at: number) => date.format(at) + " · " + preciseClock.format(at) + " UTC";
const time = (at: number) => clock.format(at);
const value = (quote: Quote, amount = quote.value) => amount === null ? "—" :
  quote.unit === "%" ? number.format(amount) + "%" :
    quote.id === tendies.id ? tokenPrice.format(amount) : number.format(amount);
function status(quote: Quote) {
  if (quote.state === "unconnected") return "No feed";
  if (quote.state === "loading") return "Loading";
  if (quote.state === "no-market") return "No active pool";
  const observation = quote.observation;
  if (!observation) return "Unavailable";
  if (observation.isStale) return "Stale";
  if (observation.freshness === "delayed") return "Reference";
  if (observation.freshness === "live") return "Intraday";
  return observation.freshness;
}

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

const chartRanges = ["1D", "1W", "1M", "ALL"] as const;
type ChartRange = typeof chartRanges[number];
type History = {
  id: string;
  range: ChartRange;
  state: "available" | "partial" | "unavailable";
  kind: "oracle" | "daily" | "swap" | null;
  unit: string;
  source: string | null;
  sourceUrl?: string;
  retainedAt?: number;
  emptyReason?: "feed" | "range";
  points: Quote["points"];
  coverage: {
    requestedFrom: number | null; requestedTo: number;
    observedFrom: number | null; observedTo: number | null; samplingFrom?: number;
  };
};

const dailyHistory = new Set(["US10Y", "WTI"]);

function historyKey(id: string, range: ChartRange) {
  return `terminal-history-v1:${id}:${range}`;
}

function savedHistory(id: string, range: ChartRange | null, unit: string): History | null {
  if (!range) return null;
  try {
    const item = JSON.parse(localStorage.getItem(historyKey(id, range)) ?? "null");
    if (item?.id === id && item.range === range && item.unit === unit &&
        item.coverage && Array.isArray(item.points) && item.points.length &&
        item.points.every((point: { at: number; value: number }) =>
          Number.isFinite(point?.at) && Number.isFinite(point?.value))) return item;
  } catch {
    // Storage may be disabled or contain an older record.
  }
  return null;
}

function Chart({ quote }: { quote: Quote }) {
  const isTendies = quote.id === tendies.id;
  const daily = dailyHistory.has(quote.id);
  const supported = Object.hasOwn(providers, quote.id);
  const [range, setRange] = useState<ChartRange | null>(() => supported ? daily ? "1M" : "1W" : null);
  const unit = isTendies ? "WETH" : quote.unit;
  const [history, setHistory] = useState<History | "error" | null>(() => savedHistory(quote.id, range, unit));
  const [attempt, setAttempt] = useState(0);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(range !== null);

  useEffect(() => {
    if (!range) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ id: quote.id, range });
    let timer: number;
    let recheckedStale = false;
    async function load() {
      let delay = 60_000;
      try {
        if (document.hidden) return;
        setRefreshing(true);
        const response = await fetch("/api/history?" + params, { signal: controller.signal });
        if (!response.ok) throw new Error("History is unavailable");
        const result: History = await response.json();
        if (result.id !== quote.id || result.range !== range || result.unit !== unit ||
            !result.coverage || !Array.isArray(result.points)) throw new Error("Unexpected history response");
        if (result.emptyReason === "feed" && !result.points.length) throw new Error("History feed is unavailable");
        if (!controller.signal.aborted) {
          const saved = savedHistory(quote.id, range, unit);
          const useSaved = saved && (!result.points.length ||
            ((result.coverage.observedTo ?? 0) <= (saved.coverage.observedTo ?? 0) &&
              (result.points.length < saved.points.length || result.retainedAt)));
          setHistory(useSaved ? { ...saved, retainedAt: saved.retainedAt ?? saved.coverage.requestedTo } : result);
          if (!useSaved && result.points.length) {
            try {
              localStorage.setItem(historyKey(quote.id, range), JSON.stringify(result));
            } catch {
              // The current chart remains usable without persistent storage.
            }
          }
          if (result.retainedAt && !recheckedStale) {
            recheckedStale = true;
            delay = 4_000;
          }
          setRefreshFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setHistory(previous => previous && previous !== "error" && previous.id === quote.id &&
            previous.range === range && previous.points.length ? previous : "error");
          setRefreshFailed(true);
        }
      } finally {
        if (!controller.signal.aborted) {
          setRefreshing(false);
          timer = window.setTimeout(load, delay);
        }
      }
    }
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [quote.id, unit, range, attempt]);

  function selectRange(next: ChartRange | null) {
    if (next === range) return;
    setHistory(savedHistory(quote.id, next, unit));
    setRefreshFailed(false);
    setRefreshing(next !== null);
    setRange(next);
  }

  const current = history !== "error" && history?.id === quote.id && history.range === range ? history : null;
  const preview = range !== null && !current?.points.length && !isTendies &&
    (history === null || history === "error") && quote.points.length > 0;
  const points = !range || preview ? quote.points : current?.points ?? [];
  const coverage = current?.coverage;
  const loading = range !== null && history === null;
  const unavailable = history === "error" || current?.emptyReason === "feed";
  const statusMessage = isTendies ? "TENDIES / WETH" : daily ? "Daily observations" : null;
  const partialMessage = preview ? (unavailable ? "Recent observations · range unavailable" : "Recent observations · loading range") :
    current?.retainedAt || (refreshFailed && points.length && range) ? "Last-known history" :
      refreshing && current?.points.length ? "Saved history · updating" :
        current?.state === "partial" ? "Partial history" : null;
  const basis = current?.kind === "swap" ? "Pool price after sampled swaps, in WETH per TENDIES." :
    current?.kind === "oracle" ? "Sampled reference-price updates from the active Chainlink feed phase." :
      current?.kind === "daily" && range === "ALL" ? "Published daily observations sampled to retain highs and lows." :
        current?.kind === "daily" ? "Published daily observations." : null;

  return <div className="chart">
    {supported && <div className="chart-toolbar">
      <span className="chart-status" role="status">
        {statusMessage && <span>{statusMessage}</span>}
        {statusMessage && partialMessage && " · "}
        {partialMessage && <span>{partialMessage}</span>}
      </span>
      <div className="chart-actions">
        <div className="chart-ranges" role="group" aria-label="Chart range">
          {!isTendies && <button type="button" aria-pressed={range === null} onClick={() => selectRange(null)}>Recent</button>}
          {chartRanges.map(item => <button key={item} type="button" aria-pressed={range === item}
            title={item === "ALL" ? "All available history" : undefined}
            onClick={() => selectRange(item)}>{item === "ALL" ? "All" : item}</button>)}
        </div>
        <details className="chart-source"
          onKeyDown={event => {
            if (event.key !== "Escape" || !event.currentTarget.open) return;
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }}>
          <summary title="Data source">
            <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
              <circle cx="10" cy="10" r="7.2"/><path d="M10 9v4M10 6.6h.01" strokeLinecap="round"/>
            </svg><span className="visually-hidden">Data source</span>
          </summary>
          <dl>
            {quote.source && <div><dt>Quote provider</dt><dd>{quote.source}</dd></div>}
            {quote.source && <div><dt>Latest quote</dt><dd>{observationLabel(quote)}</dd></div>}
            {quote.comparison && <div><dt>Comparison</dt><dd>{quote.comparison}</dd></div>}
            {current?.source && <div><dt>History provider</dt><dd>{current.sourceUrl
              ? <a href={current.sourceUrl} target="_blank" rel="noreferrer">{current.source}</a> : current.source}</dd></div>}
            {basis && <div><dt>History basis</dt><dd>{basis}</dd></div>}
            {coverage?.observedFrom != null && coverage.observedTo != null && <div><dt>History dates</dt><dd>
              {date.format(coverage.observedFrom)}{coverage.observedTo !== coverage.observedFrom && " – " + date.format(coverage.observedTo)}
            </dd></div>}
            {current?.retainedAt && <div><dt>Stored through</dt><dd>{dateStamp(current.retainedAt)}</dd></div>}
          </dl>
        </details>
      </div>
    </div>}
    <div className="chart-viewport">
      {points.length > 0 ? <ChartPlot key={preview ? "preview" : range ?? "recent"} points={points} quote={quote}
        unit={current?.unit ?? quote.unit} daily={daily} coverage={coverage}/> :
        <div className={loading ? "empty chart-empty chart-loading" : "empty chart-empty"} role="status">
          <span>{loading ? "Loading history…" : unavailable ? "History is temporarily unavailable." :
            range ? "No observations in this range." : quote.state === "loading" ? "Retrieving observations…" :
              "No observations available for " + quote.name + "."}</span>
          {unavailable && <button type="button" onClick={() => { setHistory(null); setAttempt(value => value + 1); }}>
            Retry history
          </button>}
        </div>}
    </div>
  </div>;
}

function ChartPlot({ points, quote, unit, daily, coverage }: {
  points: Quote["points"]; quote: Quote; unit: string; daily: boolean; coverage?: History["coverage"];
}) {
  const [pointIndex, setPointIndex] = useState<number | null>(null);
  const min = Math.min(...points.map(point => point.value));
  const max = Math.max(...points.map(point => point.value));
  const pad = min === max ? Math.max(Math.abs(max) * .01, Number.EPSILON) : 0;
  const low = min - pad;
  const high = max + pad;
  const selected = Math.min(pointIndex ?? points.length - 1, points.length - 1);
  const active = points[selected];
  const from = coverage?.requestedFrom ?? points[0].at;
  const to = coverage?.requestedFrom != null ? coverage.requestedTo : points[points.length - 1].at;
  const chartValue = (amount: number) => unit === "WETH" ? tokenPrice.format(amount) : value(quote, amount);
  const chartUnit = unit === "%" ? "" : " " + unit;
  const span = to - from;
  const spansDates = date.format(from) !== date.format(to);
  const spansYears = new Date(from).getUTCFullYear() !== new Date(to).getUTCFullYear();
  function tickLabel(at: number) {
    if (spansYears) return date.format(at);
    if (daily || span > 86_400_000) return shortDate.format(at);
    const timeLabel = span < 2 * 60_000 ? preciseClock.format(at) : time(at);
    return (spansDates ? shortDate.format(at) + " · " : "") + timeLabel;
  }
  const x = (at: number) => span ? 780 * (at - from) / span : 390;
  const y = (amount: number) => 218 - 194 * (amount - low) / (high - low);
  const line = points.map(point => x(point.at) + "," + y(point.value)).join(" ");

  const yLabels = [0, 1, 2, 3, 4].map(step => chartValue(high - step * (high - low) / 4));

  return <>
    <div className="chart-readout">
      <strong>{chartValue(active.value)}{chartUnit}</strong>
      <span>{daily ? date.format(active.at) : dateStamp(active.at)}</span>
    </div>
    <div className="chart-body">
      <svg viewBox="0 0 780 242" preserveAspectRatio="none" aria-hidden="true"
        onPointerMove={event => {
          if (event.pointerType === "touch") return;
          const bounds = event.currentTarget.getBoundingClientRect();
          const target = from + (event.clientX - bounds.left) / bounds.width * span;
          const nearest = points.reduce((best, point, index) =>
            Math.abs(point.at - target) < Math.abs(points[best].at - target) ? index : best, 0);
          setPointIndex(nearest);
        }}>
        {[24, 72.5, 121, 169.5, 218].map(level => <line key={level} className="gridline" x1="0" x2="780" y1={level} y2={level}/>)}
        {points.length > 1 ? <polyline points={line} className="trace"/> :
          <circle cx={x(active.at)} cy={y(active.value)} r="4" fill="currentColor"/>}
        <line className="marker" x1={x(active.at)} x2={x(active.at)} y1="0" y2="242"/>
      </svg>
      <div className="chart-axis">{yLabels.map((label, index) =>
        <span key={index} className={label === yLabels[index - 1] ? "chart-tick-repeated" : undefined}
          aria-hidden={label === yLabels[index - 1] || undefined}>{label}</span>)}</div>
    </div>
    <div className="chart-times"><span>{tickLabel(from)}</span>
      {to !== from && <span>{tickLabel(to)}{!daily && span <= 86_400_000 ? " UTC" : ""}</span>}</div>
    <div className="chart-scrubber">
      {points.length > 1 && <input type="range" min="0" max={points.length - 1} value={selected}
        aria-label="Inspect chart observations" aria-valuetext={chartValue(active.value) + chartUnit + " at " +
          (daily ? date.format(active.at) : dateStamp(active.at))}
        onChange={event => setPointIndex(Number(event.target.value))}/>}
    </div>
  </>;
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
  const [instrument, setInstrument] = useState("US10Y");
  const [officialWire, setOfficialWire] = useState<OfficialWire | null>(null);
  const [theme, setTheme] = useState(() => localStorage.getItem("market-theme") ?? "system");
  const [searchOpen, setSearchOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem("terminal-watchlist") !== "below");
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl ";
  const [live, setLive] = useState<LiveQuote[] | null>(null);
  const quotes = [...instruments, tendies, ...privateCompanies].map<Quote>(item => {
    const result = live?.find(entry => entry.id === item.id);
    const source = result?.source ?? providers[item.id];
    return { ...item, value: null, change: null, changeUnit: item.unit === "%" ? "bp" : "%",
      comparison: "", observation: null, points: [], source,
      state: source ? (live ? "unavailable" : "loading") : "unconnected", ...result };
  });
  const quote = quotes.find(item => item.id === instrument)!;
  const disclosure = quote.disclosure;
  const issue = !disclosure && (quote.state !== "available" || quote.observation?.isStale);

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
      } else if (key === "b" && matchMedia("(min-width: 1100px)").matches && !searchOpen &&
        !(event.target instanceof HTMLElement && event.target.matches("input:not([type=range]), textarea, [contenteditable=true]"))) {
        event.preventDefault();
        setSidebarOpen(open => !open);
      }
    }
    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, [searchOpen]);

  useEffect(() => {
    localStorage.setItem("terminal-watchlist", sidebarOpen ? "left" : "below");
  }, [sidebarOpen]);

  const [section, setSection] = useState("instrument-name");
  useEffect(() => {
    function updateSection() {
      const reached = (id: string) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= 110;
      const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
      setSection(atEnd || reached("wire-panel") ? "wire-panel" : reached("watch-title") ? "watch-title" : "instrument-name");
    }
    updateSection();
    window.addEventListener("scroll", updateSection, { passive: true });
    window.addEventListener("resize", updateSection);
    return () => {
      window.removeEventListener("scroll", updateSection);
      window.removeEventListener("resize", updateSection);
    };
  }, []);

  function focusInstrument(id: string) {
    setInstrument(id);
    requestAnimationFrame(() => {
      const heading = document.getElementById("instrument-name");
      heading?.focus({ preventScroll: true });
      if (heading && heading.getBoundingClientRect().top < 70) heading.scrollIntoView();
    });
  }

  function closeSearch() {
    setSearchOpen(false);
    requestAnimationFrame(() => document.getElementById("open-search")?.focus({ preventScroll: true }));
  }

  const tracked = quotes.filter(item => item.group !== "macro");


  return <>
    <header className="bar"><div className="bar-inner">
      <div className="header-leading">
        <button type="button" className="nav-toggle" aria-controls="watchlist" aria-pressed={sidebarOpen}
          aria-keyshortcuts="Meta+B Control+B" title={`Dock watchlist on left (${shortcut}B)`}
          aria-label="Dock watchlist on left" onClick={() => setSidebarOpen(open => !open)}>
          <SidebarIcon/>
        </button>
        <h1>Terminal</h1>
      </div>
      <button type="button" className="search-trigger" id="open-search" aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K" aria-label="Find a ticker" onClick={() => setSearchOpen(true)}>
        <SearchIcon/><span>Find a ticker</span><kbd>{shortcut}K</kbd>
      </button>
      <div className="theme-control">
        <label className="visually-hidden" htmlFor="theme">Color theme</label>
        <select id="theme" value={theme} onChange={event => setTheme(event.target.value)}>
          <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
        </select>
      </div>
    </div></header>
    {searchOpen && <TickerSearch instruments={quotes} onClose={closeSearch} onSelect={id => { setSearchOpen(false); focusInstrument(id); }}/>}
    <div className={sidebarOpen ? "workspace watchlist-left" : "workspace"}>
      <nav id="terminal-navigation" className="navigation-rail" aria-label="Page navigation">
        <a href="#instrument-name" aria-current={section === "instrument-name" ? "location" : undefined} aria-label="Chart" title="Chart">
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 15.5h14M4 12l4-4 3 2 5-5"/></svg><span>Chart</span>
        </a>
        <a href="#watch-title" aria-current={section === "watch-title" ? "location" : undefined} aria-label="Watchlist" title="Watchlist">
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7 5h9M7 10h9M7 15h9M4 5h.01M4 10h.01M4 15h.01"/></svg><span>Watchlist</span>
        </a>
        <a href="#wire-panel" aria-current={section === "wire-panel" ? "location" : undefined} aria-label="Wire" title="Wire">
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="4" y="3.5" width="12" height="13" rx="2"/><path d="M7 7h6M7 10h6M7 13h3"/></svg><span>Wire</span>
        </a>
      </nav>
      <main>
        <section aria-label="Macro markets" className="macro">
          {quotes.filter(item => item.group === "macro" && item.state !== "unconnected").map(item =>
            <button key={item.id} aria-pressed={instrument === item.id} onClick={() => setInstrument(item.id)}>
              <span className="macro-label muted"><span>{item.name}</span><b>{item.id}</b></span>
              <strong>{value(item)} {item.value !== null && item.unit !== "%" && <small>{item.unit}</small>}</strong>
              <span className="macro-meta"><Change quote={item}/>
                <small>{item.observation?.observedAt != null
                  ? date.format(item.observation.observedAt).slice(0, 6) : status(item)}</small></span>
            </button>)}
        </section>
        <div className="dashboard">
          <section className="panel instrument" aria-labelledby="instrument-name">
            <div className="instrument-top">
              <div className="instrument-title"><AssetMark id={quote.id}/><div>
                <span className="eyebrow">{disclosure ? "Private valuation" : quote.id === tendies.id ? tendies.chain : quote.id}</span>
                <h2 id="instrument-name" tabIndex={-1}>{quote.name}</h2></div></div>
              {issue && <span className="pill">{status(quote)}</span>}
            </div>
            {disclosure ? <div className="valuation">
              <div className="quote"><strong>{valuationLabel(disclosure.valuationUsd)}</strong> USD</div>
              <p>{disclosure.basis === "funding_post_money" ? "Post-money funding valuation" : "Implied employee tender valuation"}</p>
              <p className="muted">{disclosure.company} disclosure · <time dateTime={disclosure.publishedOn}>
                {date.format(new Date(disclosure.publishedOn))}</time></p>
            </div> : <>
            <div className="quote"><strong>{value(quote)}</strong>{quote.unit !== "%" && <span>{quote.unit}</span>}<Change quote={quote}/></div>
            {quote.id === tendies.id && <dl className="token-stats">
              <div><dt>Pool</dt><dd>{quote.market?.pair ?? "—"}</dd></div>
              <div><dt>Pool liquidity</dt><dd>{quote.market?.liquidity == null ? "—" : usd.format(quote.market.liquidity)}</dd></div>
              <div><dt>24h volume</dt><dd>{quote.market?.volume24h == null ? "—" : usd.format(quote.market.volume24h)}</dd></div>
              <div className="contract-detail"><dt>Contract</dt><dd><code>{tendies.contract}</code></dd></div>
            </dl>}
            <Chart key={quote.id} quote={quote}/>
            </>}
          </section>
          <Watchlist items={tracked} selectedId={instrument} compareChange={compareChange}
            onSelect={(id, moveFocus) => moveFocus || !sidebarOpen ? focusInstrument(id) : setInstrument(id)}
            renderPrice={item => item.disclosure ? valuationLabel(item.disclosure.valuationUsd) : value(item)} renderChange={item => <Change quote={item}/>}
            renderTrend={item => <Sparkline quote={item}/>}/>
          <aside className="sidebar" id="wire-panel" aria-label="Market context" tabIndex={-1}>
            <Wire official={officialWire}/>
          </aside>
        </div>
      </main>
    </div>
  </>;
}

createRoot(document.getElementById("root")!).render(<App/>);
