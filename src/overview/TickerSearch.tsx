import { assetIdForAddress, instrumentProfileId } from "../research/asset-identity.js";
import { profileIssuer } from "../research/coverage.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AssetMark } from "./AssetMark.js";
import { TokenArtwork } from "./TokenArtwork.js";
import { assetQueryRank, assetTarget, matchingPools, searchNetworkName, type ResolvedAsset } from "./asset-search.js";
import type { SwapRoute } from "./TradeAssetPicker.js";

type Instrument = { id: string; name: string; group: string };
type Result = { key: string; title: string; detail: string; category: string;
  destination: { instrument: string } | { profile: string } | { assetProfile: string } | { path: string } | { external: string };
  art: { symbol: string; chain?: string; address?: string | null } };

export function SearchIcon() {
  return <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <circle cx="8.5" cy="8.5" r="4.5"/><path d="m12 12 4 4" strokeLinecap="round"/>
  </svg>;
}

export function SearchClear({ onClear }: { onClear: () => void }) {
  return <button className="asset-search-clear" type="button" aria-label="Clear search" onMouseDown={event => event.preventDefault()} onClick={onClear}>
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>
  </button>;
}

export function TickerSearch({ instruments, onSelect, onProfile, onAssetProfile, onNavigate, onClose }: {
  instruments: Instrument[];
  onSelect: (id: string) => void;
  onProfile: (id: string) => void;
  onAssetProfile: (id: string) => void;
  onNavigate: (path: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [routes, setRoutes] = useState<SwapRoute[]>([]);
  const [lookup, setLookup] = useState<{ key: string; tokens: ResolvedAsset[]; incomplete: boolean } | null>(null);
  const term = query.trim().replace(/^\$/, "").toLowerCase();
  const target = assetTarget(query);
  const pools = matchingPools(query, target);
  const lookupKey = target && !target.pairLink && !pools.length ? new URLSearchParams({
    address: target.address, ...(target.chain && { chain: target.chain }),
  }).toString() : null;
  const lookupResult = lookup?.key === lookupKey ? lookup : null;
  const eligibleForRoutes = Boolean(term && (target || pools.length));
  const ranked: { rank: number; result: Result }[] = [];
  for (const item of instruments) {
    const rank = target ? Infinity : assetQueryRank(term, item.id, item.name);
    if (!Number.isFinite(rank)) continue;
    ranked.push({ rank, result: { key: "market-" + item.id, title: item.group === "private" ? item.name : item.id,
      detail: item.group === "private" ? "Valuation" : item.name, category: "Markets", destination: { instrument: item.id },
      art: { symbol: item.id } } });
  }
  if (term && !target) {
    for (const item of instruments) {
      const issuer = profileIssuer(item.id);
      const assetProfile = instrumentProfileId(item.id);
      if (!issuer && !assetProfile) continue;
      const rank = assetQueryRank(term.replace(/\s+(?:(?:company|asset) )?profile$/, ""), item.id, item.name);
      if (!Number.isFinite(rank)) continue;
      ranked.push({ rank: rank + 0.05, result: { key: "profile-" + item.id, title: issuer?.name ?? item.name,
        detail: item.id + (issuer ? " · Company profile" : " · Asset profile"), category: "Research",
        destination: assetProfile ? { assetProfile } : { profile: item.id },
        art: { symbol: item.id } } });
    }
  }
  for (const pool of pools) {
    const art = { symbol: pool.symbol, chain: pool.chain, address: pool.token };
    const assetProfile = assetIdForAddress(pool.chain, pool.token);
    if (assetProfile && (target || term) && (pool.symbol !== "TENDIES" || target)) {
      ranked.push({ rank: target ? 0.05 : assetQueryRank(term, pool.symbol, pool.symbol) + 0.12, result: {
        key: "asset-profile-" + pool.id, title: pool.symbol, detail: pool.network + " · Asset profile",
        category: "Research", destination: { assetProfile }, art,
      } });
    }
    ranked.push({ rank: target ? 0 : assetQueryRank(term, pool.symbol, pool.symbol) + 0.1, result: {
      key: "alpha-" + pool.id, title: pool.symbol + " / " + pool.quoteUnit, detail: pool.network + " · " + pool.venue,
      category: "Alpha", destination: { path: "/alpha?pool=" + pool.id }, art,
    } });
  }
  const tradeRoutes = eligibleForRoutes ? routes : [];
  for (const route of tradeRoutes) {
    const market = pools.find(pool => pool.chain === route.chain && [route.input.address, route.output.address].includes(pool.token));
    const asset = [route.output, route.input].find(asset => asset.address && target?.address === asset.address &&
      (!target.chain || route.chain === target.chain));
    const art = market ? { symbol: market.symbol, chain: market.chain, address: market.token } :
      asset ? { symbol: asset.symbol, chain: route.chain, address: asset.address } : null;
    if (!art) continue;
    ranked.push({ rank: 5, result: { key: "trade-" + route.id, title: route.input.symbol + " → " + route.output.symbol,
      detail: [searchNetworkName(route.chain), route.venue].filter(Boolean).join(" · "),
      category: route.testnet ? "Test trade" : "Trade", destination: { path: "/trade?route=" + route.id }, art,
    } });
  }
  for (const token of lookupResult?.tokens ?? []) {
    ranked.push({ rank: 8, result: { key: token.chain + token.address, title: token.symbol ?? token.name ?? "Token",
      detail: token.network + " · " + token.address.slice(0, 6) + "…" + token.address.slice(-4),
      category: "Explorer ↗", destination: { external: token.sourceUrl },
      art: { symbol: token.symbol ?? "?", chain: token.chain, address: token.address } } });
  }
  const results = ranked.sort((a, b) => a.rank - b.rank).map(item => item.result);
  const selectedIndex = Math.min(active, results.length - 1);
  const selected = results[selectedIndex];

  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    const viewport = window.visualViewport;
    const size = () => {
      modal.style.setProperty("--search-viewport-height", viewport ? viewport.height + "px" : "100dvh");
      modal.style.setProperty("--search-viewport-top", (viewport?.offsetTop ?? 0) + "px");
    };
    size();
    modal.showModal();
    input.current?.focus({ preventScroll: true });
    viewport?.addEventListener("resize", size);
    viewport?.addEventListener("scroll", size);
    return () => {
      modal.close();
      viewport?.removeEventListener("resize", size);
      viewport?.removeEventListener("scroll", size);
    };
  }, []);

  useEffect(() => {
    if (!eligibleForRoutes) return;
    const controller = new AbortController();
    fetch("/api/trade/onchain", { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error("Trade routes unavailable");
      return response.json();
    }).then(response => {
      if (!controller.signal.aborted && Array.isArray(response.routes)) setRoutes(response.routes);
    }).catch(() => {});
    return () => controller.abort();
  }, [eligibleForRoutes]);

  useEffect(() => {
    if (!lookupKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/token-lookup?" + lookupKey, { signal: controller.signal });
        if (!response.ok) throw new Error("Token lookup unavailable");
        const reply = await response.json();
        if (!controller.signal.aborted) setLookup({ key: lookupKey, tokens: reply.tokens, incomplete: reply.incomplete });
      } catch {
        if (!controller.signal.aborted) setLookup({ key: lookupKey, tokens: [], incomplete: true });
      }
    }, 280);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [lookupKey]);

  useEffect(() => {
    const row = selected && document.getElementById("search-result-" + selected.key);
    if (!row || !list.current) return;
    const bounds = list.current.getBoundingClientRect();
    const option = row.getBoundingClientRect();
    if (option.bottom > bounds.bottom) list.current.scrollTop += option.bottom - bounds.bottom;
    else if (option.top < bounds.top) list.current.scrollTop += option.top - bounds.top;
  }, [selected?.key]);

  function choose(result: Result) {
    if ("instrument" in result.destination) onSelect(result.destination.instrument);
    else if ("profile" in result.destination) onProfile(result.destination.profile);
    else if ("assetProfile" in result.destination) onAssetProfile(result.destination.assetProfile);
    else if ("path" in result.destination) onNavigate(result.destination.path);
    else {
      open(result.destination.external, "_blank", "noopener,noreferrer");
      onClose();
    }
  }

  function changeQuery(value: string) {
    setQuery(value);
    setActive(0);
  }

  return <dialog className="search-dialog" ref={dialog} aria-labelledby="search-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="search-shell">
      <div className="search-field">
        <SearchIcon/>
        <label id="search-title" className="visually-hidden" htmlFor="ticker-input">Search Terminal</label>
        <input ref={input} id="ticker-input" role="combobox" autoComplete="off" spellCheck={false} aria-autocomplete="list"
          placeholder="Ticker, contract, or link" data-address={Boolean(target)} aria-controls="ticker-results" aria-expanded="true"
          aria-activedescendant={selected ? "search-result-" + selected.key : undefined}
          value={query} onChange={event => changeQuery(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !results.length) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setActive((selectedIndex + results.length + (event.key === "ArrowDown" ? 1 : -1)) % results.length);
            }
            if (event.key === "Enter" && selected) {
              event.preventDefault();
              choose(selected);
            }
          }}/>
        {query && <SearchClear onClear={() => { changeQuery(""); input.current?.focus(); }}/>}
        <button className="search-close" type="button" onClick={onClose} aria-label="Cancel search">
          <kbd>Esc</kbd><span>Cancel</span>
        </button>
      </div>
      <ul id="ticker-results" ref={list} role="listbox" aria-label="Search results">
        {results.map((item, index) => <li key={item.key} role="option" aria-selected={index === selectedIndex}
          id={"search-result-" + item.key} onMouseMove={() => setActive(index)}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(item)}>
          {item.art.chain ? <TokenArtwork chain={item.art.chain} address={item.art.address} symbol={item.art.symbol}/>
            : <AssetMark id={item.art.symbol}/>}
          <span className="search-result-text"><strong>{item.title}</strong><span>{item.detail}</span></span>
          <small>{item.category}</small>
        </li>)}
      </ul>
      {!results.length && <p className="empty" role="status">{lookupKey && !lookupResult ? "Looking up token…" :
        lookupResult?.incomplete ? "Some networks couldn’t be checked." : "No matching instruments or tokens."}</p>}
    </div>
  </dialog>;
}
