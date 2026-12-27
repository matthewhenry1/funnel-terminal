import { useLayoutEffect, useRef, useState } from "react";
import { ColorType, createChart, LineSeries } from "lightweight-charts";
import type { IChartApi, ISeriesApi, UTCTimestamp } from "lightweight-charts";

type Observation = { at: number; value: number };

export function HistoryPlot({ points, daily, formatPrice, unit, formatTime }: {
  points: Observation[];
  daily: boolean;
  formatPrice: (price: number) => string;
  unit: string;
  formatTime: (at: number) => string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const api = useRef<{ chart: IChartApi; series: ISeriesApi<"Line"> } | null>(null);
  const [inspectedAt, setInspectedAt] = useState<number | null>(null);
  const index = inspectedAt === null ? -1 : points.findIndex(point => point.at === inspectedAt);
  const selected = index < 0 ? points.length - 1 : index;
  const active = points[selected];
  const values = points.map(point => point.value);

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
      timeScale: { timeVisible: !daily, secondsVisible: !daily },
      rightPriceScale: { scaleMargins: { top: 0.15, bottom: 0.15 } },
    });
    const series = chart.addSeries(LineSeries, {
      lineWidth: 2,
      pointMarkersRadius: 3,
      lastValueVisible: false,
      priceLineVisible: false,
    });
    api.current = { chart, series };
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
        rightPriceScale: { borderColor: styles.borderTopColor },
        timeScale: { borderColor: styles.borderTopColor },
        crosshair: { vertLine: { color: styles.outlineColor }, horzLine: { color: styles.outlineColor } },
      });
      series.applyOptions({ color: styles.textDecorationColor });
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
  }, [daily]);

  useLayoutEffect(() => {
    const instance = api.current;
    if (!instance) return;
    const { chart, series } = instance;
    const firstRender = series.data().length === 0;
    series.applyOptions({
      pointMarkersVisible: points.length === 1,
      priceFormat: { type: "custom", formatter: formatPrice, minMove: unit === " WETH" ? 0.000000001 : 0.01 },
    });
    series.setData(points.map(point => ({ time: (point.at / 1000) as UTCTimestamp, value: point.value })));
    if (firstRender) chart.timeScale().fitContent();
  }, [daily, points, formatPrice, unit]);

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
      <strong>{formatPrice(active.value)}{unit}</strong>
      <span>{formatTime(active.at)}</span>
    </div>
    <div ref={container} className="chart-body"/>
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
      <div><dt>Observed low</dt><dd>{formatPrice(Math.min(...values))}{unit}</dd></div>
      <div><dt>Observed high</dt><dd>{formatPrice(Math.max(...values))}{unit}</dd></div>
      <div><dt>Observations</dt><dd>{points.length.toLocaleString()}</dd></div>
    </dl>}
  </>;
}
