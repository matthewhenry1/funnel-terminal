import { tendies } from "../market/instruments.js";
import { tendiesFallbackRpcUrl, tendiesPoolAddress } from "../market/tendies.js";
import { readCuratedEvmMarket } from "./curated-evm-market.js";
import { readCuratedSolanaMarket } from "./curated-solana-market.js";
import { solanaMainnetId } from "./network-ids.js";

const pumpSwap = {
  chain: solanaMainnetId, network: "Solana", venue: "PumpSwap", kind: "solana", quoteUnit: "SOL",
  quoteToken: "So11111111111111111111111111111111111111112", program: "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
  fallback: { endpoint: "https://solana-rpc.publicnode.com", source: "PublicNode Solana RPC" },
  endpoint: "https://solana.api.pocket.network", source: "Pocket Network Solana RPC", explorer: "https://explorer.solana.com",
};

export const curatedMarkets = [
  { id: "tendies-robinhood", symbol: "TENDIES", chain: "eip155:4663", chainId: 4663, network: "Robinhood Chain", venue: "Uniswap v3",
    version: 3, kind: "evm", token: tendies.contract.toLowerCase(), quoteUnit: "WETH",
    quoteToken: "0x0bd7d308f8e1639fab988df18a8011f41eacad73", pool: tendiesPoolAddress.toLowerCase(),
    factory: "0x1f7d7550b1b028f7571e69a784071f0205fd2efa", endpoint: tendiesFallbackRpcUrl, lookback: 48_000,
    source: "Pinax Robinhood Chain RPC", explorer: "https://robinhoodchain.blockscout.com" },
  { id: "pepe-ethereum", symbol: "PEPE", chain: "eip155:1", chainId: 1, network: "Ethereum", venue: "Uniswap v2",
    version: 2, kind: "evm", token: "0x6982508145454ce325ddbe47a25d4ec3d2311933", quoteUnit: "WETH",
    quoteToken: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", pool: "0xa43fe16908251ee70ef74718545e4fe6c5ccec9f",
    factory: "0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f", endpoint: "https://eth.api.pocket.network", lookback: 360,
    fallback: { endpoint: "https://ethereum-rpc.publicnode.com", source: "PublicNode Ethereum RPC" },
    source: "Pocket Network Ethereum RPC", explorer: "https://etherscan.io" },
  { ...pumpSwap, id: "fartcoin-solana", symbol: "FARTCOIN", token: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    pool: "AmmpSnW5xVeKHTAU9fMjyKEMPgrzmUj3ah5vgvHhAB5J", metadata: "9XQ1xyaxP4ALeRbzj9Rm9KByCuwcLjf5yJ4nbyKLxG5u",
    researchVenue: { id: "fartcoin-raydium-solana", pool: "Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw", venue: "Raydium AMM v4" },
    baseVault: "E1gaED81eE56vJfbtGscMrWYaT5gUevVkqTFjz5rfhb9", quoteVault: "4uRCZ3YcYpvkn7ueoVTKK5RaUMEoyJrR5xYZbTzC7pxy" },
  { ...pumpSwap, id: "neet-solana", symbol: "NEET", token: "Ce2gx9KGXJ6C9Mp5b5x1sn9Mg87JwEbrQby4Zqo3pump",
    pool: "5wNu5QhdpRGrL37ffcd6TMMqZugQgxwafgz477rShtHy", metadata: "GQqLakMQBp32m2HpScU4LE5T2S8hUCBQmzYLJ8eqomES",
    baseVault: "3T2dYJ3mSUaa9Dn3x86PkxZBBSxKGdzu4y9YiN61aa6S", quoteVault: "AJTtu7ZW3sDiq627cBCkrA9JHxMzFaQZYtCoyZnsgWFB" },
];

export const marketMaxFinalityLagMs = 30 * 60_000;
const rpcAvailabilityErrors = new Set(["rpc_rate_limited", "rpc_unavailable", "rpc_incomplete"]);

function marketIdentity(market) {
  return { id: market.id, symbol: market.symbol, chain: market.chain, network: market.network, venue: market.venue, token: market.token,
    quoteToken: market.quoteToken, quoteUnit: market.quoteUnit, pool: market.pool, source: market.source,
    poolUrl: market.explorer + "/address/" + market.pool };
}

export async function collectCuratedMarket(market, previous) {
  const read = market.kind === "evm" ? readCuratedEvmMarket : provider => readCuratedSolanaMarket(provider, undefined, previous?.history?.swaps);
  let provider = market;
  let data;
  try {
    data = await read(provider);
  } catch (error) {
    if (!market.fallback || (!rpcAvailabilityErrors.has(error.message) && error.name !== "TimeoutError" &&
        !(error instanceof TypeError))) throw error;
    provider = { ...market, ...market.fallback };
    data = await read(provider);
  }
  const receivedAt = Date.now();
  const { identity, price } = data;
  const fdv = price && identity.totalSupplyRaw !== null && receivedAt - price.at <= marketMaxFinalityLagMs
    ? price.value * Number(identity.totalSupplyRaw) / 10 ** identity.decimals : null;
  const estimatedFdv = Number.isFinite(fdv) && fdv > 0 ? { value: fdv,
    basis: "total_supply_times_pool_mark", priceAt: price.at, supplyAt: data.anchor.at } : null;
  return { ...marketIdentity(provider), ...data, receivedAt, state: "observed", reason: null, estimatedFdv, marketCap: null };
}

export function emptyCuratedMarket(market, reason = "pending_collection") {
  return { ...marketIdentity(market), state: "unavailable", reason, identity: null, anchor: null, price: null,
    balanceBasis: null, quoteDecimals: null, baseRaw: null, quoteRaw: null, quoteAdjustmentRaw: null, history: null, receivedAt: null,
    estimatedFdv: null, marketCap: null };
}

export function curatedMarketDirectory(id, lookup = () => null) {
  const markets = curatedMarkets.filter(market => id === undefined || market.id === id)
    .map(market => ({ symbol: market.symbol, ...(lookup(market) ?? emptyCuratedMarket(market)) }));
  return { schemaVersion: 1, markets };
}
