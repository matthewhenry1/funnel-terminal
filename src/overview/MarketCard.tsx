import type { ReactNode } from "react";
import { AssetMark } from "./AssetMark.js";

export function InstrumentTitle({ id, eyebrow, title, headingId, focusable }: {
  id: string; eyebrow: string; title: string; headingId: string; focusable?: boolean;
}) {
  return <div className="instrument-title">
    <AssetMark id={id}/>
    <div>
      <span className="eyebrow">{eyebrow}</span>
      <h2 id={headingId} tabIndex={focusable ? -1 : undefined}>{title}</h2>
    </div>
  </div>;
}

export type MarketReadingProps = {
  amount: string | null; unit?: string; change?: ReactNode; source?: ReactNode; controls?: ReactNode;
};

export function MarketReading({ amount, unit, change, source, controls }: MarketReadingProps) {
  return <div className="market-reading">
    <div className="quote">
      <strong>{amount ?? "—"}</strong>
      {amount !== null && unit && <span>{unit}</span>}
      {amount !== null && change}
      {controls}
    </div>
    {source && <p className="quote-meta">{source}</p>}
  </div>;
}

export function ChartSource({ children, label = "Data source" }: { children: ReactNode; label?: string }) {
  return <details className="chart-source" onKeyDown={event => {
    if (event.key !== "Escape" || !event.currentTarget.open) return;
    event.stopPropagation();
    event.currentTarget.open = false;
    event.currentTarget.querySelector("summary")?.focus();
  }}>
    <summary title={label}>
      <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <circle cx="10" cy="10" r="7.2"/><path d="M10 9v4M10 6.6h.01" strokeLinecap="round"/>
      </svg><span className="visually-hidden">{label}</span>
    </summary>
    <dl>{children}</dl>
  </details>;
}

export type ChartStyle = "line" | "candles";

export function ChartPanel({ status, controls, styleControl, sourceDetails, compact = false, showStyle = true, children, footer }: {
  status: ReactNode;
  controls?: ReactNode;
  styleControl?: { value: ChartStyle; onChange: (value: ChartStyle) => void };
  sourceDetails?: ReactNode;
  compact?: boolean;
  showStyle?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return <div className="chart">
    <div className="chart-toolbar">
      <span className="chart-status" role="status">{status}</span>
      <div className="chart-actions">
        {controls}
        {showStyle && <div className="chart-ranges" role="group" aria-label="Chart style">
          <button type="button" aria-pressed={styleControl?.value !== "candles"}
            onClick={() => styleControl?.onChange("line")}>Line</button>
          <button type="button" aria-pressed={styleControl?.value === "candles"} disabled={!styleControl}
            title={styleControl ? undefined : "Candles require open, high, low, and close data"}
            onClick={() => styleControl?.onChange("candles")}>Candles</button>
        </div>}
        {sourceDetails && <ChartSource>{sourceDetails}</ChartSource>}
      </div>
    </div>
    <div className={compact ? "chart-single" : "chart-viewport"}>{children}</div>
    {footer}
  </div>;
}
