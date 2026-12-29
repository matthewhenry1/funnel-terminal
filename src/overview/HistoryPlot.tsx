import { useLayoutEffect, useRef, useState } from "react";
import { AreaSeries, CandlestickSeries, ColorType, createChart } from "lightweight-charts";
import type { IChartApi, ISeriesApi, UTCTimestamp } from "lightweight-charts";

type Observation = { at: number; value: number };
type Candle = { at: number; open: number; high: number; low: number; close: number; volume: number };
type ChartInstance = { chart: IChartApi } & (
  { type: "area"; series: ISeriesApi<"Area"> } | { type: "candles"; series: ISeriesApi<"Candlestick"> }
);
const wethTick = 0.000000001;
const wethAxis = new Intl.NumberFormat("en-US", { maximumFractionDigits: 9 });

function styleArea(series: ISeriesApi<"Area">, styles: CSSStyleDeclaration) {
  const color = styles.textDecorationColor;
  series.applyOptions({
    lineColor: color,
    topColor: `color-mix(in srgb, ${color} 14%, transparent)`,
    bottomColor: "transparent",
  });
}

export function HistoryPlot({ points, candles, daily, preview, formatPrice, unit, formatTime, priceTick }: {
  points: Observation[];
  candles?: Candle[];
  daily: boolean;
  preview: boolean;
  formatPrice: (price: number) => string;
  unit: string;
  formatTime: (at: number) => string;
  priceTick?: number;
}) {
  const container = useRef<HTMLDivElement>(null);
  const api = useRef<ChartInstance | null>(null);
  const wasPreview = useRef(preview);
  const [inspectedAt, setInspectedAt] = useState<number | null>(null);
  const index = inspectedAt === null ? -1 : points.findIndex(point => point.at === inspectedAt);
  const selected = index < 0 ? points.length - 1 : index;
  const active = points[selected];
  const movement = points.at(-1)!.value - points[0].value;
  const hasCandles = Boolean(candles?.length);
  const lows = candles?.length ? candles.map(bar => bar.low) : points.map(point => point.value);
  const highs = candles?.length ? candles.map(bar => bar.high) : lows;

  useLayoutEffect(() => {
    const element = container.current!;
    const chart = createChart(element, {
      autoSize: true,
      layout: {
        attributionLogo: true,
        background: { type: ColorType.Solid, color: "transparent" },
        fontFamily: getComputedStyle(element).fontFamily,
        fontSize: 11,
      },
      handleScroll: { mouseWheel: false, vertTouchDrag: false },
      handleScale: { mouseWheel: false, pinch: true },
      timeScale: {
        borderVisible: false, timeVisible: !daily, secondsVisible: !daily, minBarSpacing: daily ? 0.25 : 0.5,
        lockVisibleTimeRangeOnResize: true, fixLeftEdge: true, fixRightEdge: true,
      },
      rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: 0.15, bottom: 0.15 } },
    });
    const base = { lastValueVisible: false, priceLineVisible: false };
    const instance: ChartInstance = hasCandles ?
      { chart, type: "candles", series: chart.addSeries(CandlestickSeries, { ...base, borderVisible: false }) } :
      { chart, type: "area", series: chart.addSeries(AreaSeries, { ...base, lineWidth: 2, crosshairMarkerRadius: 3 }) };
    api.current = instance;
    chart.subscribeCrosshairMove(event => {
      if (event.sourceEvent && typeof event.time === "number") {
        setInspectedAt(Math.round(event.time * 1000));
      }
    });

    function updateColors() {
      const styles = getComputedStyle(element);
      chart.applyOptions({
        layout: { textColor: styles.color },
        grid: { vertLines: { visible: false }, horzLines: { color: styles.borderTopColor } },
        crosshair: { vertLine: { color: styles.outlineColor }, horzLine: { color: styles.outlineColor } },
      });
      if (instance.type === "area") styleArea(instance.series, styles);
      else instance.series.applyOptions({ upColor: styles.borderLeftColor, downColor: styles.borderRightColor,
        wickUpColor: styles.borderLeftColor, wickDownColor: styles.borderRightColor });
    }

    updateColors();
    const root = document.documentElement;
    const theme = new MutationObserver(updateColors);
    theme.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
    systemTheme.addEventListener("change", updateColors);

    return () => {
      systemTheme.removeEventListener("change", updateColors);
      theme.disconnect();
      chart.remove();
      api.current = null;
    };
  }, [daily, hasCandles]);

  useLayoutEffect(() => {
    const instance = api.current;
    if (!instance) return;
    const { chart, series } = instance;
    const priorCount = series.data().length;
    const weth = priceTick === undefined && unit === " WETH";
    series.applyOptions({
      priceFormat: {
        type: "custom",
        formatter: weth ? (price: number) => wethAxis.format(Math.abs(price) < wethTick / 2 ? 0 : price) : formatPrice,
        minMove: priceTick ?? (weth ? wethTick : 0.01),
      },
    });
    if (instance.type === "candles" && candles) {
      instance.series.setData(candles.map(({ at, open, high, low, close }) =>
        ({ time: (at / 1000) as UTCTimestamp, open, high, low, close })));
    } else if (instance.type === "area") {
      styleArea(instance.series, getComputedStyle(container.current!));
      instance.series.setData(points.map(point => ({ time: (point.at / 1000) as UTCTimestamp, value: point.value })));
    }
    if (!priorCount || (wasPreview.current && !preview)) chart.timeScale().fitContent();
    wasPreview.current = preview;
  }, [daily, points, candles, preview, formatPrice, unit, priceTick]);

  function inspect(point: Observation) {
    setInspectedAt(point.at);
    const instance = api.current;
    if (instance) {
      instance.chart.setCrosshairPosition(point.value, (point.at / 1000) as UTCTimestamp, instance.series);
    }
  }

  function zoom(factor: number) {
    const scale = api.current?.chart.timeScale();
    const range = scale?.getVisibleLogicalRange();
    if (!scale || !range) return;
    const center = (range.from + range.to) / 2;
    const halfWidth = Math.max(2, Math.min(points.length * 2, (range.to - range.from) * factor / 2));
    scale.setVisibleLogicalRange({ from: center - halfWidth, to: center + halfWidth });
  }

  return <>
    <div className="chart-readout">
      <span>{index < 0 ? "Latest plotted" : "Inspecting"}</span>
      <span className="chart-inspection" data-inspecting={index >= 0}>
        <strong>{formatPrice(active.value)}{unit}</strong>
        <span>{formatTime(active.at)}</span>
      </span>
    </div>
    <div ref={container} className="chart-body" data-direction={movement > 0 ? "up" : movement < 0 ? "down" : undefined}/>
    <div className="chart-scrubber">
      {points.length > 1 && <input type="range" min="0" max={points.length - 1} value={selected}
        aria-label="Inspect chart observations" aria-valuetext={formatPrice(active.value) + unit + " at " + formatTime(active.at)}
        onChange={event => inspect(points[Number(event.target.value)])}/>}
    </div>
    <div className="chart-footer">
      {points.length > 1 && <div className="chart-zoom">
        <button type="button" aria-label="Zoom out" onClick={() => zoom(1.5)}>−</button>
        <button type="button" aria-label="Zoom in" onClick={() => zoom(1 / 1.5)}>+</button>
        <button type="button" onClick={() => api.current?.chart.timeScale().fitContent()}>Reset view</button>
      </div>}
    </div>
    {points.length > 1 && <dl className="chart-stats" aria-label="Plotted observations">
      <div><dt>Observed low</dt><dd>{formatPrice(Math.min(...lows))}{unit}</dd></div>
      <div><dt>Observed high</dt><dd>{formatPrice(Math.max(...highs))}{unit}</dd></div>
      <div><dt>Observations</dt><dd>{points.length.toLocaleString()}</dd></div>
    </dl>}
  </>;
}
