import { tendiesFallbackRpcUrl } from "../market/tendies.js";
import { nativeEth } from "./robinhood-activity.js";
import { alphaRpc, blockRequest, explorer, parseBlock, ponsV3, quantity, robinhoodChain, robinhoodChainId } from "./robinhood-launches.js";

export const erc20IdentitySelectors = ["0x06fdde03", "0x95d89b41", "0x313ce567", "0x18160ddd"];
const rpcSource = "Robinhood Chain RPC";
const fallbackSource = "Pinax Robinhood Chain RPC";
const poolInitialize = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438";
export const metadataMaxAge = 6 * 60 * 60_000;
export const marketMaxAge = 30 * 60_000;

function unsignedWord(value) {
  return typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value) ? BigInt(value) : null;
}

function tokenText(value, limit) {
  if (typeof value !== "string" || !/^0x(?:[0-9a-f]{64}){1,10}$/i.test(value)) return null;
  let bytes;
  if (value.length === 66) {
    bytes = value.slice(2).replace(/(?:00)+$/, "");
  } else {
    const offset = unsignedWord(value.slice(0, 66));
    const length = unsignedWord("0x" + value.slice(66, 130));
    if (offset !== 32n || length == null || length > 256n || value.length < 130 + Number(length) * 2) return null;
    bytes = value.slice(130, 130 + Number(length) * 2);
  }
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes.match(/../g) ?? [], part => Number.parseInt(part, 16)));
    const cleaned = decoded.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, "").trim();
    return Array.from(cleaned).slice(0, limit).join("") || null;
  } catch {
    return null;
  }
}

export function decodeErc20Identity([nameRaw, symbolRaw, decimalsRaw, supplyRaw]) {
  const precision = unsignedWord(decimalsRaw);
  return {
    name: tokenText(nameRaw, 96), symbol: tokenText(symbolRaw, 32),
    decimals: precision != null && precision <= 36n ? Number(precision) : null,
    totalSupplyRaw: unsignedWord(supplyRaw)?.toString() ?? null,
  };
}

export async function readTokenMetadata(launches, observedAt, rpc = alphaRpc, source = rpcSource) {
  // Some public nodes serve the safe tag but prune numeric-block state queries.
  // Read the tag on both sides of the calls so changed anchors never acquire a citation.
  const [chain, rawHead] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest("safe")]);
  if (quantity(chain) !== robinhoodChainId) throw new Error("wrong_chain");
  const head = parseBlock(rawHead);
  const eligible = launches.filter(launch => launch.block <= head.number);
  if (head.at > observedAt + 30_000 || !eligible.length) return [];
  const reads = eligible.flatMap(launch => erc20IdentitySelectors.map(data => ({
    method: "eth_call", params: [{ to: launch.contract, data }, "safe"], allowFailure: true,
  })));
  const results = await rpc(reads);
  if (!results.some(Boolean)) throw new Error("metadata_state_unavailable");
  const confirmation = parseBlock((await rpc([blockRequest("safe")]))[0]);
  if (confirmation.hash !== head.hash || confirmation.number !== head.number) throw new Error("metadata_block_changed");
  return eligible.flatMap((launch, index) => {
    const size = erc20IdentitySelectors.length;
    const { name, symbol, decimals, totalSupplyRaw } = decodeErc20Identity(results.slice(index * size, (index + 1) * size));
    if (name == null && symbol == null && decimals == null && totalSupplyRaw == null) return [];
    return [{ tokenId: launch.id, launchEvidenceId: launch.evidenceId, name, symbol, decimals, totalSupplyRaw, source,
      sourceUrl: explorer + "/address/" + launch.contract, block: head.number, blockHash: head.hash, blockAt: head.at,
      observedAt, finality: "safe" }];
  });
}

export async function collectTokenMetadata(launches, now) {
  try {
    return await readTokenMetadata(launches, now);
  } catch (error) {
    if (!["rpc_rate_limited", "rpc_unavailable", "rpc_incomplete", "metadata_state_unavailable"].includes(error.message) &&
        error.name !== "TimeoutError" && !(error instanceof TypeError)) throw error;
    return readTokenMetadata(launches, now, requests => alphaRpc(requests, fetch, tendiesFallbackRpcUrl), fallbackSource);
  }
}

