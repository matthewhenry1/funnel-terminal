import { accountNetworks } from "./account-networks.js";
import { PublicKey } from "@solana/web3.js";
import { ethereumSwapRoute } from "../trade/onchain-ethereum.js";
import { solanaSwapRoute } from "../trade/onchain-solana.js";
import { solanaMarketRpc } from "./curated-solana-market.js";
import { inkMainnetId, solanaMainnetGenesis } from "./network-ids.js";
import { alphaRpc, blockRequest, parseBlock } from "./robinhood-launches.js";
import { nftPageParams, queryNftHoldings } from "./portfolio-nfts.js";

const networks = {
  ethereum: {
    route: ethereumSwapRoute, source: "Pocket Network Ethereum RPC", explorer: "https://etherscan.io",
    staleAfterMs: 30 * 60_000,
  },
  solana: {
    route: solanaSwapRoute, source: "Pocket Network Solana RPC", explorer: "https://explorer.solana.com",
    staleAfterMs: 2 * 60_000,
  },
};

const ethereumAddress = /^0x[\da-f]{40}$/i;
const solanaAddress = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const tokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const defaultEvmRpc = requests => alphaRpc(requests, fetch, "https://eth.api.pocket.network");
const defaultSolanaRpc = (method, params) => solanaMarketRpc("https://solana.api.pocket.network", method, params);
const unavailableBalance = { amountRaw: null, observation: null };

function normalizedAccount(network, address) {
  if (typeof address !== "string") return null;
  if (network === "ethereum") return ethereumAddress.test(address) && BigInt(address) > 0n ? address.toLowerCase() : null;
  if (network === "solana" && solanaAddress.test(address)) {
    try { return new PublicKey(address).toBase58() === address ? address : null; } catch { return null; }
  }
  return null;
}

function finalizedBalance(amountRaw, position, observedAt) {
  return { amountRaw: amountRaw.toString(), position, observedAt };
}

const additionalAssets = {
  "eip155:10": [
    { name: "Optimism", symbol: "OP", decimals: 18, address: "0x4200000000000000000000000000000000000042" },
    { symbol: "USDC", decimals: 6, address: "0x0b2c639c533813f4aa9d7837caf62653d097ff85" },
  ],
  "eip155:8453": [
    { symbol: "USDC", decimals: 6, address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
    { name: "aixbt by Virtuals", symbol: "AIXBT", decimals: 18, address: "0x4f9fd6be4a90f2620860d680c0d4d5fb53d1a825" },
    { name: "/onchain", symbol: "ONCHAIN", decimals: 18, address: "0xfef2d7b013b88fec2bfe4d2fee0aeb719af73481" },
  ],
  "eip155:4663": [],
  [inkMainnetId]: [
    { name: "USDT0", symbol: "USD₮0", decimals: 6, address: "0x0200c29006150606b650577bbe7b6248f58470c1" },
  ],
};

async function ethereumBalances(account, rpc, now, chainId = 1, assets = [ethereumSwapRoute.input, ethereumSwapRoute.output]) {
  const [chain, block] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest("finalized")]);
  if (chain !== "0x" + chainId.toString(16)) throw new Error("unexpected_ethereum_chain");
  const anchor = parseBlock(block);
  if (anchor.at > now() + 60_000) throw new Error("invalid_ethereum_time");
  const pinned = { blockHash: anchor.hash, requireCanonical: true };
  return Promise.allSettled(assets.map(async ({ address }) => {
    const request = address ? { method: "eth_call", params: [{ to: address,
      data: "0x70a08231" + account.slice(2).padStart(64, "0") }, pinned] } :
      { method: "eth_getBalance", params: [account, pinned] };
    const [result] = await rpc([request]);
    const format = address ? /^0x[0-9a-f]{64}$/i : /^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/i;
    if (typeof result !== "string" || !format.test(result)) throw new Error("invalid_ethereum_balance");
    return finalizedBalance(BigInt(result), anchor.number, anchor.at);
  }));
}

function usdcSum(accounts, account, mint) {
  if (!Array.isArray(accounts) || accounts.length > 1000) throw new Error("incomplete_token_accounts");
  const seen = new Set();
  let total = 0n;
  for (const item of accounts) {
    const info = item?.account?.data?.parsed?.info;
    const units = info?.tokenAmount;
    if (!solanaAddress.test(item?.pubkey ?? "") || seen.has(item.pubkey) || item.account?.owner !== tokenProgram ||
        item.account.data?.parsed?.type !== "account" || info?.mint !== mint || info.owner !== account ||
        units?.decimals !== solanaSwapRoute.output.decimals || typeof units.amount !== "string" || !/^\d{1,20}$/.test(units.amount)) {
      throw new Error("invalid_usdc_account");
    }
    const amount = BigInt(units.amount);
    if (amount >= (1n << 64n)) throw new Error("invalid_usdc_amount");
    total += amount;
    seen.add(item.pubkey);
  }
  return total;
}

