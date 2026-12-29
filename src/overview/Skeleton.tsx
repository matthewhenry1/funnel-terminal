import type { ReactNode } from "react";
import "./skeleton.css";

export function Skeleton({ label, className = "", children }: {
  label: string; className?: string; children: ReactNode;
}) {
  return <div className={"skeleton " + className}>
    <span className="visually-hidden" role="status">{label}</span>
    <div className="skeleton-content" aria-hidden="true">{children}</div>
  </div>;
}

export function RowSkeleton({ label, rows = 4, marks = true }: { label: string; rows?: number; marks?: boolean }) {
  return <Skeleton label={label} className="skeleton-rows">
    {Array.from({ length: rows }, (_, index) => <div className="skeleton-row" key={index}>
      {marks && <span className="skeleton-mark"/>}
      <div className="skeleton-lines"><span/><span/></div>
      {marks && <span className="skeleton-row-value"/>}
    </div>)}
  </Skeleton>;
}

export function SwapSkeleton() {
  return <Skeleton label="Loading swap ticket" className="skeleton-swap swap-ticket-surface">
    <div className="skeleton-swap-head"><span className="skeleton-mark"/><div className="skeleton-lines"><span/><span/></div><span className="skeleton-pill"/></div>
    {["sell", "buy"].map(side => <div className="skeleton-swap-amount" key={side}>
      <div className="skeleton-lines"><span/><span/></div><span className="skeleton-pill"/>
    </div>)}
    <span className="skeleton-action"/>
  </Skeleton>;
}

export function ViewSkeleton({ view }: { view: "alpha" | "trade" | "portfolio" }) {
  return <main className={`workspace route-skeleton-${view}${view === "alpha" ? "" : " centered-workspace"}`} aria-label={
    view === "alpha" ? "Alpha" : view === "trade" ? "Trade" : "Portfolio"
  }>
    {view === "trade" ? <div className="swap-workspace"><SwapSkeleton/></div> : view === "alpha" ? <>
      <div className="skeleton-alpha-tabs" aria-hidden="true">
        {Array.from({ length: 4 }, (_, index) => <span className="skeleton-pill" key={index}/>)}
      </div>
      <RowSkeleton label="Loading Alpha" rows={5}/>
    </> : <Skeleton label="Loading Portfolio" className="skeleton-portfolio">
      <span className="skeleton-mark"/>
      <div className="skeleton-lines"><span/><span/></div>
      <span className="skeleton-action"/>
    </Skeleton>}
  </main>;
}
