import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { finalCursor, queryOverview } from "./fixtures.js";
import "./style.css";

type Snapshot = ReturnType<typeof queryOverview>;
type Quote = Snapshot["quotes"][number];
const number = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const time = (at: number) => clock.format(at);
const value = (quote: Quote, amount = quote.value) => amount === null ? "—" :
  quote.unit === "%" ? number.format(amount) + "%" : number.format(amount);
const status = (quote: Quote) => !quote.observation ? "Unavailable" : quote.observation.isStale ? "Stale" :
  quote.observation.freshness === "live" ? "Intraday" : quote.observation.freshness;
const categories = ["Global", "Markets", "Geopolitics", "Crypto"];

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
  if (!points.length) return <div className="empty chart-empty">No observations available for {quote.name}.</div>;
  const low = Math.min(...points.map(point => point.value));
  const high = Math.max(...points.map(point => point.value));
  const selected = Math.min(pointIndex ?? points.length - 1, points.length - 1);
  const active = points[selected];
  const first = points[0];
  const last = points[points.length - 1];
  const x = (at: number) => 780 * (at - first.at) / (last.at - first.at || 1);
  const y = (amount: number) => 218 - 194 * (amount - low) / (high - low || 1);
  const line = points.map(point => x(point.at) + "," + y(point.value)).join(" ");
  return <div className="chart">
    <div className="chart-readout"><strong>{value(quote, active.value)} {quote.unit === "%" ? "" : quote.unit}</strong>
      <span>{status(quote) === "daily" ? date.format(active.at) + " · " : ""}{time(active.at)} UTC</span></div>
    <div className="chart-body">
      <svg viewBox="0 0 780 242" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="area" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="currentColor" stopOpacity=".19"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient></defs>
        {[24, 72.5, 121, 169.5, 218].map(level => <line key={level} className="gridline" x1="0" x2="780" y1={level} y2={level}/>)}
        <polygon points={"0,242 " + line + " 780,242"} fill="url(#area)"/>
        <polyline points={line} className="trace"/>
        <line className="marker" x1={x(active.at)} x2={x(active.at)} y1="0" y2="242"/>
      </svg>
      <div className="chart-axis">{[0, 1, 2, 3, 4].map(step => <span key={step}>{value(quote, high - step * (high - low) / 4)}</span>)}</div>
    </div>
    <div className="chart-times"><span>{status(quote) === "daily" ? date.format(first.at) : time(first.at)}</span>
      <span>{status(quote) === "daily" ? date.format(last.at) : time(last.at) + " UTC"}</span></div>
    <input type="range" min="0" max={points.length - 1} value={selected}
      aria-label="Inspect chart observations" aria-valuetext={value(quote, active.value) + " at " + date.format(active.at) + " " + time(active.at) + " UTC"}
      onChange={event => setPointIndex(Number(event.target.value))}/>
  </div>;
}

function Sparkline({ quote }: { quote: Quote }) {
  if (!quote.points.length) return null;
  const prices = quote.points.map(point => point.value);
  const low = Math.min(...prices);
  const span = Math.max(...prices) - low || 1;
  return <svg className={quote.change !== null && quote.change < 0 ? "down" : "up"} viewBox="0 0 68 20" width="68" height="20" aria-hidden="true">
    <polyline className="trace" points={prices.map((price, index) => (index * 67 / (prices.length - 1)) + "," + (18 - 16 * (price - low) / span)).join(" ")}/>
  </svg>;
}

