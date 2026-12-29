import { PublicKey } from "@solana/web3.js";
import { accountNetworks } from "./account-networks.js";
import { readMetaplexIdentity, solanaMarketRpc } from "./curated-solana-market.js";
import { inkMainnetId, solanaMainnetGenesis, solanaMainnetId } from "./network-ids.js";
import { alphaRpc } from "./robinhood-launches.js";
import { decodeErc20Identity, erc20IdentitySelectors } from "./robinhood-research.js";

const evmPattern = /^0x[0-9a-f]{40}$/i;
const solanaPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const metadataProgram = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const tokenPrograms = new Set(["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]);
const solanaRpc = "https://solana.api.pocket.network";

async function evmToken(chain, config, address, fetcher) {
  const [chainId, ...values] = await alphaRpc([
    { method: "eth_chainId", params: [] },
    ...erc20IdentitySelectors.map(data => ({
      method: "eth_call", params: [{ to: address, data }, "latest"], allowFailure: true,
    })),
  ], fetcher, config.rpc);
  if (chainId !== "0x" + config.chainId.toString(16)) throw new Error("unexpected_chain");
  const { name, symbol, decimals, totalSupplyRaw } = decodeErc20Identity(values);
  if (decimals === null || totalSupplyRaw === null) return null;
  return { chain, address, name, symbol, decimals, network: config.name, source: config.source,
    sourceUrl: config.explorer + "/token/" + address };
}

async function solanaToken(mint, fetcher) {
  const address = mint.toBase58();
  const [metadata] = PublicKey.findProgramAddressSync([new TextEncoder().encode("metadata"),
    metadataProgram.toBytes(), mint.toBytes()], metadataProgram);
  const rpc = (method, params) => solanaMarketRpc(solanaRpc, method, params, fetcher);
  const [genesis, result] = await Promise.all([rpc("getGenesisHash", []),
    rpc("getAccountInfo", [address, { encoding: "jsonParsed", commitment: "finalized" }])]);
  if (genesis !== solanaMainnetGenesis) throw new Error("unexpected_chain");
  const account = result?.value;
  const { type, info } = account?.data?.parsed ?? {};
  if (!tokenPrograms.has(account?.owner) || type !== "mint" || info?.isInitialized !== true ||
      !Number.isInteger(info.decimals) || info.decimals < 0 || info.decimals > 36) return null;
  let identity = { name: null, symbol: null };
  try {
    const result = await rpc("getAccountInfo", [metadata.toBase58(), { encoding: "base64", commitment: "finalized" }]);
    const { name, symbol } = readMetaplexIdentity(result.value, address);
    identity = { name, symbol };
  } catch { /* The mint remains a usable identity when its metadata is absent. */ }
  return { chain: solanaMainnetId, address, ...identity, decimals: info.decimals, network: "Solana", source: "Pocket Network Solana RPC",
    sourceUrl: "https://explorer.solana.com/address/" + address };
}

export async function handleTokenLookup(request, fetcher = fetch) {
  const headers = { "Cache-Control": "no-store" };
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...headers, Allow: "GET" } });
  const { searchParams } = new URL(request.url);
  const address = searchParams.get("address");
  const chain = searchParams.get("chain");
  const evm = evmPattern.test(address ?? "");
  let mint;
  if (!evm && solanaPattern.test(address ?? "")) {
    try { mint = new PublicKey(address); } catch { /* Invalid public key. */ }
  }
  const chains = Object.entries(accountNetworks).filter(([id]) => chain ? chain === id : id !== inkMainnetId);
  if (!(evm && chains.length) && !(mint && (!chain || chain === solanaMainnetId))) {
    return Response.json({ error: "invalid_token_lookup" }, { status: 400, headers });
  }
  const jobs = evm ? chains.map(([id, config]) => evmToken(id, config, address.toLowerCase(), fetcher)) : [solanaToken(mint, fetcher)];
  const results = await Promise.allSettled(jobs);
  const tokens = results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : []);
  const incomplete = results.some(result => result.status === "rejected");
  return Response.json({ tokens, incomplete, retrievedAt: Date.now() }, {
    headers: incomplete ? headers : { "Cache-Control": "public, max-age=60" },
  });
}
