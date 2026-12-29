import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

type Panel = {
  key: string;
  id: string;
  name: string;
  side: "left" | "right";
};
const logoRailWidth = 66;
const namedWatchlistMin = 128;
const railExpandThreshold = 12;

export function usePanel({ key: panel, id, name, side }: Panel) {
  const key = "terminal-width-" + panel;
  const left = side === "left";
  const min = left ? logoRailWidth : 260;
  const [width, setWidth] = useState(() => {
    if (left && localStorage.getItem(key + "-compact") === "true") return min;
    const saved = localStorage.getItem(key);
    if (saved === null || !Number.isFinite(+saved)) return undefined;
    return left && +saved < namedWatchlistMin ? logoRailWidth : +saved;
  });
  const [closed, setClosed] = useState(() => localStorage.getItem(key + "-closed") === "true");
  const direction = left ? 1 : -1;
  const drag = useRef<{ x: number; width: number; moved: boolean } | null>(null);
  const collapseThreshold = left ? 26 : 200;

  useLayoutEffect(() => {
    localStorage.setItem(key + "-closed", String(closed));
    if (width !== undefined) localStorage.setItem(key, String(width));
    if (left) localStorage.removeItem(key + "-compact");
  }, [key, left, closed, width]);

  function resize(px: number) {
    if (px < collapseThreshold) {
      setClosed(true);
      return;
    }
    const limit = Math.min(innerWidth * (left ? .27 : .30), left ? 460 : 520);
    const next = Math.round(Math.max(min, Math.min(px, limit)));
    setClosed(false);
    setWidth(left && next < namedWatchlistMin ? logoRailWidth : next);
  }

  function currentWidth() {
    return document.getElementById(id)!.offsetWidth;
  }

  const label = (closed ? "Show " : "Hide ") + name;
  const handle = <button className={"panel-handle handle-" + panel} type="button"
    aria-controls={id} aria-expanded={!closed} aria-label={label}
    title={label + " · Drag or use arrow keys to resize"}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, width: closed ? collapseThreshold - 12 : currentWidth(), moved: false };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const delta = (event.clientX - start.x) * direction;
      if (!start.moved && Math.abs(delta) < 4) return;
      start.moved = true;
      // Keep the rail tight while still letting a short outward drag restore names.
      if (left && start.width === logoRailWidth && delta >= railExpandThreshold) {
        resize(namedWatchlistMin + delta - railExpandThreshold);
      } else {
        resize(start.width + delta);
      }
    }}
    onPointerCancel={() => { drag.current = null; }}
    onClick={event => {
      if (!event.detail || !drag.current?.moved) setClosed(!closed);
      drag.current = null;
    }}
    onKeyDown={event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const step = direction * (event.key === "ArrowRight" ? 20 : -20);
      if (closed) {
        if (step > 0) setClosed(false);
      } else if (left && currentWidth() === logoRailWidth && step > 0) {
        resize(namedWatchlistMin);
      } else if (currentWidth() <= min && step < 0) setClosed(true);
      else resize(currentWidth() + step);
    }}>
    <svg width="12" height="16" viewBox="0 0 12 16" fill="none" aria-hidden="true">
      <path d={left ? "M4 4l4 4-4 4" : "M8 4L4 8l4 4"} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
    </svg>
  </button>;
  const style = { ["--" + panel + "-width"]: width === undefined ? undefined : width + "px" } as CSSProperties;
  return { closed, compact: left && width === logoRailWidth, style, handle };
}
