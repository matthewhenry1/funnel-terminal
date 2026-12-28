import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

type Panel = "watchlist" | "wire";
const watchlistMin = 264;
const watchlistRail = 58;
const railDragThreshold = 24;

export function usePanel(panel: Panel) {
  const key = "terminal-width-" + panel;
  const left = panel === "watchlist";
  const [width, setWidth] = useState(() => {
    const saved = localStorage.getItem(key);
    if (saved === null || !Number.isFinite(+saved)) return undefined;
    return left && +saved < watchlistMin ? undefined : +saved;
  });
  const [compact, setCompact] = useState(() => {
    if (!left) return false;
    const mode = localStorage.getItem(key + "-compact");
    if (mode !== null) return mode === "true";
    const saved = localStorage.getItem(key);
    return saved !== null && Number.isFinite(+saved) && +saved < watchlistMin;
  });
  const [closed, setClosed] = useState(() => localStorage.getItem(key + "-closed") === "true");
  const id = left ? "watchlist" : "wire-panel";
  const name = left ? "Watchlist" : "Wire";
  const direction = left ? 1 : -1;
  const drag = useRef<{ x: number; width: number; moved: boolean; fromRail: boolean } | null>(null);
  const min = left ? watchlistMin : 260;
  const collapseThreshold = left ? 26 : 200;

  useLayoutEffect(() => {
    localStorage.setItem(key + "-closed", String(closed));
    if (left) localStorage.setItem(key + "-compact", String(compact));
    if (width !== undefined) localStorage.setItem(key, String(width));
  }, [key, left, closed, compact, width]);

  function resize(px: number) {
    if (px < collapseThreshold) {
      setClosed(true);
      return;
    }
    setClosed(false);
    if (left && px < watchlistMin) {
      setCompact(true);
    } else {
      const limit = Math.min(innerWidth * (left ? .27 : .30), left ? 460 : 520);
      setCompact(false);
      setWidth(Math.round(Math.max(min, Math.min(px, limit))));
    }
  }

  function currentWidth() {
    return document.getElementById(id)!.offsetWidth;
  }

  const label = closed ? "Show " + name : left
    ? compact ? "Expand Watchlist" : "Collapse Watchlist to logos"
    : "Hide " + name;
  const handle = <button className={"panel-handle handle-" + panel} type="button"
    aria-controls={id} aria-expanded={!closed} aria-label={label}
    title={label + " · Drag or use arrow keys to resize"}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = {
        x: event.clientX, width: closed ? collapseThreshold - 12 : currentWidth(), moved: false,
        fromRail: left && compact && !closed,
      };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const delta = (event.clientX - start.x) * direction;
      if (!start.moved && Math.abs(delta) < 4) return;
      start.moved = true;
      if (start.fromRail) {
        if (delta >= railDragThreshold) resize((width ?? watchlistMin) + delta - railDragThreshold);
        else resize(delta <= -railDragThreshold ? 0 : watchlistRail);
      } else {
        resize(start.width + delta);
      }
    }}
    onPointerCancel={() => { drag.current = null; }}
    onClick={event => {
      if (!event.detail || !drag.current?.moved) {
        if (left && !closed) setCompact(!compact);
        else setClosed(!closed);
      }
      drag.current = null;
    }}
    onKeyDown={event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const step = direction * (event.key === "ArrowRight" ? 20 : -20);
      if (closed) {
        if (step > 0) setClosed(false);
      } else if (left && compact) {
        if (step > 0) setCompact(false);
        else setClosed(true);
      } else if (left) {
        resize(currentWidth() + step);
      } else if (currentWidth() <= min && step < 0) setClosed(true);
      else resize(currentWidth() + step);
    }}>
    <svg width="12" height="16" viewBox="0 0 12 16" fill="none" aria-hidden="true">
      <path d={left ? "M4 4l4 4-4 4" : "M8 4L4 8l4 4"} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
    </svg>
  </button>;
  const visibleWidth = left && compact ? watchlistRail : width;
  const style = { ["--" + panel + "-width"]: visibleWidth === undefined ? undefined : visibleWidth + "px" } as CSSProperties;
  return { closed, style, handle };
}
