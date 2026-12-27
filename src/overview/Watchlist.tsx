import { useEffect, useRef, useState } from "react";
import type { PointerEvent, ReactNode } from "react";
import { AssetMark } from "./AssetMark.js";

type Instrument = { id: string; name: string; group: string };
type Sort = "manual" | "symbol" | "change";
type Drag = { id: string; pointerId: number; startY: number; y: number; active: boolean };
const orderKey = "terminal-watchlist-order";

function readOrder(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(orderKey) ?? "[]");
    return Array.isArray(saved) ? saved.filter(item => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function Watchlist<T extends Instrument>({ items, selectedId, onSelect, compareChange, changeGroup, renderPrice, renderChange, renderTrend }: {
  items: T[];
  selectedId: string;
  onSelect: (id: string, moveFocus: boolean) => void;
  compareChange: (a: T, b: T) => number;
  changeGroup: (item: T) => string;
  renderPrice: (item: T) => ReactNode;
  renderChange: (item: T) => ReactNode;
  renderTrend: (item: T) => ReactNode;
}) {
  const [sort, setSort] = useState<Sort>("manual");
  const [order, setOrder] = useState(readOrder);
  const [activeDrag, setActiveDrag] = useState<{ id: string; index: number } | null>(null);
  const [moveMenu, setMoveMenu] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const body = useRef<HTMLTableSectionElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const frame = useRef(0);
  const droppedAt = useRef(-Infinity);
  const positions = new Map(order.map((id, index) => [id, index]));
  const rows = [...items];
  if (sort === "symbol") rows.sort((a, b) => a.id.localeCompare(b.id));
  else if (sort === "change") rows.sort(compareChange);
  else rows.sort((a, b) => (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity));

  const groups = new Map<string, T[]>();
  for (const item of rows) {
    const label = sort === "change" ? changeGroup(item) : "";
    const group = groups.get(label);
    if (group) group.push(item);
    else groups.set(label, [item]);
  }

  function focusGrip(id: string) {
    requestAnimationFrame(() => document.getElementById("move-" + id)?.focus());
  }

  function move(id: string, index: number, restoreFocus = false) {
    const previous = rows.findIndex(item => item.id === id);
    const destination = Math.max(0, Math.min(index, rows.length - 1));
    setMoveMenu(null);
    if (previous < 0 || destination === previous) {
      setAnnouncement(`${id} is already at position ${previous + 1} of ${rows.length}.`);
    } else {
      const next = rows.map(item => item.id).filter(item => item !== id);
      next.splice(destination, 0, id);
      setOrder(next);
      try { localStorage.setItem(orderKey, JSON.stringify(next)); } catch {}
      setAnnouncement(`${id} moved to position ${destination + 1} of ${rows.length}.`);
    }
    if (restoreFocus) focusGrip(id);
  }

  function insertionIndex(id: string, y: number) {
    const siblings = Array.from(body.current?.rows ?? []).filter(row => row.dataset.instrument !== id);
    const before = siblings.findIndex(row => {
      const bounds = row.getBoundingClientRect();
      return y < bounds.top + bounds.height / 2;
    });
    return before === -1 ? siblings.length : before;
  }

  function refreshDrag() {
    const current = drag.current;
    if (!current?.active) return;
    const panel = matchMedia("(min-width: 1100px)").matches
      ? scrollArea.current?.closest<HTMLElement>(".watchlist-below .market-stack") ?? scrollArea.current
      : null;
    const bounds = panel?.getBoundingClientRect();
    const top = (bounds?.top ?? document.querySelector("header")?.getBoundingClientRect().bottom ?? 0) + 42;
    const bottom = (bounds?.bottom ?? window.innerHeight) - 42;
    const scroller = panel ?? window;
    if (current.y < top) scroller.scrollBy(0, -Math.min(14, (top - current.y) / 3));
    if (current.y > bottom) scroller.scrollBy(0, Math.min(14, (current.y - bottom) / 3));
    const index = insertionIndex(current.id, current.y);
    setActiveDrag(previous => previous?.id === current.id && previous.index === index ? previous : { id: current.id, index });
    frame.current = requestAnimationFrame(refreshDrag);
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (event.button !== 0 || !event.isPrimary) return;
    drag.current = { id, pointerId: event.pointerId, startY: event.clientY, y: event.clientY, active: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function updateDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    current.y = event.clientY;
    if (current.active || Math.abs(current.y - current.startY) < 6) return;
    current.active = true;
    setMoveMenu(null);
    refreshDrag();
  }

  function finishDrag(event?: PointerEvent<HTMLButtonElement>, commit = false) {
    const current = drag.current;
    if (!current || (event && current.pointerId !== event.pointerId)) return;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    setActiveDrag(null);
    if (!current.active) return;
    droppedAt.current = performance.now();
    if (commit) move(current.id, insertionIndex(current.id, event?.clientY ?? current.y), true);
    else setAnnouncement("Reorder canceled.");
  }

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const otherRows = activeDrag ? rows.filter(row => row.id !== activeDrag.id) : [];
  const beforeId = activeDrag && otherRows[activeDrag.index]?.id;
  const afterId = activeDrag && !beforeId && otherRows.at(-1)?.id;

  return <section id="watchlist" className="panel watchlist" aria-labelledby="watch-title">
    <div className="section-head">
      <h2 id="watch-title" tabIndex={-1}>Watchlist</h2>
      <label>Sort <select value={sort} onChange={event => {
        finishDrag();
        setMoveMenu(null);
        setSort(event.target.value as Sort);
      }}>
        <option value="manual">My order</option><option value="symbol">Symbol</option><option value="change">Change</option>
      </select></label>
    </div>
    {sort === "change" && <p className="watch-sort-note">Comparison periods vary by instrument.</p>}
    <p id="watchlist-reorder-help" className="visually-hidden">Drag to reorder, press Alt and an arrow key, or open move options.</p>
    <p className="visually-hidden" role="status" aria-live="polite">{announcement}</p>
    <div className="watchlist-scroll" ref={scrollArea}>
    <table><thead><tr><th scope="col">Instrument</th><th scope="col">Value (USD)</th><th scope="col">Change</th><th scope="col" className="trend">7D trend</th></tr></thead>
      {[...groups].map(([label, group]) => <tbody key={label} ref={sort === "manual" ? body : undefined}>
        {label && <tr className="watch-change-group"><th scope="rowgroup" colSpan={4}>{label}</th></tr>}
        {group.map((item, index) => <tr key={item.id} data-instrument={item.id}
        className={item.id === selectedId ? "selected" : ""}
        onClick={event => {
          if (!(event.target instanceof Element) || event.target.closest("button, a, .watch-reorder")) return;
          onSelect(item.id, window.matchMedia("(width < 1100px)").matches);
        }}
        data-dragging={activeDrag?.id === item.id || undefined}
        data-drop={item.id === beforeId ? "before" : item.id === afterId ? "after" : undefined}>
        <th scope="row"><div className="watch-instrument">
          {sort === "manual" && <div className="watch-reorder"
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMoveMenu(null); }}
            onKeyDown={event => {
              if (event.key !== "Escape" || (!drag.current && moveMenu !== item.id)) return;
              event.preventDefault();
              finishDrag();
              setMoveMenu(null);
              focusGrip(item.id);
            }}>
            <button type="button" className="watch-grip" id={"move-" + item.id}
              aria-label={`Reorder ${item.id}`} title={`Reorder ${item.id}`}
              aria-expanded={moveMenu === item.id} aria-describedby="watchlist-reorder-help"
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              onPointerDown={event => startDrag(event, item.id)}
              onPointerMove={updateDrag}
              onPointerUp={event => finishDrag(event, true)}
              onPointerCancel={event => finishDrag(event)}
              onLostPointerCapture={event => finishDrag(event)}
              onKeyDown={event => {
                if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
                event.preventDefault();
                move(item.id, index + (event.key === "ArrowUp" ? -1 : 1), true);
              }}
              onClick={event => {
                if (event.detail && performance.now() - droppedAt.current < 350) return;
                setMoveMenu(previous => previous === item.id ? null : item.id);
              }}>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
                {[4, 8, 12].flatMap(y => [6, 10].map(x => <circle key={x + ":" + y} cx={x} cy={y} r="1.1"/>))}
              </svg>
            </button>
            {moveMenu === item.id && <div className={index >= rows.length - 2 ? "watch-move-options above" : "watch-move-options"}
              role="group" aria-label={`Move ${item.id}`}>
              <button type="button" disabled={index === 0} onClick={() => move(item.id, index - 1, true)}>Move up</button>
              <button type="button" disabled={index === rows.length - 1} onClick={() => move(item.id, index + 1, true)}>Move down</button>
            </div>}
          </div>}
          <button className="watch-select" aria-pressed={item.id === selectedId} onClick={event =>
            onSelect(item.id, event.detail === 0 || window.matchMedia("(width < 1100px)").matches)}>
            <AssetMark id={item.id}/><span>{item.group === "private" ? item.name : item.id}
              <small>{item.group === "private" ? "Private" : item.name}</small></span>
          </button>
        </div></th>
        <td>{renderPrice(item)}</td><td>{renderChange(item)}</td><td className="trend">{renderTrend(item)}</td>
        </tr>)}
      </tbody>)}
    </table>
    </div>
  </section>;
}
