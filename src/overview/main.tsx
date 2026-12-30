import { instrumentProfileId, normalizeAssetId } from "../research/asset-identity.js";
import { AssetProfileDialog } from "./AssetProfile.js";
import { type BookLevel } from "./ActivityPanel.js";
import { LiveOrderBook } from "./LiveOrderBook.js";
import { usePanel } from "./PanelHandle.js";
import type { ReactNode } from "react";
import type { AlphaTab } from "./Alpha.js";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { cloudflarePublishedClose, publishedCloseSource } from "../market/published-equity-close.js";
import { equityChangeUnavailable, intradayComparison, sessionCloseComparison, withSessionComparison } from "../market/equity-comparison.js";
import { queryCompanyValuations } from "../market/company-valuations.js";
import { defaultTradeTicker, fixtureTicker, perpetualMarket, stockTokenPair } from "../market/venue-markets.js";
import { dailyMacroIds, instruments, liveSources, ribbonIds, tendies, treasuryIds } from "../market/instruments.js";
import { rankMovers } from "../market/movers.js";
import { SearchIcon, TickerSearch } from "./TickerSearch.js";
import { hasCompanyNews } from "../market/company-news.js";
import { ReleaseCalendar } from "./ReleaseCalendar.js";
import { CompanyNews } from "./CompanyNews.js";
import { HistoryPlot } from "./HistoryPlot.js";
import { ChartPanel, InstrumentTitle, MarketReading } from "./MarketCard.js";
import type { ChartStyle, MarketReadingProps } from "./MarketCard.js";
import { AssetMark } from "./AssetMark.js";
import { CompanyProfile } from "./CompanyProfile.js";
import { profileIssuer } from "../research/coverage.js";
import { Watchlist } from "./Watchlist.js";
import { Wire } from "./Wire.js";
import { Skeleton, ViewSkeleton } from "./Skeleton.js";
import { BrowserWalletProvider, HeaderWalletButton } from "./WalletPicker.js";
import type { MacroReleases } from "./ReleaseCalendar.js";
import type { OfficialWire } from "./Wire.js";
import "@fontsource-variable/inter";
import "./style.css";

type Market = {
  pool: string;
  pair: string;
  liquidity: number | null;
  volume24h: number | null;
};
const privatePricing = queryCompanyValuations(undefined);
const compactUsd = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2,
});
const valuationBasis: Record<string, string> = {
  funding: "Funding valuation", funding_post_money: "Post-money funding valuation",
  employee_tender_implied: "Employee tender valuation", reported_secondary: "Reported secondary-sale valuation",
  reported_funding: "Reported initial funding close",
};
const privateCompanies = privatePricing.valuations
  .filter(record => !record.symbol)
  .map(record => ({
    id: record.companyId, name: record.company, group: "private", unit: "USD", disclosure: record,
  }));

function valuationLabel(amount: number) {
  return compactUsd.format(amount);
}

type MarketCap = {
  valueUsd: number; basis: "shares" | "circulating_supply" | "reported"; observedAt: number;
  source: string; sourceUrl: string; units?: number; unitsObservedAt?: number; priceSource?: string;
  license?: { name: string; url: string };
};

type Quote = {
  disclosure?: typeof privateCompanies[number]["disclosure"];
  shareMark?: typeof privatePricing.sharePrices[number];
  id: string; name: string; group: string; unit: string;
  tracksBenchmark?: string;
  value: number | null; change: number | null; changeUnit: string; comparison: string;
  comparisonWindow?: { from: number; to: number } | null;
  referenceChange?: { value: number; comparison: string; window: { from: number; to: number } | null };
  intradayChange?: { value: number; comparison: string; window: { from: number; to: number } };
  sessionDate?: string;
  points: { at: number; value: number }[];
  observation: { source: string; observedAt: number | null; freshness: string; isStale: boolean; retrievedAt?: number | null } | null;
  state?: "available" | "unavailable" | "no-market" | "loading" | "unconnected";
  source?: string;
  sourceUrl?: string;
  market?: Market;
  marketCap?: MarketCap;
};
type LiveQuote = Pick<Quote, "id" | "state" | "source"> & Partial<Pick<Quote,
  "value" | "change" | "changeUnit" | "comparison" | "comparisonWindow" | "referenceChange" | "intradayChange" | "sessionDate" |
  "points" | "observation" | "market" | "marketCap" | "sourceUrl">>;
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
function quoteStatus(quote: Quote) {
  if (quote.state === "unconnected") return "No feed";
  if (quote.state === "loading") return "Loading";
  if (quote.state === "no-market") return "No active pool";
  if (!quote.observation) return "Unavailable";
  return quote.observation.isStale ? "Last known" : null;
}

function observationLabel(quote: Quote, compact = false) {
  const observed = quote.observation;
  if (!observed) return null;
  const formatDate = compact ? shortDate.format : date.format;
  if (observed.observedAt !== null) {
    const day = formatDate(observed.freshness === "daily" && quote.sessionDate ?
      Date.parse(quote.sessionDate) : observed.observedAt);
    if (observed.freshness === "daily") return compact ? day : "As of " + day;
    return (compact ? "" : "Observed ") + day + " · " + time(observed.observedAt) + " UTC";
  }
  return observed.retrievedAt ? "Retrieved " + formatDate(observed.retrievedAt) + " · " +
    time(observed.retrievedAt) + " UTC" : "Observation time unavailable";
}

function providerLabel(source?: string | null) {
  if (isAlpacaHistory(source)) return "Alpaca SIP";
  if (source === publishedCloseSource) return "Reported close";
  if (source === "Chainlink equity reference") return "Chainlink reference";
  return source;
}

function quoteMetadata(quote: Quote, compact = false) {
  return [!compact && quote.value !== null ? providerLabel(quote.observation?.source ?? quote.source) : null,
    quoteStatus(quote), observationLabel(quote, compact)].filter(Boolean).join(" · ");
}
const ribbonNames: Record<string, string> = { XAU: "Gold", WTI: "WTI", US10Y: "US 10Y" };
const providers: Record<string, string> = liveSources;

function Change({ quote }: { quote: Quote }) {
  const { change, changeUnit } = quote;
  if (change === null) {
    const reason = quote.disclosure
      ? "No trading-session change for a private valuation"
      : quote.group === "equity" ? equityChangeUnavailable : "Comparison observation unavailable";
    return <abbr className="missing-comparison" title={reason} aria-label={reason}>—</abbr>;
  }
  if (change === 0) return <span className="muted">{changeUnit === "bp" ? "0 bp" : "0.00%"}</span>;
  const digits = changeUnit === "bp" ? 0 : 2;
  return <span className={change >= 0 ? "up" : "down"}>
    {change >= 0 ? "+" : "−"}{Math.abs(change).toFixed(digits)}{changeUnit === "bp" ? " bp" : "%"}
  </span>;
}

const curveLabels: Record<string, string> = {
  US3M: "3M", US2Y: "2Y", US3Y: "3Y", US5Y: "5Y", US10Y: "10Y", US30Y: "30Y",
  US10Y2Y: "10Y − 2Y", US10Y3M: "10Y − 3M", WTI: "WTI spot", BRENT: "Brent spot",
};

function MacroSeries({ group, quotes, selected, onSelect }: {
  group: "treasury" | "oil"; quotes: Quote[]; selected: string; onSelect: (id: string) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = rail.current;
    const button = row?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!row || !button) return;
    const left = button.offsetLeft - 3;
    const right = button.offsetLeft + button.offsetWidth + 3;
    if (left < row.scrollLeft) row.scrollLeft = left;
    else if (right > row.scrollLeft + row.clientWidth) row.scrollLeft = right - row.clientWidth;
  }, [selected]);
  const ids = group === "treasury" ? treasuryIds : ["WTI", "BRENT"];
  return <div className="macro-series" ref={rail} role="group"
    aria-label={group === "treasury" ? "Treasury yields and spreads" : "Crude oil benchmarks"}>
    {ids.map(id => {
      const quote = quotes.find(item => item.id === id)!;
      const label = curveLabels[id];
      const reading = value(quote) + (quote.value !== null && quote.unit === "bp" ? " bp" : "");
      return <button key={id} type="button" aria-pressed={id === selected}
        aria-label={label + " · " + reading} title={[quote.name, reading, quoteMetadata(quote, true)].join(" · ")}
        onClick={() => onSelect(id)}>
        <span>{label}</span><strong>{reading}</strong>
      </button>;
    })}
  </div>;
}

function displayedChange(quote: Quote): Quote {
  const intraday = quote.intradayChange;
  if (!intraday || intraday.window?.to == null || intraday.window.to !== quote.observation?.observedAt) return quote;
  return { ...quote, change: intraday.value, comparison: intraday.comparison,
    comparisonWindow: intraday.window, sessionDate: undefined };
}

