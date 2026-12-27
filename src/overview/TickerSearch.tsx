import { useEffect, useRef, useState } from "react";
import { AssetMark } from "./AssetMark.js";

type Instrument = { id: string; name: string; group: string };

export function SearchIcon() {
  return <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <circle cx="8.5" cy="8.5" r="4.5"/><path d="m12 12 4 4" strokeLinecap="round"/>
  </svg>;
}

export function SidebarIcon() {
  return <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <rect x="2.8" y="4" width="14.4" height="12" rx="2"/><path d="M12.5 4v12"/>
  </svg>;
}

export function TickerSearch({ instruments, onSelect, onClose }: {
  instruments: Instrument[];
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const term = query.trim().toLowerCase();
  const results = instruments.filter(item =>
    item.id.toLowerCase().includes(term) || item.name.toLowerCase().includes(term));
  const selected = results[active];

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    if (selected) document.getElementById("search-result-" + selected.id)?.scrollIntoView({ block: "nearest" });
  }, [selected?.id]);

  function choose(id: string) {
    onSelect(id);
  }

  return <dialog className="search-dialog" ref={dialog} aria-labelledby="search-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="search-shell">
      <div className="search-field">
        <SearchIcon/>
        <label id="search-title" className="visually-hidden" htmlFor="ticker-input">Find a ticker</label>
        <input id="ticker-input" autoFocus role="combobox" autoComplete="off" aria-autocomplete="list" placeholder="Search ticker or name…"
          aria-controls="ticker-results" aria-expanded="true"
          aria-activedescendant={selected ? "search-result-" + selected.id : undefined}
          value={query} onChange={event => { setQuery(event.target.value); setActive(0); }}
          onKeyDown={event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (results.length) setActive((active + results.length + (event.key === "ArrowDown" ? 1 : -1)) % results.length);
            }
            if (event.key === "Enter" && selected) {
              event.preventDefault();
              choose(selected.id);
            }
          }}/>
        <button type="button" onClick={onClose} aria-label="Close ticker search"><kbd>Esc</kbd></button>
      </div>
      <ul id="ticker-results" role="listbox" aria-label="Instruments">
        {results.map((item, index) => <li key={item.id} role="option" aria-selected={index === active}
          id={"search-result-" + item.id} onMouseMove={() => setActive(index)}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(item.id)}>
          <AssetMark id={item.id}/><strong>{item.group === "private" ? item.name : item.id}</strong><span>{item.group === "private" ? "Valuation" : item.name}</span><small>{item.group}</small>
        </li>)}
      </ul>
      {results.length === 0 && <p className="empty" role="status">No matching instruments.</p>}
    </div>
  </dialog>;
}