async function solanaBalances(account, rpc, now) {
  if (await rpc("getGenesisHash", []) !== solanaMainnetGenesis) throw new Error("unexpected_solana_chain");
  const finalized = { commitment: "finalized" };
  const mint = solanaSwapRoute.output.address;
  const slots = new Map();
  const readTime = (slot) => {
    if (!slots.has(slot)) {
      slots.set(slot, rpc("getBlockTime", [slot]).then(seconds => {
        const epoch = seconds * 1000;
        return Number.isSafeInteger(seconds) && seconds > 0 && epoch <= now() + 60_000 ? epoch : null;
      }).catch(() => null));
    }
    return slots.get(slot);
  };
  const read = async (request, amountOf) => {
    const result = await request;
    const slot = result?.context?.slot;
    if (!Number.isSafeInteger(slot) || slot <= 0) throw new Error("invalid_solana_slot");
    const amount = amountOf(result.value);
    return finalizedBalance(amount, slot, await readTime(slot));
  };
  return Promise.allSettled([
    read(rpc("getBalance", [account, finalized]), lamports => {
      if (!Number.isSafeInteger(lamports) || lamports < 0) throw new Error("invalid_solana_balance");
      return lamports;
    }),
    read(rpc("getTokenAccountsByOwner", [account, { mint }, { ...finalized, encoding: "jsonParsed" }]), value => usdcSum(value, account, mint)),
  ]);
}

async function readBalances(network, account, { evmRpc, solanaRpc, now }) {
  try {
    return network === "ethereum" ? await ethereumBalances(account, evmRpc, now) : await solanaBalances(account, solanaRpc, now);
  } catch {
    return [];
  }
}

export async function queryPortfolio(network, address, { evmRpc = defaultEvmRpc, solanaRpc = defaultSolanaRpc, now = Date.now } = {}) {
  const account = normalizedAccount(network, address);
  if (!account) return null;
  const { route, source, explorer, staleAfterMs } = networks[network];
  const readings = await readBalances(network, account, { evmRpc, solanaRpc, now });
  const retrievedAt = now();
  const kind = network === "ethereum" ? "block" : "slot";
  const balances = balanceRows([route.input, route.output], readings, { source, explorer, staleAfterMs },
    kind, retrievedAt);
  const available = balances.filter(balance => balance.observation !== null).length;
  return { account, network, chain: route.chain, retrievedAt, accountUrl: `${explorer}/address/${account}`,
    status: available === 0 ? "unavailable" : available === balances.length ? "observed" : "partial", balances };
}

function balanceRows(assets, readings, { source, explorer, staleAfterMs }, kind, retrievedAt) {
  return assets.map((asset, index) => {
    const reading = readings[index];
    if (reading?.status !== "fulfilled") return { ...asset, ...unavailableBalance };
    const { amountRaw, position, observedAt } = reading.value;
    return { ...asset, amountRaw, observation: { source, kind, position, observedAt,
      isStale: observedAt === null ? null : retrievedAt - observedAt > staleAfterMs,
      sourceUrl: `${explorer}/block/${position}` } };
  });
}

export async function queryHoldings(network, address, defaults = {}) {
  const account = normalizedAccount(network, address);
  if (!account) return null;
  const primary = queryPortfolio(network, account, defaults);
  const now = defaults.now ?? Date.now;
  const rows = network === "ethereum" ? await Promise.all(Object.entries(additionalAssets).map(async ([chain, tokens]) => {
    const config = accountNetworks[chain];
    const rpc = defaults.rpcForChain?.(chain) ?? (requests => alphaRpc(requests, fetch, config.rpc));
    const assets = [ethereumSwapRoute.input, ...tokens];
    const readings = await ethereumBalances(account, rpc, now, config.chainId, assets).catch(() => []);
    return balanceRows(assets, readings, { ...config, staleAfterMs: 30 * 60_000 }, "block", now())
      .map(balance => ({ name: "name" in balance ? balance.name : null, ...balance, chain, chainName: config.name }));
  })) : [];
  const snapshot = await primary;
  const balances = [
    ...snapshot.balances.map(balance => ({ ...balance, name: null, chain: snapshot.chain, chainName: network === "ethereum" ? "Ethereum" : "Solana" })),
    ...rows.flat(),
  ];
  const available = balances.filter(balance => balance.observation !== null).length;
  return { ...snapshot, balances, retrievedAt: now(),
    status: available === 0 ? "unavailable" : available === balances.length ? "observed" : "partial" };
}

export async function handlePortfolio(request, defaults) {
  const headers = { "Cache-Control": "private, no-store" };
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...headers, Allow: "GET" } });
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return Response.json({ error: "forbidden_origin" }, { status: 403, headers });
  const params = url.searchParams;
  if (params.get("scope") === "nfts") {
    const network = params.get("network");
    const account = normalizedAccount(network, params.get("account"));
    const page = nftPageParams(params);
    if (!account || !page) return Response.json({ error: "invalid_portfolio_query" }, { status: 400, headers });
    return Response.json(await queryNftHoldings(account, network, page, defaults), { headers });
  }
  const holdings = params.size === 3 && params.get("scope") === "holdings";
  const read = holdings ? queryHoldings : queryPortfolio;
  const snapshot = params.size === 2 || holdings ? await read(params.get("network"), params.get("account"), defaults) : null;
  return snapshot ? Response.json(snapshot, { headers }) : Response.json({ error: "invalid_portfolio_query" }, { status: 400, headers });
}
