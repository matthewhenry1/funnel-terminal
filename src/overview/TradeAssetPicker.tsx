import { useEffect, useRef, useState } from "react";
import { accountNetworks } from "../onchain/account-networks.js";
import { ethereumSepoliaId, solanaMainnetId } from "../onchain/network-ids.js";
import { assetName } from "./AssetMark.js";
import { TokenArtwork } from "./TokenArtwork.js";
import { ChoiceDialog } from "./ChoiceDialog.js";
import { SearchClear, SearchIcon } from "./TickerSearch.js";
import { assetQueryRank, assetTarget, matchingPools, searchNetworkName as swapNetworkName, type ResolvedAsset } from "./asset-search.js";

export type SwapAsset = { symbol: string; decimals: number; address?: string | null; name?: string };
export type SwapRoute = {
  id: string; chain: string; input: SwapAsset; output: SwapAsset; venue?: string; maxAmountIn?: string; testnet?: boolean;
};

export { searchNetworkName as swapNetworkName } from "./asset-search.js";

type Lookup = { key: string; tokens: ResolvedAsset[]; incomplete: boolean };

export function TradeAssetPicker({ side, selected, routes, disabled, onSelect }: {
  side: "input" | "output"; selected: SwapRoute; routes: SwapRoute[]; disabled: boolean; onSelect: (id: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [network, setNetwork] = useState("");
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [retry, setRetry] = useState(0);
  const isSell = side === "input";
  const otherSide = isSell ? "output" : "input";
  const networks = [...Object.entries(accountNetworks).map(([chain, config]) => ({ chain, name: config.name })),
    { chain: solanaMainnetId, name: "Solana" }];
  const search = query.trim().replace(/^\$/, "").toLowerCase();
  const target = assetTarget(query);
  const knownPools = matchingPools(query, target).filter(pool => (!network || pool.chain === network) &&
    (target || search === pool.symbol.toLowerCase()));
  const paired = knownPools.find(pool => target?.pairLink && pool.pool === target.address);
  const address = paired?.token ?? target?.address;
  const selectedChain = target?.chain ?? paired?.chain;
  const visible = routes.flatMap(route => {
    if ((network && route.chain !== network) || (selectedChain && route.chain !== selectedChain)) return [];
    const token = route[side];
    if (target) {
      const routeAddress = token.address?.startsWith("0x") ? token.address.toLowerCase() : token.address;
      return address === routeAddress ? [{ route, rank: 0 }] : [];
    }
    const rank = assetQueryRank(search, token.symbol, token.name ?? assetName(token.symbol));
    const context = [swapNetworkName(route.chain), route.venue, route.testnet ? "testnet" : ""].join(" ").toLowerCase();
    return Number.isFinite(rank) ? [{ route, rank }] : context.includes(search) ? [{ route, rank: 5 }] : [];
  }).sort((a, b) => a.rank - b.rank).map(item => item.route);
  const mainnet = visible.filter(route => !route.testnet);
  const testnet = visible.filter(route => route.testnet);
  const compatible = !network || (selectedChain ? network === selectedChain :
    target?.kind === "solana" ? network === solanaMainnetId : Object.hasOwn(accountNetworks, network));
  const lookupChain = network || selectedChain;
  const lookupKey = target && compatible && !visible.length && !knownPools.length && !target.pairLink ? new URLSearchParams({
    address: target.address, ...(lookupChain && { chain: lookupChain }),
  }).toString() : null;

  useEffect(() => {
    if (!lookupKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/token-lookup?" + lookupKey, { signal: controller.signal });
        if (!response.ok) throw new Error("Token lookup failed");
        const result = await response.json();
        if (!controller.signal.aborted) setLookup({ key: lookupKey, tokens: result.tokens, incomplete: result.incomplete });
      } catch {
        if (!controller.signal.aborted) setLookup({ key: lookupKey, tokens: [], incomplete: true });
      }
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [lookupKey, retry]);

  const result = lookupKey && lookup?.key === lookupKey ? lookup : null;
  const pending = Boolean(lookupKey && !result);
  const onchainMatches: ResolvedAsset[] = knownPools.filter(pool => !visible.some(route =>
    route.chain === pool.chain && route[side].address === pool.token)).map(pool => ({
    chain: pool.chain, address: pool.token, name: pool.symbol, symbol: pool.symbol, network: pool.network, source: pool.source,
    sourceUrl: pool.explorer + (pool.kind === "evm" ? "/token/" : "/address/") + pool.token,
  }));
  const tokenMatches = [...onchainMatches, ...(result?.tokens ?? [])];

  function focusResult(offset: number) {
    const options = [...(results.current?.querySelectorAll<HTMLButtonElement>("button[data-route-choice]") ?? [])];
    if (!options.length) return;
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    if (index === -1) options[offset < 0 ? options.length - 1 : 0].focus();
    else if ((index === 0 && offset < 0) || (index === options.length - 1 && offset > 0)) input.current?.focus();
    else options[index + offset].focus();
  }

  return <ChoiceDialog title={isSell ? "Select a token to sell" : "Select a token to buy"} disabled={disabled}
    triggerLabel={<span className="trade-asset"><TokenArtwork chain={selected.chain} address={selected[side].address} symbol={selected[side].symbol}/>{selected.testnet ? "Test " : ""}{selected[side].symbol}
      <span aria-hidden="true">▾</span></span>}
    onDismiss={() => { setQuery(""); setNetwork(""); setLookup(null); }}>
    {close => {
      function choose(route: SwapRoute) {
        if (route.id !== selected.id) onSelect(route.id);
        close();
      }
      return <>
        <div className="choice-toolbar">
          <div className="choice-search">
            <SearchIcon/>
            <input ref={input} type="search" data-choice-focus data-address={Boolean(target)} aria-label="Search tokens"
              placeholder="Name, symbol, or address" value={query} autoComplete="off" spellCheck={false}
              onChange={event => setQuery(event.currentTarget.value)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if ((event.key === "ArrowDown" || event.key === "ArrowUp") && visible.length) {
                  event.preventDefault();
                  focusResult(event.key === "ArrowDown" ? 1 : -1);
                } else if (event.key === "Enter" && visible.length === 1) {
                  event.preventDefault();
                  choose(visible[0]);
                }
              }}/>
            {query && <SearchClear onClear={() => { setQuery(""); input.current?.focus(); }}/>}
          </div>
          <select className="choice-network" aria-label="Filter by network" value={network} onChange={event => setNetwork(event.currentTarget.value)}>
            <option value="">All networks</option>
            {networks.map(({ chain, name }) => <option key={chain} value={chain}>{name}</option>)}
            {routes.some(route => route.testnet) && <option value={ethereumSepoliaId}>Sepolia testnet</option>}
          </select>
        </div>
        <div ref={results} className="choice-scroll" onKeyDown={event => {
          if ((event.key === "ArrowDown" || event.key === "ArrowUp") && event.target instanceof HTMLButtonElement &&
              event.target.hasAttribute("data-route-choice")) {
            event.preventDefault();
            focusResult(event.key === "ArrowDown" ? 1 : -1);
          }
        }}>
          {mainnet.length > 0 && <ul className="choice-list" aria-label="Mainnet tokens">{mainnet.map(route => {
            const token = route[side];
            const active = route.id === selected.id;
            return <li key={route.id}><button type="button" data-route-choice aria-pressed={active} onClick={() => choose(route)}>
              <span className="choice-mark"><TokenArtwork chain={route.chain} address={token.address} symbol={token.symbol}/></span>
              <span className="choice-identity"><strong>{token.name ?? assetName(token.symbol)}</strong>
                <small>{token.symbol} · {swapNetworkName(route.chain)}</small></span>
              <span className="choice-pair">{isSell ? "Buy" : "Sell"} {route[otherSide].symbol}</span>
              {active && <span className="choice-check" aria-hidden="true">✓</span>}
            </button></li>;
          })}</ul>}
          {testnet.length > 0 && <ul className="choice-list choice-tests" aria-label="Test routes">{testnet.map(route =>
            <li key={route.id}><button type="button" data-route-choice aria-pressed={route.id === selected.id} onClick={() => choose(route)}>
              <span className="choice-mark"><TokenArtwork chain={route.chain} address={route[side].address} symbol={route[side].symbol}/></span>
              <span className="choice-identity"><strong>{swapNetworkName(route.chain)}</strong>
                <small>Test {route.input.symbol} → Test {route.output.symbol}</small></span>
              {route.id === selected.id && <span className="choice-check" aria-hidden="true">✓</span>}
            </button></li>)}</ul>}
          {tokenMatches.length > 0 && <ul className="choice-list" aria-label="Onchain matches">
            {tokenMatches.map(token => {
              const coveredPool = knownPools.find(pool => pool.chain === token.chain && pool.token === token.address);
              return <li key={token.chain + token.address} className="choice-token-result">
                <span className="choice-mark"><TokenArtwork chain={token.chain} address={token.address} symbol={token.symbol ?? "?"}/></span>
                <span className="choice-identity"><strong title={token.name ?? undefined}>{token.symbol ?? token.name ?? "Token mint"}</strong>
                  <small className="choice-token-meta"><span>{token.network}</span>
                    <a href={token.sourceUrl} target="_blank" rel="noreferrer" title={token.address}>
                      {token.address.slice(0, 6)}…{token.address.slice(-4)} ↗
                    </a></small></span>
                <span className="choice-pair">No Terminal swap
                  {coveredPool && <a className="choice-market-link" href={"/alpha?pool=" + coveredPool.id}>View pool ↗</a>}
                </span>
              </li>;
            })}
          </ul>}
          {!visible.length && (!tokenMatches.length || result?.incomplete) && <p className="choice-empty" role="status">
            {pending ? "Looking up token…" : result?.incomplete ? "Some networks couldn’t be checked." :
              target && !compatible ? "Select a network that matches the address." :
              target?.pairLink ? "No matching pool in Terminal." :
              target ? "No token found on the checked networks." : "No matching swaps. Try a symbol, contract, or token link."}
          </p>}
          {result?.incomplete && <button className="glass-control choice-retry" type="button" onClick={() => {
            setLookup(null);
            setRetry(attempt => attempt + 1);
          }}>Retry lookup</button>}
        </div>
      </>;
    }}
  </ChoiceDialog>;
}
