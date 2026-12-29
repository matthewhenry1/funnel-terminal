import { PublicKey } from "@solana/web3.js";
import { ethereumSwapRoute } from "../trade/onchain-ethereum.js";
import { solanaSwapRoute } from "../trade/onchain-solana.js";
import { solanaMarketRpc } from "./curated-solana-market.js";
import { solanaMainnetGenesis } from "./network-ids.js";
import { alphaRpc, blockRequest, parseBlock } from "./robinhood-launches.js";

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

async function ethereumBalances(account, rpc, now) {
  const [chain, block] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest("finalized")]);
  if (chain !== "0x1") throw new Error("unexpected_ethereum_chain");
  const anchor = parseBlock(block);
  if (anchor.at > now() + 60_000) throw new Error("invalid_ethereum_time");
  const pinned = { blockHash: anchor.hash, requireCanonical: true };
  const requests = [
    { method: "eth_getBalance", params: [account, pinned] },
    { method: "eth_call", params: [{ to: ethereumSwapRoute.output.address,
      data: "0x70a08231" + account.slice(2).padStart(64, "0") }, pinned] },
  ];
  return Promise.allSettled(requests.map(async (request, index) => {
    const [result] = await rpc([request]);
    const format = index === 0 ? /^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/i : /^0x[0-9a-f]{64}$/i;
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
  const balances = [route.input, route.output].map((asset, index) => {
    const reading = readings[index];
    if (reading?.status !== "fulfilled") return { ...asset, ...unavailableBalance };
    const { amountRaw, position, observedAt } = reading.value;
    return { ...asset, amountRaw, observation: { source, kind, position, observedAt,
      isStale: observedAt === null ? null : retrievedAt - observedAt > staleAfterMs,
      sourceUrl: `${explorer}/block/${position}` } };
  });
  const available = balances.filter(balance => balance.observation !== null).length;
  return { account, network, chain: route.chain, retrievedAt, accountUrl: `${explorer}/address/${account}`,
    status: available === 0 ? "unavailable" : available === balances.length ? "observed" : "partial", balances };
}

export async function handlePortfolio(request, defaults) {
  const headers = { "Cache-Control": "private, no-store" };
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...headers, Allow: "GET" } });
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return Response.json({ error: "forbidden_origin" }, { status: 403, headers });
  const params = url.searchParams;
  const snapshot = params.size === 2 ? await queryPortfolio(params.get("network"), params.get("account"), defaults) : null;
  return snapshot ? Response.json(snapshot, { headers }) : Response.json({ error: "invalid_portfolio_query" }, { status: 400, headers });
}
