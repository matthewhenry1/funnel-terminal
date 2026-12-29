import bs58 from "bs58";
import { accountNetworks } from "../onchain/account-networks.js";
import { curatedMarkets } from "../onchain/curated-markets.js";
import { ethereumSepoliaId, inkMainnetId, solanaMainnetId } from "../onchain/network-ids.js";

const chainBySlug = new Map([
  ["ethereum", "eip155:1"], ["eth", "eip155:1"], ["optimism", "eip155:10"], ["base", "eip155:8453"],
  ["robinhood", "eip155:4663"], ["robinhood-chain", "eip155:4663"], ["ink", inkMainnetId], ["solana", solanaMainnetId],
]);
const networkNames = new Map(Object.entries(accountNetworks).map(([chain, config]) => [chain, config.name]));
const explorerChains = new Map<string, string>([
  ...Object.entries(accountNetworks).map(([chain, config]): [string, string] => [new URL(config.explorer).hostname, chain]),
  ["solscan.io", solanaMainnetId], ["explorer.solana.com", solanaMainnetId],
]);

type AddressTarget = { address: string; kind: "evm" | "solana"; chain?: string; pairLink?: boolean };

function asAddress(value: string): AddressTarget | null {
  if (/^0x[0-9a-f]{40}$/i.test(value)) return { address: value.toLowerCase(), kind: "evm" };
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) || bs58.decode(value).length !== 32) return null;
  return { address: value, kind: "solana" };
}

export function assetTarget(input: string): AddressTarget | null {
  const term = input.trim();
  const raw = asAddress(term);
  if (raw) return raw;
  if (!term.startsWith("https://") || term.length > 1200) return null;
  let url;
  try { url = new URL(term); } catch { return null; }
  const [section, second, third, fourth] = url.pathname.split("/").slice(1);
  let chain: string | undefined;
  let rawAddress: string | null = null;
  let pairLink = false;
  if (url.hostname === "dexscreener.com") {
    chain = chainBySlug.get(section);
    rawAddress = second;
    pairLink = true;
  } else if (url.hostname === "app.uniswap.org") {
    if (section === "explore" && second === "tokens") {
      chain = chainBySlug.get(third);
      rawAddress = fourth;
    } else if (section === "swap") {
      const network = url.searchParams.get("chain");
      chain = network ? chainBySlug.get(network) : undefined;
      if (network && !chain) return null;
      rawAddress = url.searchParams.get("outputCurrency") ?? url.searchParams.get("inputCurrency");
    }
  } else if (section === "token" || section === "address" || section === "account") {
    chain = explorerChains.get(url.hostname);
    rawAddress = second;
  }
  if (!chain && url.hostname !== "app.uniswap.org") return null;
  const target = rawAddress ? asAddress(rawAddress) : null;
  if (!target || (chain && (target.kind === "solana") !== (chain === solanaMainnetId))) return null;
  return { ...target, chain, pairLink };
}

export function matchingPools(term: string, target: AddressTarget | null) {
  if (target) return curatedMarkets.filter(market => (!target.chain || market.chain === target.chain) &&
    (market.token === target.address || market.pool === target.address));
  const symbol = term.trim().replace(/^\$/, "").toUpperCase();
  return symbol ? curatedMarkets.filter(market => market.symbol.startsWith(symbol)) : [];
}

export function assetQueryRank(term: string, ticker: string, name: string) {
  if (!term) return 0;
  const symbol = ticker.toLowerCase();
  const title = name.toLowerCase();
  if (term === symbol) return 0;
  if (term === title) return 1;
  if (symbol.startsWith(term)) return 2;
  if (title.startsWith(term)) return 3;
  return symbol.includes(term) || title.includes(term) ? 4 : Infinity;
}

export function searchNetworkName(chain: string | undefined) {
  if (chain === solanaMainnetId) return "Solana";
  if (chain === ethereumSepoliaId) return "Sepolia testnet";
  return chain ? networkNames.get(chain) ?? "Unavailable" : "Unavailable";
}

export type ResolvedAsset = { chain: string; address: string; name: string | null; symbol: string | null;
  network: string; source: string; sourceUrl: string };
