import { useEffect, useState } from "react";
import bs58 from "bs58";
import { accountNetworks } from "../onchain/account-networks.js";
import { ethereumMainnetId, ethereumSepoliaId, solanaMainnetId } from "../onchain/network-ids.js";
import { assetName } from "./AssetMark.js";
import { TokenArtwork } from "./TokenArtwork.js";
import { ChoiceDialog } from "./ChoiceDialog.js";
import { tendies } from "../market/instruments.js";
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

type ResolvedToken = {
  chain: string; address: string; name: string | null; symbol: string | null; network: string; source: string; sourceUrl: string;
};
type Lookup = { key: string; tokens: ResolvedToken[]; incomplete: boolean };

function addressKind(query: string) {
  if (/^0x[0-9a-f]{40}$/i.test(query)) return "evm";
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(query)) return null;
  return bs58.decode(query).length === 32 ? "solana" : null;
}

export function TradeAssetPicker({ side, selected, routes, disabled, onSelect }: {
  side: "input" | "output"; selected: SwapRoute; routes: SwapRoute[]; disabled: boolean; onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [network, setNetwork] = useState("");
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [retry, setRetry] = useState(0);
  const isSell = side === "input";
  const otherSide = isSell ? "output" : "input";
  const networks = [...Object.entries(accountNetworks).map(([chain, config]) => ({ chain, name: config.name })),
    { chain: solanaMainnetId, name: "Solana" }];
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
  const kind = addressKind(query.trim());
  const compatible = !network || (kind === "solana" ? network === solanaMainnetId : Object.hasOwn(accountNetworks, network));
  const lookupKey = kind && compatible && !visible.length ? new URLSearchParams({
    address: query.trim(), ...(network ? { chain: network } : {}),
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
        <div className="choice-search">
          <SearchIcon/>
          <input type="search" data-choice-focus aria-label="Search tokens" placeholder="Name, symbol or address" value={query}
            autoComplete="off" spellCheck={false} onChange={event => setQuery(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (visible.length === 1) choose(visible[0]);
            }}/>
          <select className="glass-control" aria-label="Filter by network" value={network} onChange={event => setNetwork(event.currentTarget.value)}>
            <option value="">All networks</option>
            {networks.map(({ chain, name }) => <option key={chain} value={chain}>{name}</option>)}
            {routes.some(route => route.testnet) && <option value={ethereumSepoliaId}>Sepolia testnet</option>}
          </select>
        </div>
        <div className="choice-scroll">
          {mainnet.length > 0 && <ul className="choice-list" aria-label="Mainnet tokens">{mainnet.map(route => {
            const token = route[side];
            const active = route.id === selected.id;
            return <li key={route.id}><button type="button" aria-pressed={active} onClick={() => choose(route)}>
              <span className="choice-mark"><TokenArtwork chain={route.chain} address={token.address} symbol={token.symbol}/></span>
              <span className="choice-identity"><strong>{token.name ?? assetName(token.symbol)}</strong>
                <small>{token.symbol} · {swapNetworkName(route.chain)}</small></span>
              <span className="choice-pair">{isSell ? "Buy" : "Sell"} {route[otherSide].symbol}</span>
              {active && <span className="choice-check" aria-hidden="true">✓</span>}
            </button></li>;
          })}</ul>}
          {testnet.length > 0 && <ul className="choice-list choice-tests" aria-label="Test routes">{testnet.map(route =>
            <li key={route.id}><button type="button" aria-pressed={route.id === selected.id} onClick={() => choose(route)}>
              <span className="choice-mark"><TokenArtwork chain={route.chain} address={route[side].address} symbol={route[side].symbol}/></span>
              <span className="choice-identity"><strong>{swapNetworkName(route.chain)}</strong>
                <small>Test {route.input.symbol} → Test {route.output.symbol}</small></span>
              {route.id === selected.id && <span className="choice-check" aria-hidden="true">✓</span>}
            </button></li>)}</ul>}
          {result && result.tokens.length > 0 && <ul className="choice-list" aria-label="Onchain matches">
            {result.tokens.map(token => <li key={token.chain + token.address} className="choice-token-result">
              <span className="choice-mark"><TokenArtwork chain={token.chain} address={token.address} symbol={token.symbol ?? "?"}/></span>
              <span className="choice-identity"><strong title={token.name ?? undefined}>{token.symbol ?? token.name ?? "Token mint"}</strong>
                <small>{token.network} ·{" "}
                  <a href={token.sourceUrl} target="_blank" rel="noreferrer" title={token.address}>
                    {token.address.slice(0, 6)}…{token.address.slice(-4)} ↗
                  </a></small></span>
              <span className="choice-pair">{token.chain === "eip155:4663" ? "Trading unavailable on Robinhood Chain" : "No supported swap route"}
                {token.chain === "eip155:4663" && token.address.toLowerCase() === tendies.contract.toLowerCase() &&
                  <a className="choice-market-link" href="/markets/TENDIES">View market ↗</a>}</span>
            </li>)}
          </ul>}
          {!visible.length && (!result?.tokens.length || result.incomplete) && <p className="choice-empty" role="status">
            {pending ? "Looking up token…" : result?.incomplete ? "Some networks couldn’t be checked." :
              kind && !compatible ? "Select a network that matches the address." :
              kind ? "No token found on the checked networks." : "No matching swap tokens. Paste a contract or mint address to look it up."}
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