function App() {
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [instrument, setInstrument] = useState("SPX");
  const [category, setCategory] = useState("Global");
  const [relatedOnly, setRelatedOnly] = useState(false);
  const [sort, setSort] = useState("default");
  const [theme, setTheme] = useState("system");
  const snapshot = queryOverview(cursor);
  const quote = snapshot.quotes.find(item => item.id === instrument)!;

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
  }, [theme]);

  const headlines = snapshot.news.filter(item =>
    (category === "Global" || item.category === category) && (!relatedOnly || item.instruments.includes(instrument)));
  const tracked = snapshot.quotes.filter(item => item.group !== "macro");
  if (sort === "symbol") tracked.sort((a, b) => a.id.localeCompare(b.id));
  if (sort === "change") tracked.sort((a, b) => (b.change ?? -Infinity) - (a.change ?? -Infinity));

  return <>
    <header className="bar"><div className="bar-inner">
      <h1>Market Overview</h1>
      <div className="controls">
        <span className="fixture"><i/> Synthetic data</span>
        <label className="visually-hidden" htmlFor="theme">Color theme</label>
        <select id="theme" value={theme} onChange={event => setTheme(event.target.value)}>
          <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
        </select>
      </div>
    </div></header>
    <main>
      <div className="session">
        <div><strong>Market session</strong><span className="session-time" aria-live="polite">{date.format(snapshot.asOf)} · {time(snapshot.asOf)} UTC</span></div>
        <div className="controls">
          <button onClick={() => { setCursor(0); setPlaying(true); }} disabled={cursor === 0 && !playing}>Restart</button>
          <button className="primary" onClick={() => {
            if (cursor === finalCursor) setCursor(0);
            setPlaying(!playing);
          }}>{playing ? "Pause" : cursor === finalCursor ? "Replay session" : cursor === 0 ? "Play session" : "Resume"}</button>
        </div>
      </div>
      <section aria-label="Macro markets" className="macro">
        {snapshot.quotes.filter(item => item.group === "macro").map(item =>
          <button key={item.id} aria-pressed={instrument === item.id} onClick={() => setInstrument(item.id)}>
            <span className="muted">{item.name}</span><strong>{value(item)}</strong><Change quote={item}/>
            <small>{status(item) === "daily" ? "Daily · " + date.format(item.observation!.observedAt).slice(0, 6) : item.unit}</small>
          </button>)}
      </section>
      <div className="dashboard">
        <section className="panel instrument" aria-labelledby="instrument-name">
          <div className="instrument-top">
            <div><span className="eyebrow">{quote.group} / {quote.id}</span><h2 id="instrument-name">{quote.name}</h2></div>
            <span className="pill">{status(quote)}</span>
          </div>
          <div className="quote"><strong>{value(quote)}</strong>{quote.unit !== "%" && <span>{quote.unit}</span>}<Change quote={quote}/></div>
          <p className="muted quote-meta">{quote.observation ? "Observed " + date.format(quote.observation.observedAt) + " · " + time(quote.observation.observedAt) + " UTC" : "No observed value"}
            {" · "}{quote.comparison}</p>
          <Chart key={quote.id} quote={quote}/>
          <div className="chart-foot"><span>{quote.id === "US10Y" ? "Daily observations" : "Intraday · session replay"}</span><span>{snapshot.source}</span></div>
        </section>
        <aside className="sidebar" aria-label="Market context">
          <section className="panel wire" aria-labelledby="wire-title">
            <div className="section-head"><h2 id="wire-title">Wire</h2><span className="muted">Latest first</span></div>
            <div className="filters" aria-label="Wire category">
              {categories.map(item => <button key={item} aria-pressed={category === item} onClick={() => setCategory(item)}>{item}</button>)}
            </div>
            <label className="related-filter"><input type="checkbox" checked={relatedOnly} onChange={event => setRelatedOnly(event.target.checked)}/> Related to {instrument}</label>
            <div aria-live="polite">
              {headlines.length === 0 && <p className="empty">No headlines match these filters.</p>}
              {headlines.map(item => <article key={item.id}>
                <div className="article-meta">{time(item.publishedAt)} UTC <span>·</span> {item.category}</div>
                <details>
                  <summary>{item.title}</summary>
                  <p>{item.source} · Fictional reporting. Related instruments</p>
                  <div className="controls">{item.instruments.map(id => <button key={id} onClick={() => setInstrument(id)}>{id}</button>)}</div>
                </details>
              </article>)}
            </div>
          </section>
          <section className="panel discovery" aria-labelledby="chain-title">
            <div className="section-head"><h2 id="chain-title">Token discovery</h2><span className="muted">Robinhood Chain</span></div>
            {snapshot.trackedTokens.map(token => <div className="tracked-token" key={token.id}>
              <div className="token-mark" aria-hidden="true">T</div>
              <div className="token-info"><h3>{token.name}</h3>
                <code title={token.contract}>{token.contract.slice(0, 8)}…{token.contract.slice(-6)}</code>
              </div>
              <a className="glass-link" href={token.sourceUrl} aria-label={`View ${token.name} on ${token.source}`}>
                {token.source} <span aria-hidden="true">↗</span>
              </a>
            </div>)}
            <h3 className="launch-label">Simulated launches</h3>
            <ul aria-live="polite">{snapshot.launches.map(item => <li key={item.id}>
              <div><strong>{item.symbol}</strong><small>{item.name} · {time(item.observedAt)} UTC</small></div>
              <div><strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(item.liquidity)}</strong><small>Liquidity</small></div>
            </li>)}</ul>
          </section>
        </aside>
        <section className="panel watchlist" aria-labelledby="watch-title">
          <div className="section-head"><h2 id="watch-title">Watchlist</h2><label>Sort <select value={sort} onChange={event => setSort(event.target.value)}><option value="default">Default</option><option value="symbol">Symbol</option><option value="change">Change</option></select></label></div>
          <table><thead><tr><th scope="col">Instrument</th><th scope="col">Price (USD)</th><th scope="col">Change</th><th scope="col" className="trend">Session</th><th scope="col">Freshness</th></tr></thead>
            <tbody>{tracked.map(item => <tr key={item.id} className={item.id === instrument ? "selected" : ""}>
              <th scope="row"><button aria-pressed={item.id === instrument} onClick={() => setInstrument(item.id)}>{item.id}<small>{item.name}</small></button></th>
              <td>{value(item)}</td><td><Change quote={item}/></td><td className="trend"><Sparkline quote={item}/></td>
              <td className="muted"><span className="status-text">{status(item)}</span>{item.observation && <small>{time(item.observation.observedAt)} UTC</small>}</td>
            </tr>)}</tbody></table>
        </section>
      </div>
    </main>
  </>;
}

createRoot(document.getElementById("root")!).render(<App/>);