function WatchlistChange({ quote }: { quote: Quote }) {
  if (quote.change === null) return <Change quote={quote}/>;
  const end = quote.comparisonWindow?.to ?? quote.observation?.observedAt;
  const isSessionClose = quote.comparison === sessionCloseComparison;
  const dated = end != null && (isSessionClose || quote.observation?.isStale || Date.now() - end > 86_400_000);
  const kind = isSessionClose ? "Close" : null;
  const tooltip = [quote.comparison, end != null ? dateStamp(end) : null,
    quote.sessionDate && "Session " + quote.sessionDate, providerLabel(quote.source)].filter(Boolean).join(" · ");
  return <span title={tooltip}>
    <Change quote={quote}/>
    {dated && <small className="watchlist-move-date">
      {kind && <span className="watchlist-move-kind">{kind} · </span>}
      {shortDate.format(quote.sessionDate ? Date.parse(quote.sessionDate) : end)}
    </small>}
    {tooltip && <span className="visually-hidden"> · {tooltip}</span>}
  </span>;
}

function UpdatingPrice({ amount, children }: { amount: number | null; children: ReactNode }) {
  const element = useRef<HTMLSpanElement>(null);
  const previous = useRef(amount);
  useEffect(() => {
    const before = previous.current;
    previous.current = amount;
    if (amount === null || before === null || before === amount ||
        matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const color = amount > before ? "var(--up)" : "var(--down)";
    const pulse = element.current?.animate(
      [{ backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)` }, { backgroundColor: "transparent" }],
      { duration: 500, easing: "ease-out" },
    );
    return () => pulse?.cancel();
  }, [amount]);
  return <span className="updating-price" ref={element}>{children}</span>;
}

function MarketMovers({ quotes, onSelect }: { quotes: Quote[]; onSelect: (id: string, mode?: MarketMode) => void }) {
  const percentageQuotes = quotes.filter(quote => quote.changeUnit === "%");
  const stocks = percentageQuotes.filter(quote => quote.group === "equity");
  const activeWindow = (candidates: Quote[]) => rankMovers(candidates, 1).groups
    .find(group => group.gainers.length || group.losers.length);
  const stockMoves = activeWindow(stocks.map(displayedChange).filter(quote => quote.comparison === intradayComparison)) ??
    activeWindow(stocks.filter(quote => quote.comparison === sessionCloseComparison));
  const moves = stockMoves ?? activeWindow(percentageQuotes.filter(quote => quote.group === "crypto"));
  if (!moves) return null;
  const windowLabel = `${stockMoves ? "Stocks" : "Crypto"} · ${moves.comparison} · ${dateStamp(moves.from)} → ${dateStamp(moves.to)}`;
  return <div className="reference-moves" role="group" aria-label={"Movers · " + windowLabel}>
    <span title={windowLabel}>Movers</span>
    {[...moves.gainers, ...moves.losers].map(quote => <button type="button" key={quote.id}
      title={quote.name + " · " + windowLabel}
      onClick={() => onSelect(quote.id, stockMoves ? "listed" : undefined)}>
      {quote.id} <Change quote={quote}/>
    </button>)}
  </div>;
}

const chartRanges = ["1D", "1W", "1M", "ALL"] as const;
type ChartRange = typeof chartRanges[number];
const perpetualChartRanges = ["1D", "1W", "1M"] as const;
type PerpetualContext = {
  market: string;
  settlementAsset: string;
  quote: { mark: number; oracle: number | null; fundingRate: number | null; receivedAt: number } | null;
  book: { bid: number; ask: number; observedAt: number; bids?: BookLevel[]; asks?: BookLevel[] } | null;
};
type History = {
  id: string;
  range: ChartRange;
  state: "available" | "partial" | "unavailable";
  kind: "oracle" | "daily" | "swap" | "candles" | null;
  candles?: { at: number; open: number; high: number; low: number; close: number; volume: number; closeAt?: number }[];
  interval?: string;
  unit: string;
  source: string | null;
  sourceUrl?: string;
  license?: { name: string; url: string };
  retainedAt?: number;
  emptyReason?: string;
  perpetual?: PerpetualContext;
  session?: "regular" | "provider-daily";
  points: Quote["points"];
  coverage: {
    requestedFrom: number | null; requestedTo: number;
    observedFrom: number | null; observedTo: number | null; samplingFrom?: number;
    missingBars?: number; lastSuccessAt?: number | null; nextUpdateAt?: number | null;
  };
};

const dailyHistory = new Set(dailyMacroIds);
const cryptoArchive = new Set(["BTC", "ETH", "SOL", "HYPE"]);
const recentWindow = { "1D": 1, "1W": 7, "1M": 31, ALL: Infinity };

function historyKey(id: string, range: ChartRange) {
  const version = range === "ALL" && cryptoArchive.has(id) ? "v2" : "v1";
  return `terminal-history-${version}:${id}:${range}`;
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

function recentHistoryPreview(quote: Quote, range: ChartRange, unit: string, isTendies: boolean) {
  const cutoff = Date.now() - recentWindow[range] * 86_400_000;
  const recent = isTendies ? [] : quote.points.filter(point => point.at >= cutoff);
  return chartRanges.filter(candidate => recentWindow[candidate] > recentWindow[range] &&
    !(candidate === "ALL" && cryptoArchive.has(quote.id)))
    .reduce((best, candidate) => {
      const points = savedHistory(quote.id, candidate, unit)?.points.filter(point => point.at >= cutoff) ?? [];
      return points.length > best.length ? points : best;
    }, recent);
}

function ChartRanges({ range, ranges, recent, onSelect }: {
  range: ChartRange | null; ranges: readonly ChartRange[]; recent?: boolean;
  onSelect: (range: ChartRange | null) => void;
}) {
  return <div className="chart-ranges" role="group" aria-label="Chart range">
    {recent && <button type="button" aria-pressed={range === null} onClick={() => onSelect(null)}>Recent</button>}
    {ranges.map(item => <button key={item} type="button" aria-pressed={range === item}
      title={item === "ALL" ? "All available history" : undefined}
      onClick={() => onSelect(item)}>{item === "ALL" ? "All" : item}</button>)}
  </div>;
}

function QuoteSourceDetails({ quote }: { quote: Quote }) {
  const stamp = quote.observation?.observedAt ?? quote.observation?.retrievedAt;
  return <>
    {quote.source && <div><dt>Quote provider</dt><dd>{quote.sourceUrl
      ? <a href={quote.sourceUrl}>{providerLabel(quote.source)}</a> : providerLabel(quote.source)}</dd></div>}
    {stamp != null && <div><dt>{quote.observation?.observedAt == null ? "Quote retrieved" : "Quote as of"}</dt>
      <dd>{dateStamp(stamp)}{quote.observation?.isStale ? " · Last known" : ""}</dd></div>}
    {quote.comparison && <div><dt>Comparison</dt><dd>{quote.comparison}</dd></div>}
  </>;
}

function isAlpacaHistory(source?: string | null) {
  return source?.startsWith("Alpaca SIP") === true;
}

function matchesHistoryUnit(history: History, group: string, unit: string) {
  return history.unit === unit || (group === "crypto" && history.kind === "candles" && history.unit === "USDC");
}

type PerpetualSnapshot = PerpetualContext & Pick<History, "id" | "range" | "interval" | "unit" |
  "source" | "state" | "retainedAt" | "coverage"> & { candles: NonNullable<History["candles"]> };

function perpetualHistory(snapshot: PerpetualSnapshot, market: string, ticker: string): History {
  if (snapshot.market !== market || !Array.isArray(snapshot.candles) || !snapshot.coverage) {
    throw new Error("Unexpected perpetual history");
  }
  const { market: coin, settlementAsset, quote, book, ...series } = snapshot;
  return { ...series, id: series.id ?? ticker, kind: "candles", perpetual: { market: coin, settlementAsset, quote, book },
    sourceUrl: "https://app.hyperliquid.xyz/trade/" + coin,
    points: series.candles.map(candle => ({ at: candle.at, value: candle.close })),
    coverage: { ...series.coverage, observedFrom: series.candles[0]?.at ?? null,
      observedTo: series.candles.at(-1)?.at ?? null } };
}

const fundingRateLabel = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 4 });

function PerpetualSourceDetails({ market }: { market: PerpetualContext }) {
  const { quote, book, settlementAsset } = market;
  return <>
    <div><dt>Settlement</dt><dd>{settlementAsset}</dd></div>
    {quote && <div><dt>Mark retrieved</dt><dd>{dateStamp(quote.receivedAt)}</dd></div>}
    {quote?.oracle != null && <div><dt>Oracle</dt><dd>{number.format(quote.oracle)} USD</dd></div>}
    {quote?.fundingRate != null && <div><dt>Hourly funding</dt><dd>{fundingRateLabel.format(quote.fundingRate)}</dd></div>}
    {book && <div><dt>Best bid / ask</dt><dd>{number.format(book.bid)} / {number.format(book.ask)} USD</dd></div>}
    {book && <div><dt>Order book as of</dt><dd>{dateStamp(book.observedAt)}</dd></div>}
  </>;
}

function Chart({ quote, external, perpetual, liveDepth, alpaca, onUnavailable, summary, sourceSelector, context, seriesLabel, marketCap }: {
  quote: Quote; external?: { href: string; label: string; always?: boolean }; perpetual?: string; liveDepth?: boolean; alpaca?: boolean;
  onUnavailable?: (id: string) => void; summary: MarketReadingProps; sourceSelector?: ReactNode; context?: ReactNode;
  seriesLabel?: string; marketCap?: MarketCap;
}) {
  const isTendies = quote.id === tendies.id;
  const daily = dailyHistory.has(quote.id);
  const supported = Boolean(perpetual || alpaca) || Object.hasOwn(providers, quote.id) || quote.source === "Massive" || isAlpacaHistory(quote.source);
  const [range, setRange] = useState<ChartRange | null>(() => supported ? (daily ? "1M" : "1W") : null);
  const unit = isTendies ? "WETH" : quote.unit;
  const [history, setHistory] = useState<History | "error" | null>(() => perpetual ? null : savedHistory(quote.id, range, unit));
  const [alternate, setAlternate] = useState<History | null>(null);
  const [chartStyle, setChartStyle] = useState<ChartStyle>(quote.tracksBenchmark && !perpetual ? "line" : "candles");
  const [attempt, setAttempt] = useState(0);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(range !== null);
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    if (!range) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ id: quote.id, range });
    if (!perpetual) params.set("chart", "1");
    const endpoint = perpetual ? "/api/hyperliquid/perpetual?" : "/api/history?";
    let timer: number;
    let waitingTimer: number;
    let recheckedStale = false;
    async function load() {
      let delay = perpetual ? 45_000 : 60_000;
      try {
        if (document.hidden) return;
        setRefreshing(true);
        setWaiting(false);
        waitingTimer = window.setTimeout(() => setWaiting(true), 2000);
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
        const response = await fetch(endpoint + params, { signal });
        if (!response.ok) throw new Error("History is unavailable");
        const payload = await response.json();
        const result: History = perpetual ? perpetualHistory(payload, perpetual, quote.id) : payload;
        if (result.id !== quote.id || result.range !== range ||
            !matchesHistoryUnit(result, quote.group, unit) ||
            !result.coverage || !Array.isArray(result.points)) throw new Error("Unexpected history response");
        if (result.emptyReason === "feed" && !result.points.length) throw new Error("History feed is unavailable");
        if (!controller.signal.aborted) {
          const saved = perpetual ? null : savedHistory(quote.id, range, unit);
          const sameBasis = saved?.source === result.source && saved?.kind === result.kind;
          const useSaved = saved && (sameBasis || !result.source) && (!result.points.length ||
            ((result.coverage.observedTo ?? 0) <= (saved.coverage.observedTo ?? 0) &&
              (result.points.length < saved.points.length || result.retainedAt)));
          setHistory(useSaved ? { ...saved, retainedAt: saved.retainedAt ?? saved.coverage.requestedTo } : result);
          if (!useSaved && result.points.length && (result.kind !== "candles" || isAlpacaHistory(result.source))) {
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
          if (isAlpacaHistory(result.source) && !result.points.length && !useSaved) {
            const fallbackRange = range === "1W" ? "1M" : "1W";
            const cached = savedHistory(quote.id, fallbackRange, unit);
            if (cached && isAlpacaHistory(cached.source)) setAlternate(cached);
            const fallback = await fetch("/api/history?" + new URLSearchParams({ id: quote.id, range: fallbackRange }), { signal }).catch(() => null);
            const available: History | null = fallback?.ok ? await fallback.json().catch(() => null) : null;
            if (!controller.signal.aborted && available?.id === quote.id && available.range === fallbackRange &&
                available.unit === unit && isAlpacaHistory(available.source) && available.points?.length) setAlternate(available);
          }
        }
      } catch {
        if (!controller.signal.aborted) {
          setHistory(previous => previous && previous !== "error" && previous.id === quote.id &&
            previous.range === range && previous.points.length ? previous : "error");
          setRefreshFailed(true);
        }
      } finally {
        window.clearTimeout(waitingTimer);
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
      window.clearTimeout(waitingTimer);
    };
  }, [quote.id, quote.group, unit, range, attempt, perpetual]);

  useEffect(() => {
    if (!refreshing && (history === "error" || (history && !history.points.length))) onUnavailable?.(quote.id);
  }, [history, refreshing, quote.id, onUnavailable]);

  function selectRange(next: ChartRange | null) {
    if (next === range) return;
    setHistory(perpetual ? null : savedHistory(quote.id, next, unit));
    setAlternate(null);
    setRefreshFailed(false);
    setRefreshing(next !== null);
    setWaiting(false);
    setRange(next);
  }

  const requested = history !== "error" && history?.id === quote.id && history.range === range ? history : null;
  const archivedRange = range === "ALL" && cryptoArchive.has(quote.id);
  const fallback = range && requested && !requested.points.length && alternate?.id === quote.id && alternate.range !== range
    ? alternate : null;
  const current = fallback ?? requested;
  const previewPoints = range && !perpetual && !archivedRange && !current?.points.length
    ? recentHistoryPreview(quote, range, unit, isTendies) : [];
  const preview = previewPoints.length > 0;
  const candles = current?.candles?.length ? current.candles : undefined;
  const closingBars = chartStyle === "line" ? candles : undefined;
  const points = closingBars ? closingBars.map(bar => ({ at: bar.closeAt ?? bar.at, value: bar.close })) :
    !range ? quote.points : preview ? previewPoints : current?.points ?? [];
  const coverage = current?.coverage;
  const archiveLoaded = archivedRange && current?.kind === "daily";
  const showDailyDates = daily || archiveLoaded;
  const chartUnit = current?.unit ?? (range ? unit : quote.unit);
  const compactPrice = quote.id === tendies.id;
  const formatPrice = useCallback((amount: number) => chartUnit === "WETH" || compactPrice || (archiveLoaded && amount > 0 && amount < 1)
    ? tokenPrice.format(amount) : chartUnit === "%" ? number.format(amount) + "%" : number.format(amount),
  [chartUnit, compactPrice, archiveLoaded]);
  const loading = range !== null && (history === null || refreshing);
  const unavailable = history === "error" || current?.emptyReason === "feed";
  const latestCandleClose = current?.candles?.at(-1)?.closeAt;
  const statusMessage = [
    seriesLabel, providerLabel(current?.source) ?? (perpetual ? "Hyperliquid" : null),
    perpetual ? "Perpetual" : isTendies ? "TENDIES / WETH" : archiveLoaded ? "Daily USD reference prices" :
      daily ? "Daily observations" : null,
    current?.interval,
    current?.session === "regular" ? "Regular session" : null,
    closingBars ? "Bar closes" : null,
  ].filter(Boolean).join(" · ");
  const rangeLabel = range === "ALL" ? "full" : range;
  const activity = refreshing ? (waiting && points.length ? "Refreshing…" : `Loading ${rangeLabel} history…`) : null;
  const requestStatus = requested?.emptyReason === "rate_limited" ? "Provider rate limited" :
    requested?.emptyReason === "pending_collection" ? "History queued" : null;
  const coverageStart = isTendies && coverage?.samplingFrom != null && coverage.requestedFrom != null &&
    coverage.samplingFrom > coverage.requestedFrom ? "Coverage starts " + shortDate.format(coverage.samplingFrom) : null;
  const partialMessage = fallback ? "Showing " + fallback.range + " Alpaca history" : preview ? "Recent preview" :
    current?.retainedAt || (refreshFailed && points.length && range) ? "Last-known history" :
      refreshing && current?.points.length ? "Saved history" :
        current?.emptyReason === "pending_collection" ? null :
          current?.emptyReason === "no_completed_bars" ? "No completed bars" :
            current?.coverage.missingBars && (perpetual || current.emptyReason === "missing_bars") ?
              `${current.coverage.missingBars} missing bars` :
        current?.points.length === 1 ? "1 observation in this range" :
          current?.state === "partial" ? coverageStart ?? "Partial history" : null;
  const canRetry = !refreshing && (unavailable || refreshFailed);
  const basis = current?.kind === "candles" ?
    (perpetual ? "Completed perpetual trades in USD. Mark and oracle are reference prices." : isAlpacaHistory(current.source) ? current.session === "regular"
      ? "Regular-session consolidated bars. Split-adjusted with a 16-minute publication cutoff."
      : current.session === "provider-daily"
        ? "Split-adjusted regular-session closes with a 16-minute publication cutoff."
        : "Split-adjusted consolidated trades with a 16-minute publication cutoff. Intraday bars may include extended hours." :
      current.source === "Massive" ? "Split-adjusted trade bars. May include extended-hours trading." :
        isTendies ? "Trades in the Uniswap pool, in WETH per TENDIES. Only finalized blocks are included." :
          "Completed spot trade bars · " + chartUnit) :
    current?.kind === "swap" ? "Pool price after sampled swaps, in WETH per TENDIES." :
    current?.kind === "oracle" ? "Sampled reference-price updates from the active Chainlink feed phase." :
      archiveLoaded ? "Coin Metrics PriceUSD. Sampled daily reference prices retain highs and lows." :
      current?.kind === "daily" && range === "ALL" ? "Published daily observations sampled to retain highs and lows." :
        current?.kind === "daily" ? "Published daily observations." : null;

  const single = points.length === 1 && !current?.candles?.length;
  const market = current?.perpetual;
  const reading = perpetual ? {
    amount: market?.quote ? number.format(market.quote.mark) : null,
    unit: "USD",
    source: ["Hyperliquid perpetual", perpetual, current?.retainedAt || refreshFailed ? "Last known" : null]
      .filter(Boolean).join(" · "),
  } : summary;
  const capLabel = perpetual ? "Underlying market cap" : marketCap?.basis === "reported" ? "Market cap" : "Est. market cap";
  return <>
    <MarketReading {...reading} controls={sourceSelector} source={marketCap ? <>
      {reading.source && <>{reading.source} · </>}
      <span className="quote-cap">{capLabel} <strong>{valuationLabel(marketCap.valueUsd)}</strong></span>
    </> : reading.source}/>
    {context}
    <ChartPanel compact={single}
    status={[statusMessage, requestStatus, partialMessage === requestStatus ? null : partialMessage,
      range === "ALL" && coverage?.observedFrom != null ? "From " + date.format(coverage.observedFrom) : null,
      points.length > 0 && !current?.points.length && refreshing ? activity : null].filter(Boolean).join(" · ")}
    controls={supported && <ChartRanges range={range} ranges={perpetual ? perpetualChartRanges : chartRanges}
      recent={!isTendies && !perpetual} onSelect={selectRange}/>}
    styleControl={candles && { value: chartStyle, onChange: setChartStyle }}
    sourceDetails={<>
      {!perpetual && <QuoteSourceDetails quote={quote}/>}
      {marketCap && <>
        <div><dt>Market cap source</dt><dd><a href={marketCap.sourceUrl}>{marketCap.source}</a>
          {marketCap.license && <> · <a href={marketCap.license.url}>{marketCap.license.name}</a></>}
        </dd></div>
        {marketCap.units !== undefined && marketCap.unitsObservedAt !== undefined &&
          <div><dt>{marketCap.basis === "shares" ? "Reported shares outstanding" : "Circulating supply"}</dt>
            <dd>{marketCap.units.toLocaleString("en-US", { maximumFractionDigits: 0 })} · {
              marketCap.basis === "shares" ? date.format(marketCap.unitsObservedAt) : dateStamp(marketCap.unitsObservedAt)}</dd>
          </div>}
        <div><dt>{marketCap.priceSource ? "Price used for market cap" : "Market cap date"}</dt>
          <dd>{marketCap.priceSource && <>{providerLabel(marketCap.priceSource)} · </>}
            {marketCap.priceSource ? dateStamp(marketCap.observedAt) : date.format(marketCap.observedAt)}</dd></div>
        {marketCap.basis === "shares" && <div><dt>Market cap calculation</dt>
          <dd>Listed share price applied to all reported shares.</dd></div>}
      </>}
      {current?.source && <div><dt>History provider</dt><dd>{current.sourceUrl
        ? <a href={current.sourceUrl} target="_blank" rel="noreferrer">{providerLabel(current.source)}</a> : providerLabel(current.source)}</dd></div>}
      {current?.license && <div><dt>History license</dt><dd>
        <a href={current.license.url} target="_blank" rel="noreferrer">{current.license.name}</a>
      </dd></div>}
      {basis && <div><dt>History basis</dt><dd>{basis}</dd></div>}
      {market && <PerpetualSourceDetails market={market}/>}
      {coverage?.observedFrom != null && coverage.observedTo != null && <div><dt>History dates</dt><dd>
        {date.format(coverage.observedFrom)}{coverage.observedTo !== coverage.observedFrom && " – " + date.format(coverage.observedTo)}
      </dd></div>}
      {latestCandleClose != null && <div><dt>Latest bar closed</dt><dd>{dateStamp(latestCandleClose)}</dd></div>}
      {current?.retainedAt && <div><dt>Stored through</dt><dd>{dateStamp(current.retainedAt)}</dd></div>}
      {external && !external.always && points.length > 0 && <div><dt>External chart</dt>
        <dd><a href={external.href}>{external.label}</a></dd></div>}
      {points.length > 1 && <div><dt>Chart library</dt><dd>TradingView Lightweight Charts™ · Copyright © 2025 TradingView, Inc.</dd></div>}
    </>}
    footer={(canRetry || (external && (external.always || (!points.length && !loading)))) && <div className="chart-retry">
      {canRetry && points.length > 0 && <span>Couldn’t update history.</span>}
      {canRetry && <button type="button" onClick={() => { setWaiting(false); setRefreshing(true); setAttempt(value => value + 1); }}>
        Retry history
      </button>}
      {external && (external.always || !points.length) && <a href={external.href}>{external.label}</a>}
    </div>}>
    {single ? <div className="chart-readout">
      <strong>{formatPrice(points[0].value)}{chartUnit === "%" ? "" : " " + chartUnit}</strong>
      <span>{showDailyDates ? date.format(points[0].at) : dateStamp(points[0].at)}</span>
    </div> : points.length ? <HistoryPlot key={current?.range ?? range ?? "recent"} points={points} candles={closingBars ? undefined : candles} preview={preview}
      daily={showDailyDates || current?.interval === "1d" || current?.interval === "1mo"}
      unit={chartUnit === "%" ? "" : " " + chartUnit} formatPrice={formatPrice}
      formatTime={showDailyDates ? date.format : dateStamp}/> :
      loading ? <Skeleton label={`Loading ${rangeLabel} history`} className="skeleton-plot"><span/></Skeleton> :
      <div className="empty chart-empty" role="status">
        <span>{unavailable ? "History is temporarily unavailable." :
          range ? "No observations in this range." : quote.state === "loading" ? "Retrieving observations…" :
            "No observations available for " + quote.name + "."}</span>
      </div>}
    </ChartPanel>
    {perpetual && <LiveOrderBook active={Boolean(liveDepth)} key={perpetual} market={perpetual} retained={market?.book ?? null}/>}
  </>;
}

const trendDay = 86_400_000;

function trendPoints(history: History | null, end: number) {
  const points = history?.points.filter(point =>
    Number.isFinite(point?.value) && point.at >= end - 7 * trendDay && point.at <= end)
    .toSorted((a, b) => a.at - b.at) ?? [];
  if (points.length < 3) return [];
  const first = points[0];
  const last = points.at(-1)!;
  return last.at - first.at >= 3.5 * trendDay && end - last.at <= 4 * trendDay ? points : [];
}

function Sparkline({ quote, equityHistoryEnabled }: { quote: Quote; equityHistoryEnabled: boolean }) {
  const slot = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [history, setHistory] = useState<History | null>(null);
  const id = quote.id;
  const unit = id === tendies.id ? "WETH" : quote.unit;
  const supported = !quote.disclosure && (
    (quote.state === "available" && quote.source !== publishedCloseSource) ||
    (quote.group === "equity" && equityHistoryEnabled)
  );

  useEffect(() => {
    if (!supported || !slot.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(slot.current);
    return () => observer.disconnect();
  }, [supported]);

  useEffect(() => {
    if (!supported || !visible) return;
    const controller = new AbortController();
    const cached = savedHistory(id, "1W", unit);
    if (trendPoints(cached, Date.now()).length) setHistory(cached);
    const stagger = (1 + instruments.findIndex(item => item.id === id)) * 180;
    let failures = 0;
    let timer: number;
    async function refresh() {
      let wait = 15_000;
      try {
        if (document.hidden) return;
        const params = new URLSearchParams({ id, range: "1W" });
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
        const response = await fetch("/api/history?" + params, { signal });
        if (!response.ok) throw new Error("Trend history unavailable");
        const result: History = await response.json();
        if (controller.signal.aborted || result.id !== id || result.range !== "1W" || !matchesHistoryUnit(result, quote.group, unit) ||
            !Number.isFinite(result.coverage?.requestedTo) || !Array.isArray(result.points) ||
            !trendPoints(result, Date.now()).length) throw new Error("Insufficient trend history");
        setHistory(last => !last || (result.coverage.observedTo ?? 0) >= (last.coverage.observedTo ?? 0) ? result : last);
        wait = result.retainedAt ? 15_000 : 15 * 60_000;
        failures = 0;
      } catch {
        failures += 1;
        wait = failures <= 3 ? 4000 * 2 ** (failures - 1) : 60_000;
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(refresh, wait + stagger);
      }
    }
    timer = window.setTimeout(refresh, stagger);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [id, quote.group, supported, unit, visible]);

  const end = Date.now();
  const start = end - 7 * trendDay;
  const points = trendPoints(history, end);
  const first = points[0];
  const last = points.at(-1);
  const enoughHistory = first && last;
  const prices = points.map(point => point.value);
  const low = Math.min(...prices);
  const span = Math.max(...prices) - low;
  const x = (at: number, index: number) => history?.session === "regular"
    ? 2 + 52 * index / Math.max(1, points.length - 1)
    : 2 + 52 * (at - start) / (7 * trendDay);
  const y = (value: number) => span > 0 ? 17 - 14 * (value - low) / span : 10;
  const label = enoughHistory ? [history?.state === "partial" && "Partial week", providerLabel(history?.source), history?.unit,
    shortDate.format(first.at) + " to " + shortDate.format(last.at)].filter(Boolean).join(" · ") :
    quote.source === publishedCloseSource ? "Only one reported close available." :
      "Insufficient seven-day history";
  return <span className="trend-slot" ref={slot} title={label}>
    {enoughHistory ? <svg viewBox="0 0 56 20" width="56" height="20" role="img" aria-label={label}>
      <polyline className="trace" points={points.map((point, index) => x(point.at, index) + "," + y(point.value)).join(" ")}/>
      <circle cx={x(last.at, points.length - 1)} cy={y(last.value)} r="1.2" fill="currentColor"/>
    </svg> : <span aria-label={label}>—</span>}
  </span>;
}

const krakenSymbols: Partial<Record<string, string>> = {
  BTC: "KRAKEN:BTCUSD", ETH: "KRAKEN:ETHUSD", SOL: "KRAKEN:SOLUSD",
};
const externalSymbols: Partial<Record<string, string>> = {
  AAPL: "NASDAQ:AAPL", AMZN: "NASDAQ:AMZN", GOOGL: "NASDAQ:GOOGL", META: "NASDAQ:META",
  MSFT: "NASDAQ:MSFT", NVDA: "NASDAQ:NVDA", TSLA: "NASDAQ:TSLA", ANT: "NASDAQ:ANT", NET: "NYSE:NET",
  SPY: "AMEX:SPY", QQQ: "NASDAQ:QQQ", SPCX: "NASDAQ:SPCX", XAU: "OANDA:XAUUSD",
};
type BenchmarkChart = { indexSymbol: string; proxyTicker: string };
const benchmarks: Partial<Record<string, BenchmarkChart>> = {
  SPX: { indexSymbol: "SP:SPX", proxyTicker: "SPY" },
  NDX: { indexSymbol: "NASDAQ:NDX", proxyTicker: "QQQ" },
};

function tradingViewSymbolUrl(symbol: string) {
  return "https://www.tradingview.com/symbols/" + symbol.replace(":", "-") + "/";
}

type DatedPoint = { id: string; day: string; value: number; label?: string };

function DatedPlot({ points, formatValue, activeId, onSelect }: {
  points: DatedPoint[]; formatValue: (value: number) => string;
  activeId?: string; onSelect?: (id: string) => void;
}) {
  if (points.length < 2) return null;
  const start = Date.parse(points[0].day);
  const duration = Date.parse(points.at(-1)!.day) - start;
  const values = points.map(point => point.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const spread = high - low || Math.max(0.04, high * 0.1);
  const magnitude = 10 ** Math.floor(Math.log10(spread / 3));
  const step = Math.max(0.01, ([1, 2, 5, 10].find(factor => factor * magnitude >= spread / 3) ?? 10) * magnitude);
  const minTick = Math.max(0, Math.floor(low / step) - (high === low ? 1 : 0));
  const maxTick = Math.max(minTick + 1, Math.ceil(high / step) + (high === low ? 1 : 0));
  const y = (value: number) => 100 * (maxTick - value / step) / (maxTick - minTick);
  const observations = points.map(point => ({
    ...point, x: duration ? 100 * (Date.parse(point.day) - start) / duration : 50,
  }));
  return <div className="fund-chart" aria-hidden={onSelect ? undefined : true}>
    <div className="fund-plot">
      {Array.from({ length: maxTick - minTick + 1 }, (_, index) => {
        const tick = minTick + index;
        return <div key={tick} className="fund-gridline" style={{ top: y(tick * step) + "%" }} aria-hidden="true">
          <span>{formatValue(tick * step)}</span>
        </div>;
      })}
      <svg className="fund-guide" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polyline points={observations.map(point => point.x + "," + y(point.value)).join(" ")}/>
      </svg>
      {observations.map(point => {
        const style = { left: point.x + "%", top: y(point.value) + "%" };
        return onSelect ? <button key={point.id} className="valuation-dot" type="button" style={style}
          aria-label={point.label} aria-pressed={activeId === point.id} onClick={() => onSelect(point.id)}/> :
          <span key={point.id} className="fund-dot" style={style}/>;
      })}
      <span className="fund-date" data-edge="start">{date.format(start)}</span>
      <span className="fund-date" data-edge="end">{date.format(Date.parse(points.at(-1)!.day))}</span>
    </div>
  </div>;
}

function PrivateHistory({ history, defaultClass }: { history: typeof privatePricing.sharePriceHistory; defaultClass: string }) {
  const [shareClass, setShareClass] = useState(defaultClass);
  const classes = [...new Set([defaultClass, ...history.map(mark => mark.shareClass)])];
  const marks = history.filter(mark => mark.shareClass === shareClass);
  const latest = marks.at(-1);
  if (!latest) return <p className="instrument-no-feed">No comparable fund marks available.</p>;
  const priceUnit = "priceUnit" in latest ? latest.priceUnit : "share";
  return <section className="private-history" aria-labelledby="fund-history">
    <h3 id="fund-history">Reported fund marks</h3>
    <ChartPanel compact status={"USD per " + priceUnit}
      controls={classes.length > 1 && <select aria-label="Fund mark share class" value={shareClass}
        onChange={event => setShareClass(event.target.value)}>
        {classes.map(option => <option key={option}>{option}</option>)}
      </select>}
      sourceDetails={marks.map(mark => <div key={mark.asOf}>
        <dt>{date.format(new Date(mark.asOf))}</dt><dd><a href={mark.sourceUrl}>{mark.source}</a></dd>
      </div>)}>
      <DatedPlot points={marks.map(mark => ({ id: mark.asOf, day: mark.asOf, value: mark.sharePriceUsd }))}
        formatValue={amount => number.format(amount)}/>
    </ChartPanel>
    <ul className="fund-records" aria-label={"Fund marks in USD per " + priceUnit}>
      {marks.map(mark => <li key={mark.asOf} className="fund-point">
        <strong>{number.format(mark.sharePriceUsd)}</strong>{" "}
        <time dateTime={mark.asOf}>{date.format(new Date(mark.asOf))}</time>
      </li>)}
    </ul>
  </section>;
}

function PrivateValuation({ disclosure, history }: {
  disclosure: NonNullable<Quote["disclosure"]>; history: typeof privatePricing.valuationHistory;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const latest = history.at(-1)!;
  const active = history.find(point => point.id === selected) ?? latest;
  return <>
    <MarketReading amount={valuationLabel(latest.valuationUsd)} unit="Company valuation"
      source={<>{valuationBasis[latest.basis]} · <a href={latest.sourceUrl}>{latest.source}</a></>}/>
    <section className="valuation-chart" aria-label={disclosure.company + " company valuation history"}>
      <ChartPanel compact status="Dated funding and share transactions"
        sourceDetails={<>
          <div><dt>Series</dt><dd>Whole-company valuations in USD. The dashed line connects dated disclosures and reports.</dd></div>
          {history.map(point => <div key={point.id}><dt>{date.format(new Date(point.publishedOn))}</dt>
            <dd>{valuationLabel(point.valuationUsd)} · {valuationBasis[point.basis]} · <a href={point.sourceUrl}>{point.source}</a></dd>
          </div>)}
        </>}>
        <div className="chart-readout" aria-live="polite">
          <strong>{valuationLabel(active.valuationUsd)}</strong>
          <time dateTime={active.publishedOn}>{date.format(new Date(active.publishedOn))}</time>
          <span>{valuationBasis[active.basis]} · <a href={active.sourceUrl}>{active.source}</a></span>
        </div>
        <DatedPlot points={history.map(point => ({
          id: point.id, day: point.publishedOn, value: point.valuationUsd,
          label: [valuationLabel(point.valuationUsd), date.format(new Date(point.publishedOn)), valuationBasis[point.basis]].join(", "),
        }))} formatValue={valuationLabel} activeId={active.id} onSelect={setSelected}/>
      </ChartPanel>
    </section>
  </>;
}

function Appearance({ dark, onChange }: { dark: boolean; onChange: (value: "light" | "dark") => void }) {
  const next = dark ? "light" : "dark";
  const label = "Switch to " + next + " mode";
  return <button type="button" className="theme-control" aria-label={label} title={label} onClick={() => onChange(next)}>
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor"
      strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {dark ? <>
        <circle cx="10" cy="10" r="3.4"/>
        <path d="M10 1.75v2m0 12.5v2m8.25-8.25h-2m-12.5 0h-2m14.08-5.83-1.4 1.4m-8.82 8.82-1.4 1.4m11.62 0-1.4-1.4m-8.82-8.82-1.4-1.4"/>
      </> : <path d="M16.8 12a7.1 7.1 0 0 1-8.8-8.8A7.1 7.1 0 1 0 16.8 12Z"/>}
    </svg>
  </button>;
}

const AlphaResearch = lazy(() => import("./Alpha.js").then(module => ({ default: module.Alpha })));
const Trade = lazy(() => import("./Trade.js").then(module => ({ default: module.Trade })));
const WalletPortfolio = lazy(() => import("./Portfolio.js").then(module => ({ default: module.Portfolio })));
type TerminalView = "markets" | "alpha" | "trade" | "portfolio";
type MarketMode = "perpetual" | "listed" | null;

const instrumentIds = new Set([...instruments, tendies, ...privateCompanies].map(item => item.id));

function readAlphaTab(value: unknown): AlphaTab {
  switch (value) {
    case "wallets":
    case "activity":
    case "pool-flow":
    case "paper-results":
      return value;
    default:
      return "assets";
  }
}

function readRoute() {
  const [, section, symbol] = location.pathname.split("/");
  const params = new URLSearchParams(location.search);
  const view: TerminalView = section === "portfolio" ? "portfolio" : section === "trade" || params.get("view") === "trade" ? "trade" :
    section === "alpha" || params.get("view") === "alpha" ? "alpha" : "markets";
  const id = section === "markets" ? symbol : params.get("instrument") ?? history.state?.instrument;
  const instrument = instrumentIds.has(id) ? id : "SPY";
  const tradeInstrument = stockTokenPair(section === "trade" ? symbol : history.state?.tradeInstrument)?.ticker ?? defaultTradeTicker;
  const paperTrade = section === "trade" ? Boolean(stockTokenPair(symbol)) : history.state?.paperTrade === true;
  const fixture = tradeInstrument === fixtureTicker && (section === "trade" ? params.get("mode") === "fixture" : history.state?.fixture === true);
  const preference = view === "markets" ? params.get("market") : history.state?.marketMode;
  const marketMode: MarketMode = preference === "listed" || preference === "perpetual" ? preference : null;
  const alphaSelection = view === "alpha" ? symbol : history.state?.alphaToken;
  const alphaToken: string | null = /^4663:0x[0-9a-f]{40}$/.test(alphaSelection ?? "") ? alphaSelection : null;
  const alphaTab = readAlphaTab(view === "alpha" ? params.get("tab") : history.state?.alphaTab);
  const company = profileIssuer(params.get("company")?.toUpperCase()) ?? null;
  const assetProfile = normalizeAssetId(params.get("asset"));
  return { company, assetProfile, view, instrument, tradeInstrument, paperTrade, fixture, marketMode, alphaToken, alphaTab };
}

function App() {
  const [route, setRoute] = useState(readRoute);
  const profileTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (route.company || route.assetProfile || !profileTrigger.current) return;
    const trigger = profileTrigger.current;
    profileTrigger.current = null;
    const frame = requestAnimationFrame(() => (trigger.isConnected ? trigger : document.getElementById("open-search"))
      ?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [route.company, route.assetProfile]);
  const { view, instrument, tradeInstrument, paperTrade, fixture, marketMode, alphaToken, alphaTab } = route;
  const [openedAlpha, setOpenedAlpha] = useState(view === "alpha");
  const [openedTrade, setOpenedTrade] = useState(view === "trade");
  useEffect(() => {
    function syncRoute() {
      const next = readRoute();
      if (next.view === "alpha") setOpenedAlpha(true);
      if (next.view === "trade") setOpenedTrade(true);
      setRoute(next);
    }
    window.addEventListener("popstate", syncRoute);
    return () => window.removeEventListener("popstate", syncRoute);
  }, []);

  function navigate(next: typeof route) {
    const path = next.view === "markets" ? "/markets/" + next.instrument + (next.marketMode ? "?market=" + next.marketMode : "") :
      next.view === "trade" ? next.paperTrade ? "/trade/" + next.tradeInstrument + (next.fixture ? "?mode=fixture" : "") : "/trade" :
        next.view === "portfolio" ? "/portfolio" :
        next.alphaToken ? "/alpha/" + next.alphaToken :
        next.alphaTab === "assets" ? "/alpha" : "/alpha?tab=" + next.alphaTab;
    if (path !== location.pathname + location.search) history.pushState(next, "", path);
    if (next.view === "alpha") setOpenedAlpha(true);
    if (next.view === "trade") setOpenedTrade(true);
    setRoute({ ...next, company: null, assetProfile: null });
  }

  function setInstrument(id: string, mode = perpetualMarket(id) ? marketMode : null) {
    if (id !== instrument) setFailedPerpetual(null);
    navigate({ ...route, view: "markets", instrument: id, marketMode: mode });
  }

  function openTrade(id: string, useFixture = false) {
    navigate({ ...route, view: "trade", paperTrade: true, tradeInstrument: id, fixture: useFixture });
  }

  const [officialWire, setOfficialWire] = useState<OfficialWire | null>(null);
  const [theme, setTheme] = useState<"system" | "light" | "dark">(() => {
    const saved = document.documentElement.dataset.theme;
    return saved === "light" || saved === "dark" ? saved : "system";
  });
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const dark = theme === "dark" || (theme === "system" && systemDark);
  const [searchOpen, setSearchOpen] = useState(false);
  const watch = usePanel({ key: "watchlist", id: "watchlist", name: "Watchlist", side: "left" });
  const wire = usePanel({ key: "wire", id: "wire-panel", name: "Wire", side: "right" });
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl ";
  const [pricing, setPricing] = useState(privatePricing);
  const [equityHistoryEnabled, setEquityHistoryEnabled] = useState(false);
  const [activePerpetuals, setActivePerpetuals] = useState<string[]>([]);
  const [failedPerpetual, setFailedPerpetual] = useState<string | null>(null);
  const onPerpetualUnavailable = useCallback((id: string) => setFailedPerpetual(id), []);
  const [alpacaHistoryIds, setAlpacaHistoryIds] = useState<string[]>([]);
  const [releases, setReleases] = useState<MacroReleases | null>(null);
  const [live, setLive] = useState<LiveQuote[] | null>(null);
  const quotes = [...instruments, tendies, ...privateCompanies].map<Quote>(item => {
    const result = live?.find(entry => entry.id === item.id) ?? (item.id === "NET" ? withSessionComparison(cloudflarePublishedClose()) : undefined);
    const source = result?.source ?? providers[item.id];
    return { ...item, shareMark: pricing.sharePrices.find(mark => mark.companyId === item.id), value: null, change: null, changeUnit: item.unit === "%" ? "bp" : "%",
      comparison: "", observation: null, points: [], source,
      state: source ? (live ? "unavailable" : "loading") : "unconnected", ...result };
  });
  const quote = quotes.find(item => item.id === instrument)!;
  const currentTradeMarket = stockTokenPair(tradeInstrument) ?? stockTokenPair(defaultTradeTicker)!;
  const instrumentTradeMarket = stockTokenPair(quote.id);
  const venuePerpetual = activePerpetuals.includes(quote.id) ? perpetualMarket(quote.id) : undefined;
  const hasAlpacaHistory = alpacaHistoryIds.includes(quote.id) || isAlpacaHistory(quote.source);
  const fallbackToAlpaca = Boolean(venuePerpetual) && !marketMode && hasAlpacaHistory && failedPerpetual === quote.id;
  const showPerp = Boolean(venuePerpetual) && (marketMode === "perpetual" || (quote.id !== "BTC" && !marketMode && !fallbackToAlpaca));
  const macroGroup = treasuryIds.includes(instrument) ? "treasury" :
    instrument === "WTI" || instrument === "BRENT" ? "oil" : null;
  const benchmark = benchmarks[quote.id];
  const trackedBenchmark = quote.tracksBenchmark && benchmarks[quote.tracksBenchmark];
  const seriesQuote = (benchmark && quotes.find(item => item.id === benchmark.proxyTicker)) || quote;
  const externalSymbol = externalSymbols[seriesQuote.id] ?? krakenSymbols[seriesQuote.id];
  const external = externalSymbol ? { href: tradingViewSymbolUrl(externalSymbol),
    label: seriesQuote.id === "XAU" ? "OANDA candlesticks" : "View chart on TradingView",
    always: seriesQuote.id === "XAU" } : undefined;
  const displayQuote = displayedChange(quote);
  const detailQuote = displayQuote.change === null && displayQuote.referenceChange ? {
    ...displayQuote, change: displayQuote.referenceChange.value, comparison: displayQuote.referenceChange.comparison,
  } : displayQuote;
  const summary: MarketReadingProps = {
    amount: quote.value == null ? null : value(quote),
    unit: quote.unit === "%" ? undefined : quote.unit,
    change: detailQuote.change !== null && <span className="quote-change"><Change quote={detailQuote}/>
      {detailQuote.comparison && <small>{detailQuote.comparison}</small>}</span>,
    source: benchmark && quote.value == null ? <>Index quote unavailable · <a href={tradingViewSymbolUrl(benchmark.indexSymbol)}>
      View index</a></> : <>
      {quote.value != null ? [providerLabel(quote.source), quote.observation?.isStale ? "Last known" : null].filter(Boolean).join(" · ")
        : quoteStatus(quote)}
      {trackedBenchmark && <> · <a href={tradingViewSymbolUrl(trackedBenchmark.indexSymbol)}>
        View {quote.tracksBenchmark === "SPX" ? "S&P 500" : "Nasdaq-100"} index</a></>}
    </>,
  };
  const sourceSelector = venuePerpetual && <div className="chart-ranges market-options" role="group" aria-label="Chart source">
    <button type="button" aria-pressed={showPerp} onClick={() => navigate({ ...route, marketMode: "perpetual" })}>{quote.id === "BTC" ? "Hyperliquid perp" : "Hyperliquid"}</button>
    <button type="button" aria-pressed={!showPerp} onClick={() => navigate({ ...route, marketMode: "listed" })}>
      {quote.id === "BTC" ? "Spot" : hasAlpacaHistory ? "Alpaca SIP" : "Listed history"}</button>
  </div>;
  const chartContext = <>
    {macroGroup && <MacroSeries group={macroGroup} quotes={quotes} selected={instrument} onSelect={setInstrument}/>}
    {fallbackToAlpaca && <p className="quote-meta" role="status">Hyperliquid unavailable · Showing Alpaca SIP listed shares</p>}
  </>;
  const disclosure = quote.disclosure;
  const shareMark = quote.shareMark;

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/company-valuations", { signal: controller.signal }).then(async response => {
      if (!response.ok) return;
      const result: typeof privatePricing = await response.json();
      if (!controller.signal.aborted && Array.isArray(result.sharePrices) &&
          Array.isArray(result.sharePriceHistory)) setPricing({ ...result,
        valuationHistory: Array.isArray(result.valuationHistory) ? result.valuationHistory : privatePricing.valuationHistory });
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    let coldRetries = 0;
    function retainQuotes() {
      setLive(previous => previous?.map(entry => entry.observation
        ? { ...entry, observation: { ...entry.observation, isStale: true } }
        : entry) ?? []);
    }
    async function refresh() {
      let delay = 60_000;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
        const response = await fetch("/api/market-data", { signal, cache: "no-store" });
        const data = await response.json().catch(() => null);
        if (!controller.signal.aborted && data) {
          if (Array.isArray(data.perpetualTickers)) setActivePerpetuals(data.perpetualTickers);
          if (Array.isArray(data.alpacaHistoryIds)) setAlpacaHistoryIds(data.alpacaHistoryIds);
          if (Array.isArray(data.wire?.items)) setOfficialWire(previous =>
            data.wire.items.length || !previous?.items.length ? data.wire : previous);
        }
        if (!response.ok && Array.isArray(data?.wire?.items)) {
          if (data.quoteState === "pending_collection" && coldRetries++ < 6) delay = 5_000;
          if (!controller.signal.aborted) retainQuotes();
          return;
        }
        if (!response.ok) throw new Error("Market data request failed");
        coldRetries = 0;
        if (!Array.isArray(data.quotes)) throw new Error("Invalid market data response");
        if (!controller.signal.aborted) {
          if (data.releases) setReleases(data.releases);
          setEquityHistoryEnabled(data.equityHistoryEnabled === true);
          setLive(previous => (data.quotes as LiveQuote[]).map(entry => {
            const last = previous?.find(item => item.id === entry.id);
            if (entry.state === "unavailable" && last?.observation) {
              return { ...last, observation: { ...last.observation, isStale: true } };
            }
            if (entry.comparison !== sessionCloseComparison && entry.change === null && last?.change != null && entry.observation &&
                last.observation?.observedAt === entry.observation.observedAt && last.value === entry.value &&
                last.source === entry.source && last.comparison === entry.comparison) {
              return { ...entry, change: last.change, comparisonWindow: last.comparisonWindow, points: last.points };
            }
            return entry;
          }));
        }
      } catch {
        if (!controller.signal.aborted) {
          setOfficialWire(previous => previous?.items.length ? {
            ...previous,
            state: "partial",
            sources: previous.sources?.map(source => ({ ...source, retainedAt: source.retainedAt ?? Date.now() })),
          } : previous ?? { source: "Terminal", state: "unavailable", items: [] });
          retainQuotes();
        }
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(refresh, delay);
      }
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (theme === "system") return;
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("market-theme", theme); } catch { /* Keep the choice for this page. */ }
  }, [theme]);

  useEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(system.matches);
    update();
    system.addEventListener("change", update);
    return () => system.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector(".wallet-dialog[open], .company-profile[open]") || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey) ||
          event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      setSearchOpen(true);
    }
    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, []);

  const [section, setSection] = useState("instrument-name");
  useEffect(() => {
    if (view !== "markets") return;
    function updateSection() {
      const headerBottom = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
      const readingLine = headerBottom + Math.min(140, (innerHeight - headerBottom) * .22);
      const reached = (id: string) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= readingLine;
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
  }, [view]);

  function focusInstrument(id: string, mode?: MarketMode) {
    setInstrument(id, mode);
    requestAnimationFrame(() => {
      const heading = document.getElementById("instrument-name");
      if (!heading) return;
      heading.setAttribute("data-quiet-focus", "");
      heading.addEventListener("blur", () => heading.removeAttribute("data-quiet-focus"), { once: true });
      heading.focus({ preventScroll: true });
      const headerBottom = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
      if (heading.getBoundingClientRect().top < headerBottom || heading.getBoundingClientRect().bottom > innerHeight) {
        heading.scrollIntoView({ block: "start" });
      }
    });
  }

  function closeSearch() {
    setSearchOpen(false);
    requestAnimationFrame(() => document.getElementById("open-search")?.focus({ preventScroll: true }));
  }

  function profileUrl(id: string, key = "company") {
    const url = new URL(location.href);
    url.searchParams.delete(key === "company" ? "asset" : "company");
    url.searchParams.set(key, id);
    return url.pathname + url.search + url.hash;
  }

  function openProfile(id: string, trigger?: HTMLElement) {
    if (!profileIssuer(id)) return;
    profileTrigger.current = trigger ?? document.getElementById("open-search");
    setSearchOpen(false);
    history.pushState({ ...history.state, companyOverlay: true }, "", profileUrl(id));
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  function openAssetProfile(id: string, trigger?: HTMLElement) {
    profileTrigger.current = trigger ?? document.getElementById("open-search");
    setSearchOpen(false);
    history.pushState({ ...history.state, companyOverlay: true }, "", profileUrl(id, "asset"));
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  function closeProfile() {
    if (history.state?.companyOverlay === true) {
      history.back();
      return;
    }
    const url = new URL(location.href);
    url.searchParams.delete(route.assetProfile ? "asset" : "company");
    history.replaceState(history.state, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
    requestAnimationFrame(() => document.getElementById("open-search")?.focus({ preventScroll: true }));
  }

  function openSearchDestination(path: string) {
    closeSearch();
    if (path === location.pathname + location.search) return;
    history.pushState(route, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  const tracked = quotes.filter(item => item.group !== "macro");
  const usdReferences = quotes.flatMap(({ id, unit, value, observation, state }) =>
    (id === "ETH" || id === "SOL") && unit === "USD" && state === "available" && value !== null && value > 0 &&
      Number.isFinite(value) && observation?.observedAt != null && !observation.isStale ?
      [{ symbol: id, priceUsd: value, source: observation.source, observedAt: observation.observedAt }] : []);
  const digitalProfileId = instrumentProfileId(quote.id);
  return <>
    <header className="bar" data-view={view}><div className="bar-inner">
      <div className="terminal-navigation-group">
        <h1>
          <a href="/" className="terminal-home" aria-label="Terminal home">
            <span className="terminal-logo" aria-hidden="true"/>terminal
          </a>
        </h1>
        <nav className="market-view-controls" aria-label="Terminal views">
          <button type="button" aria-current={view === "markets" ? "page" : undefined} onClick={() => setInstrument(instrument)}>Markets</button>
          <button type="button" aria-current={view === "alpha" ? "page" : undefined}
            onClick={() => navigate({ ...route, view: "alpha" })}>Alpha</button>
          <button type="button" aria-current={view === "trade" ? "page" : undefined}
            onClick={() => navigate({ ...route, view: "trade", paperTrade: false, fixture: false })}>Trade</button>
          <button type="button" aria-current={view === "portfolio" ? "page" : undefined}
            onClick={() => navigate({ ...route, view: "portfolio" })}>Portfolio</button>
        </nav>
      </div>
      <button type="button" className="search-trigger" id="open-search" aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K" aria-label="Search Terminal" onClick={() => setSearchOpen(true)}>
        <SearchIcon/><span>Search Terminal</span><kbd>{shortcut}K</kbd>
      </button>
      <div className="bar-actions">
        <MarketMovers quotes={tracked} onSelect={focusInstrument}/>
        <HeaderWalletButton/>
        <Appearance dark={dark} onChange={setTheme}/>
      </div>
    </div></header>
    {searchOpen && <TickerSearch instruments={quotes.filter(item => item.state !== "unconnected" || item.disclosure || benchmarks[item.id] || externalSymbols[item.id] || profileIssuer(item.id))}
      onClose={closeSearch} onProfile={openProfile} onAssetProfile={openAssetProfile} onNavigate={openSearchDestination} onSelect={id => { setSearchOpen(false); focusInstrument(id); }}/> }
    {route.assetProfile && <AssetProfileDialog key={route.assetProfile} id={route.assetProfile} name="Asset profile" onClose={closeProfile}/>}
    {!route.assetProfile && route.company && <CompanyProfile key={route.company.instrumentId} id={route.company.instrumentId}
      name={route.company.name} onClose={closeProfile}/>}
    {openedAlpha && <div style={{ display: "contents" }} hidden={view !== "alpha"}>
      <Suspense fallback={<ViewSkeleton view="alpha"/>}>
        <AlphaResearch active={view === "alpha"} dark={dark} tokenId={alphaToken} tab={alphaTab}
          onSelectTab={tab => navigate({ ...route, view: "alpha", alphaToken: null, alphaTab: tab })}
          references={usdReferences} onProfile={openProfile} onAssetProfile={openAssetProfile}
          onSelectToken={id => navigate({ ...route, view: "alpha", alphaToken: id, alphaTab: "assets" })}/>
      </Suspense>
    </div>}
    {openedTrade && <div style={{ display: "contents" }} hidden={view !== "trade"}>
      <Suspense fallback={<ViewSkeleton view="trade"/>}>
        <Trade paper={paperTrade ? { market: currentTradeMarket, fixture, underlying: quotes.find(item => item.id === tradeInstrument),
          openUnderlying: () => focusInstrument(tradeInstrument), selectPair: openTrade } : null}/>
      </Suspense>
    </div>}
    {view === "portfolio" && <Suspense fallback={<ViewSkeleton view="portfolio"/>}>
      <WalletPortfolio references={usdReferences}/>
    </Suspense>}
    <div className="workspace markets-workspace" hidden={view !== "markets"}>
      <nav id="terminal-navigation" className="navigation-rail" aria-label="Page navigation" onClick={event => {
        const link = event.target instanceof Element ? event.target.closest("a") : null;
        const id = link?.getAttribute("href")?.slice(1);
        const destination = id ? document.getElementById(id) : null;
        if (!destination) return;
        destination.toggleAttribute("data-quiet-focus", event.detail > 0);
        if (event.detail > 0) {
          destination.addEventListener("blur", () => destination.removeAttribute("data-quiet-focus"), { once: true });
        }
      }}>
        <a href="#markets-top" aria-current={section === "instrument-name" ? "location" : undefined} aria-label="Chart" title="Chart">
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
        <section id="markets-top" tabIndex={-1} aria-label="Macro markets" className="macro">
          {ribbonIds.map(id => quotes.find(item => item.id === id)!).map(item => {
            const reading = displayedChange(item);
            const observed = item.observation?.observedAt ?? reading.comparisonWindow?.to;
            const metadata = item.tracksBenchmark && observed != null
              ? shortDate.format(observed) : quoteMetadata(item, true);
            const active = instrument === item.id || (item.id === "US10Y" && treasuryIds.includes(instrument)) ||
              (item.id === "WTI" && instrument === "BRENT");
            return <button key={item.id} aria-pressed={active} onClick={() => setInstrument(item.id)}
              title={[item.id, reading.comparison, metadata].filter(Boolean).join(" · ")}>
              <span className="macro-label muted">
                <span className="macro-name-wide">{item.name}</span>
                <span className="macro-name-short" aria-hidden="true">{ribbonNames[item.id] ?? item.id}</span>
              </span>
              <strong><UpdatingPrice amount={item.value}>{value(item)}</UpdatingPrice>
                {item.value !== null && item.unit !== "%" && <> <small>{item.unit}</small></>}
              </strong>
              <span className="macro-meta"><Change quote={reading}/>
                <small className="macro-time-wide">{metadata}</small>
                <small className="macro-time-short" title={metadata}>
                  {observed == null ? (item.state === "loading" ? "Loading" : "No data")
                    : item.observation?.isStale ? "Stale" : shortDate.format(observed)}
                </small>
              </span>
            </button>;
          })}
        </section>
        <div className="dashboard" style={{ ...watch.style, ...wire.style }}
          data-watch-closed={watch.closed} data-wire-closed={wire.closed}>
          {watch.handle}
          {wire.handle}
          <section key={macroGroup ?? quote.id} className="panel instrument" aria-labelledby="instrument-name"
            data-instrument={quote.id} tabIndex={0}>
            <div className="instrument-heading">
              <InstrumentTitle id={quote.id} eyebrow={disclosure ? "Private" : quote.id}
                title={quote.name} headingId="instrument-name" focusable/>
              {(profileIssuer(quote.id) || digitalProfileId || instrumentTradeMarket) && <div className="instrument-actions">
                {profileIssuer(quote.id) && <a className="instrument-action" href={profileUrl(quote.id)}
                  aria-haspopup="dialog" onClick={event => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    openProfile(quote.id, event.currentTarget);
                  }}>Research</a>}
                {digitalProfileId && <a className="instrument-action" href={profileUrl(digitalProfileId, "asset")}
                  aria-haspopup="dialog" onClick={event => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    openAssetProfile(digitalProfileId, event.currentTarget);
                  }}>Research</a>}
                {instrumentTradeMarket && <a className="instrument-action" href={"/trade/" + instrumentTradeMarket.ticker}
                  aria-label={"Trade " + quote.id} onClick={event => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    openTrade(instrumentTradeMarket.ticker);
                  }}>Trade</a>}
              </div>}
            </div>
            {disclosure ? <div className="valuation">
              <PrivateValuation disclosure={disclosure}
                history={pricing.valuationHistory.filter(point => point.companyId === quote.id)}/>
              {shareMark && <details className="fund-disclosure">
                <summary>Fund marks by share class</summary>
                <PrivateHistory defaultClass={shareMark.shareClass}
                  history={pricing.sharePriceHistory.filter(mark => mark.companyId === quote.id)}/>
              </details>}
              {disclosure.pricingSources.length > 0 && <div className="private-pricing">
                <h3>Private share pricing</h3>
                {disclosure.pricingSources.map(source => <a key={source.url} href={source.url}>{source.name}</a>)}
              </div>}
            </div> : <>
            <Chart key={(showPerp ? venuePerpetual?.coin : seriesQuote.id) + ":" + hasAlpacaHistory} quote={seriesQuote}
              summary={summary} sourceSelector={sourceSelector} context={chartContext} external={showPerp ? undefined : external}
              marketCap={quote.marketCap}
              perpetual={showPerp ? venuePerpetual?.coin : undefined} liveDepth={view === "markets"}
              alpaca={alpacaHistoryIds.includes(seriesQuote.id) || isAlpacaHistory(seriesQuote.source)}
              seriesLabel={benchmark ? benchmark.proxyTicker + " ETF proxy" : undefined}
              onUnavailable={showPerp && !marketMode && hasAlpacaHistory ? onPerpetualUnavailable : undefined}/>
            {quote.id === tendies.id && <details className="token-details">
              <summary>Pool details · {tendies.chain}</summary>
              <dl className="token-stats">
                <div><dt>Pool</dt><dd>{quote.market?.pair ?? "—"}</dd></div>
                <div><dt>Pool value (est.)</dt>
                  <dd>{quote.market?.liquidity == null ? "—" : usd.format(quote.market.liquidity)}</dd></div>
                <div><dt>24h volume (est.)</dt>
                  <dd>{quote.market?.volume24h == null ? "—" : usd.format(quote.market.volume24h)}</dd></div>
                <div className="contract-detail"><dt>Contract</dt><dd><code>{tendies.contract}</code></dd></div>
              </dl>
            </details>}

            </>}
            {(quote.group === "equity" || quote.group === "private" || alpacaHistoryIds.includes(quote.id)) &&
              <CompanyNews key={quote.id} id={quote.id} name={quote.name} articles={officialWire?.items ?? []}
                hasFilings={hasCompanyNews(quote.id)} hasReporting={alpacaHistoryIds.includes(quote.id)}/>}
          </section>
          <Watchlist items={tracked} selectedId={instrument}
            onSelect={(id, moveFocus) => moveFocus ? focusInstrument(id) : setInstrument(id)}
            sortValue={(item, column) => column === "change" ? displayedChange(item).change :
              item.shareMark?.sharePriceUsd ?? item.disclosure?.valuationUsd ?? item.value}
            renderPrice={item => <UpdatingPrice amount={item.shareMark?.sharePriceUsd ?? item.disclosure?.valuationUsd ?? item.value}>
              {item.shareMark ? number.format(item.shareMark.sharePriceUsd) :
                item.disclosure ? valuationLabel(item.disclosure.valuationUsd) : value(item)}
            </UpdatingPrice>}
            renderChange={item => <WatchlistChange quote={displayedChange(item)}/>}
            renderTrend={item => <Sparkline quote={item} equityHistoryEnabled={equityHistoryEnabled}/>}/>
          <aside className="sidebar" id="wire-panel" aria-label="Market context" tabIndex={-1}>
            {releases && <ReleaseCalendar releases={releases} onChart={focusInstrument}/>}
            <Wire official={officialWire}/>
          </aside>
        </div>
      </main>
    </div>
  </>;
}

createRoot(document.getElementById("root")!).render(<BrowserWalletProvider><App/></BrowserWalletProvider>);