function openingPrice(launch, raw, decimals) {
  const log = raw.relatedLogs.find(item => item.address.toLowerCase() === launch.pool.manager &&
    item.topics?.[0] === poolInitialize && item.topics?.[1]?.toLowerCase() === launch.pool.id);
  const sqrt = unsignedWord(log ? "0x" + log.data.slice(194, 258) : null);
  if (sqrt == null || sqrt <= 0n || sqrt >= 1n << 160n) return null;
  const value = 10 ** (decimals - 18) / (Number(sqrt) / 2 ** 96) ** 2;
  if (!Number.isFinite(value) || value <= 0) return null;
  return { kind: "opening_reference", value, at: launch.launchedAt, block: launch.block,
    evidenceId: launch.evidenceId, sourceUrl: launch.sourceUrl };
}

export function launchContext(launch) {
  if (launch.protocol !== ponsV3.version) return null;
  return { kind: "protocol", description: launch.pool
    ? "Pons v3 instant launch. A Uniswap v4 pool was initialized in the launch transaction."
    : "Pons v3 instant launch. Pool initialization could not be verified from the retained receipt.",
  source: "Pons v3 events", sourceUrl: ponsV3.sourceUrl, projectUrl: "https://ponsfamily.com/launchpad/" + launch.contract,
  evidenceId: launch.evidenceId };
}

export function tokenMarket(launch, raw, metadata, swaps, now) {
  const empty = { unit: launch.quoteAddress === nativeEth ? "ETH" : null, series: [], latest: null, opening: null,
    estimatedFdv: null, marketCap: null, marketCapReason: "circulating_supply_unverified", depth: null,
    depthReason: "execution_depth_not_measured", priceState: "unavailable", reason: "token_decimals_unavailable" };
  if (!launch.pool || launch.quoteAddress !== nativeEth) return { ...empty, reason: "pool_price_not_covered" };
  if (metadata?.decimals == null) return empty;
  const { decimals } = metadata;
  const opening = openingPrice(launch, raw, decimals);
  const points = swaps.flatMap(swap => {
    const tokenAmount = Math.abs(Number(swap.tokenDeltaRaw));
    const value = Number(swap.quoteWei) / tokenAmount * 10 ** (decimals - 18);
    if (!Number.isFinite(value) || value <= 0) return [];
    return [{ kind: "swap_mark", value, at: swap.at, block: swap.block, evidenceId: swap.evidenceId, sourceUrl: swap.sourceUrl }];
  });
  const latest = points.at(-1) ?? null;
  const stale = latest != null && now - latest.at > marketMaxAge;
  const estimated = latest != null && !stale && metadata.totalSupplyRaw != null && now - metadata.blockAt <= metadataMaxAge
    ? latest.value * Number(metadata.totalSupplyRaw) / 10 ** decimals : null;
  const estimatedFdv = Number.isFinite(estimated) && estimated > 0 ? {
    value: estimated, unit: "ETH", basis: "reported_total_supply_times_pool_mark", priceAt: latest.at,
    supplyAt: metadata.blockAt, supplySourceUrl: metadata.sourceUrl, priceEvidenceId: latest.evidenceId,
  } : null;
  return { ...empty, series: opening ? [opening, ...points] : points, latest, opening, estimatedFdv,
    priceState: stale ? "stale" : latest ? "observed" : "unavailable", reason: stale ? "last_swap_delayed" : latest ? null : "no_retained_swap" };
}

export function emptyAlphaToken(id, reason = "pending_collection") {
  return { schemaVersion: 1, chain: robinhoodChain, chainId: robinhoodChainId, id, state: "unavailable", reason,
    revision: "unavailable:" + reason, evidenceCursor: null, launch: null, metadata: null, market: null, flow: null,
    coverage: null, context: null, profileReason: "project_description_unavailable", swaps: [] };
}
