import { useState } from "react";
import { ethereumMainnetId, ethereumSepoliaId, solanaMainnetId } from "../onchain/network-ids.js";
import { AssetMark, assetName } from "./AssetMark.js";
import { ChoiceDialog } from "./ChoiceDialog.js";
import { SearchIcon } from "./TickerSearch.js";

export type SwapAsset = { symbol: string; decimals: number; address?: string | null; name?: string };
export type SwapRoute = {
  id: string; chain: string; input: SwapAsset; output: SwapAsset; venue?: string; maxAmountIn?: string; testnet?: boolean;
};

export function swapNetworkName(chain: string | undefined) {
  if (chain === ethereumMainnetId) return "Ethereum";
  if (chain === ethereumSepoliaId) return "Sepolia testnet";
  return chain === solanaMainnetId ? "Solana" : "Unavailable";
}

export function TradeAssetPicker({ side, selected, routes, disabled, onSelect }: {
  side: "input" | "output"; selected: SwapRoute; routes: SwapRoute[]; disabled: boolean; onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [network, setNetwork] = useState("");
  const isSell = side === "input";
  const otherSide = isSell ? "output" : "input";
  const networks = [...new Set(routes.filter(route => !route.testnet).map(route => route.chain))];
  const search = query.trim().toLowerCase();

  function matches(route: SwapRoute) {
    if (network && route.chain !== network) return false;
    const token = route[side];
    const label = [token.symbol, token.name ?? assetName(token.symbol), swapNetworkName(route.chain), route.venue,
      route.testnet ? "testnet" : ""].join(" ").toLowerCase();
    const address = token.address;
    return label.includes(search) || Boolean(address &&
      (address.startsWith("0x") ? address.toLowerCase().includes(search) : address.includes(query.trim())));
  }

  const visible = routes.filter(matches);
  const mainnet = visible.filter(route => !route.testnet);
  const testnet = visible.filter(route => route.testnet);
  return <ChoiceDialog title={isSell ? "Select a token to sell" : "Select a token to buy"} disabled={disabled}
    triggerLabel={<span className="trade-asset"><AssetMark id={selected[side].symbol}/>{selected.testnet ? "Test " : ""}{selected[side].symbol}
      <span aria-hidden="true">▾</span></span>}
    onDismiss={() => { setQuery(""); setNetwork(""); }}>
    {close => {
      function choose(route: SwapRoute) {
        if (route.id !== selected.id) onSelect(route.id);
        close();
      }
      return <>
        <div className="choice-search">
          <SearchIcon/>
          <input type="search" data-choice-focus aria-label="Search tokens" placeholder="Search tokens" value={query}
            autoComplete="off" spellCheck={false} onChange={event => setQuery(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (visible.length === 1) choose(visible[0]);
            }}/>
          <select className="glass-control" aria-label="Filter by network" value={network} onChange={event => setNetwork(event.currentTarget.value)}>
            <option value="">All networks</option>
            {networks.map(chain => <option key={chain} value={chain}>{swapNetworkName(chain)}</option>)}
            {routes.some(route => route.testnet) && <option value={ethereumSepoliaId}>Sepolia testnet</option>}
          </select>
        </div>
        <div className="choice-scroll">
          {mainnet.length > 0 && <ul className="choice-list" aria-label="Mainnet tokens">{mainnet.map(route => {
            const token = route[side];
            const active = route.id === selected.id;
            return <li key={route.id}><button type="button" aria-pressed={active} onClick={() => choose(route)}>
              <span className="choice-mark"><AssetMark id={token.symbol}/></span>
              <span className="choice-identity"><strong>{token.name ?? assetName(token.symbol)}</strong>
                <small>{token.symbol} · {swapNetworkName(route.chain)}</small></span>
              <span className="choice-pair">{isSell ? "Buy" : "Sell"} {route[otherSide].symbol}</span>
              {active && <span className="choice-check" aria-hidden="true">✓</span>}
            </button></li>;
          })}</ul>}
          {testnet.length > 0 && <ul className="choice-list choice-tests" aria-label="Test routes">{testnet.map(route =>
            <li key={route.id}><button type="button" aria-pressed={route.id === selected.id} onClick={() => choose(route)}>
              <span className="choice-mark"><AssetMark id={route[side].symbol}/></span>
              <span className="choice-identity"><strong>{swapNetworkName(route.chain)}</strong>
                <small>Test {route.input.symbol} → Test {route.output.symbol}</small></span>
              {route.id === selected.id && <span className="choice-check" aria-hidden="true">✓</span>}
            </button></li>)}</ul>}
          {!visible.length && <p className="choice-empty" role="status">No supported tokens found.</p>}
        </div>
      </>;
    }}
  </ChoiceDialog>;
}
