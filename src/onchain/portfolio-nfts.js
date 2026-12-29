import { decodeAbiParameters } from "viem";
import { accountNetworks } from "./account-networks.js";
import { alphaRpc, blockRequest, parseBlock } from "./robinhood-launches.js";

const ethereum = accountNetworks["eip155:1"];
const explorer = ethereum.explorer;
const ethereumProviders = [
  { endpoint: "https://ethereum-rpc.publicnode.com", source: "PublicNode Ethereum RPC", batchSize: 10 },
  { endpoint: "https://eth.drpc.org/", source: "dRPC Ethereum RPC", batchSize: 3 },
];
const indexSource = "https://routescan.io/";
const indexOrigin = "https://api.routescan.io";
const pageSize = 30;
const maxPreviews = 18;
const uint256 = (1n << 256n) - 1n;
const standards = ["erc721", "erc1155"];
const ethereumAddress = /^0x[0-9a-f]{40}$/i;
const cursorFormat = /^[A-Za-z0-9._~+/=-]{1,1024}$/;
const cidFormat = /^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{20,100})$/;

const word = value => BigInt(value).toString(16).padStart(64, "0");

function cleanName(value) {
  return typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 100) || null : null;
}

function ipfsPath(value) {
  if (typeof value !== "string" || value.length > 512) return null;
  const path = value.startsWith("ipfs://") ? value.slice(7).replace(/^ipfs\//, "") :
    /^https:\/\/(?:ipfs\.io|gateway\.pinata\.cloud|cloudflare-ipfs\.com)\/ipfs\/([^?#]+)$/.exec(value)?.[1];
  if (!path) return null;
  const [cid, ...segments] = path.split("/");
  return cidFormat.test(cid) && segments.every(segment => /^[\w.~-]{1,100}$/.test(segment) && segment !== "." && segment !== "..") ? path : null;
}

function tokenPointer(raw) {
  if (typeof raw !== "string" || raw.length > 64_000) return null;
  try {
    return decodeAbiParameters([{ type: "string" }], raw)[0];
  } catch {
    return null;
  }
}

function publicContent(value) {
  if (typeof value !== "string" || value.length > 600) return null;
  const ipfs = ipfsPath(value);
  if (ipfs) return "https://ipfs.filebase.io/ipfs/" + ipfs;
  const arweave = /^(?:ar:\/\/|https:\/\/arweave\.net\/)([A-Za-z0-9_-]{43})$/.exec(value);
  return arweave ? "https://arweave.net/" + arweave[1] : null;
}

function imageSource(value) {
  if (typeof value !== "string" || value.length > 36_000) return null;
  const content = publicContent(value);
  if (content) return content;
  if (/^https:\/\/assets\.bueno\.art\/images\/[a-f0-9-]{36}\/default\/\d{1,78}$/.test(value)) return value;
  if (/^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(value)) return value;
  const svg = /^data:image\/svg\+xml(?:;utf8)?,([\s\S]+)$/.exec(value);
  if (!svg) return null;
  const xml = svg[1].trimStart().startsWith("<") ? svg[1] : decodeURIComponent(svg[1]);
  return /^\s*<svg(?:\s|>)/.test(xml) ? "data:image/svg+xml," + encodeURIComponent(xml) : null;
}

async function readMetadata(fetcher, uri) {
  const inline = /^data:application\/json(;base64)?,([\s\S]+)$/.exec(uri);
  if (inline && uri.length <= 36_000) {
    const data = inline[1] ? new TextDecoder().decode(Uint8Array.from(atob(inline[2]), char => char.charCodeAt(0))) :
      inline[2].trimStart().startsWith("{") ? inline[2] : decodeURIComponent(inline[2]);
    return JSON.parse(data);
  }
  const url = publicContent(uri) ??
    (/^https:\/\/app\.bueno\.art\/api\/contract\/[A-Za-z0-9_-]{1,64}\/chain\/1\/metadata\/\d{1,78}$/.test(uri) ? uri : null);
  if (!url) return null;
  const options = {
    headers: { Accept: "application/json" }, signal: AbortSignal.timeout(2400), redirect: "manual",
  };
  let response = await fetcher(url, options);
  if (response.status === 302 && url.startsWith("https://arweave.net/")) {
    const target = response.headers.get("Location");
    const redirect = target && /^https:\/\/[a-z2-7]{52}\.arweave\.net\/[A-Za-z0-9_-]{43}$/.test(target) && new URL(target);
    if (!redirect || new URL(url).pathname !== redirect.pathname) return null;
    await response.body?.cancel();
    response = await fetcher(redirect.href, options);
  }
  if (!response.ok || !response.body || Number(response.headers.get("Content-Length")) > 48_000 ||
      !response.headers.get("Content-Type")?.includes("json")) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0, json = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 48_000) {
      await reader.cancel();
      return null;
    }
    json += decoder.decode(value, { stream: true });
  }
  return JSON.parse(json + decoder.decode());
}

async function metadata(fetcher, uri) {
  if (typeof uri !== "string") return null;
  try {
    const item = await readMetadata(fetcher, uri);
    const imageUrl = imageSource(item?.image);
    return imageUrl ? { imageUrl, imageAlt: cleanName(item.name) } : null;
  } catch {
    return null;
  }
}

async function indexedPage(fetcher, account, standard, cursor) {
  const params = new URLSearchParams({ limit: String(pageSize), ...(cursor && { next: cursor }) });
  const url = `${indexOrigin}/v2/network/mainnet/evm/1/address/${account}/${standard}-holdings?${params}`;
  const response = await fetcher(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(5000), redirect: "manual",
  });
  if (!response.ok) throw new Error(response.status === 429 ? "rate_limited" : "index_unavailable");
  const page = await response.json();
  if (!Array.isArray(page?.items) || page.items.length > pageSize) throw new Error("invalid_index_page");
  const next = page.link?.nextToken;
  if ((page.link?.next && !next) || (next != null && (typeof next !== "string" || !cursorFormat.test(next) || next === cursor))) {
    throw new Error("invalid_index_page");
  }
  const candidates = new Map();
  for (const row of page.items) {
    if (row?.chainId !== "1" || !ethereumAddress.test(row?.tokenAddress ?? "") ||
        typeof row.tokenId !== "string" || !/^\d{1,78}$/.test(row.tokenId) || BigInt(row.tokenId) > uint256) {
      throw new Error("invalid_index_item");
    }
    const contract = row.tokenAddress.toLowerCase();
    const tokenId = BigInt(row.tokenId).toString();
    candidates.set(`${standard}:${contract}:${tokenId}`, {
      contract, tokenId, standard, collection: cleanName(row.collectionName),
    });
  }
  return { candidates: [...candidates.values()], cursor: next ?? null };
}

function normalizedQuantity(result, standard, account) {
  if (typeof result !== "string" || !/^0x[0-9a-f]{64}$/i.test(result)) return null;
  if (standard === "erc1155") return BigInt(result).toString();
  if (!/^0x0{24}[0-9a-f]{40}$/i.test(result)) return null;
  return result.slice(-40).toLowerCase() === account.slice(2) ? "1" : "0";
}

async function verifiedPage(rpc, account, candidates, call, standard) {
  if (!candidates.length) return { items: [], incomplete: false };
  const inputs = candidates.map(({ contract, tokenId }) => call(contract,
    standard === "erc721" ? `0x6352211e${word(tokenId)}` : `0x00fdd58e${account.slice(2).padStart(64, "0")}${word(tokenId)}`));
  const results = await rpc(inputs);
  let incomplete = false;
  const items = [];
  for (const [index, item] of candidates.entries()) {
    const quantity = normalizedQuantity(results[index], standard, account);
    if (quantity === null) incomplete = true;
    else if (quantity !== "0") items.push({
      ...item, quantity, sourceUrl: `${explorer}/nft/${item.contract}/${item.tokenId}`,
    });
  }
  return { items, incomplete };
}

async function collectionPreviews(fetcher, rpc, call, items) {
  const collections = new Map();
  for (const item of items) if (!collections.has(item.contract)) collections.set(item.contract, item);
  const featured = [...collections.values()]
    .sort((a, b) => (Number(a.collection === null) - Number(b.collection === null)) || (a.collection ?? "").localeCompare(b.collection ?? ""))
    .slice(0, maxPreviews);
  if (!featured.length) return new Map();
  try {
    const values = await rpc(featured.map(({ contract, standard, tokenId }) => call(contract,
      (standard === "erc721" ? "0xc87b56dd" : "0x0e89341c") + word(tokenId))));
    const images = await Promise.all(featured.map(({ tokenId }, index) =>
      metadata(fetcher, tokenPointer(values[index])?.replace(/\{id\}/g, word(tokenId)))));
    return new Map(featured.map((item, index) => [`${item.standard}:${item.contract}:${item.tokenId}`, images[index]]));
  } catch {
    return new Map();
  }
}

async function readOwnershipAnchor(now, fetcher, injectedRpc) {
  const providers = injectedRpc ? ethereumProviders.slice(0, 1) : ethereumProviders;
  for (const { endpoint, source, batchSize } of providers) {
    const rpc = injectedRpc ?? (async requests => {
      const results = [];
      for (let offset = 0; offset < requests.length; offset += batchSize) {
        results.push(...await alphaRpc(requests.slice(offset, offset + batchSize), fetcher, endpoint));
      }
      return results;
    });
    try {
      const [chain, value] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest("finalized")]);
      const anchor = parseBlock(value);
      if (chain === "0x1" && anchor.at <= now() + 60_000) return { anchor, source, rpc };
    } catch {
      // Retry once with an independent Ethereum provider before publishing a coverage gap.
    }
  }
  return null;
}

export async function queryNftHoldings(account, network, page = {}, {
  now = Date.now, nftFetch = fetch, nftRpcFetch = fetch, nftRpc,
} = {}) {
  const scope = { account, network, chain: "eip155:1", indexSource, retrievedAt: now(), observation: null };
  if (network !== "ethereum") return { ...scope, status: "unsupported", items: [], pages: [] };
  const requestedStandards = page.standard ? [page.standard] : standards;
  const [ownership, indexResults] = await Promise.all([
    readOwnershipAnchor(now, nftRpcFetch, nftRpc),
    Promise.allSettled(requestedStandards.map(standard => indexedPage(nftFetch, account, standard, page.cursor))),
  ]);
  if (!ownership) return { ...scope, status: "unavailable", items: [],
    pages: requestedStandards.map(standard => ({ standard, status: "unavailable", cursor: null, reason: "chain_verification_unavailable" })) };
  const { anchor, source, rpc } = ownership;
  const pinned = { blockHash: anchor.hash, requireCanonical: true };
  const call = (to, data) => ({ method: "eth_call", params: [{ to, data }, pinned], allowFailure: true });
  const results = await Promise.all(requestedStandards.map(async (standard, index) => {
    const indexed = indexResults[index];
    if (indexed.status === "rejected") return { standard, status: "unavailable", cursor: null, items: [],
      reason: indexed.reason?.message === "rate_limited" ? "rate_limited" : "index_unavailable" };
    try {
      const { candidates, cursor } = indexed.value;
      const { items, incomplete } = await verifiedPage(rpc, account, candidates, call, standard);
      return { standard, items, cursor, reason: incomplete ? "chain_verification_partial" : null, status: incomplete ? "partial" : "observed" };
    } catch {
      return { standard, status: "unavailable", reason: "chain_verification_unavailable", cursor: null, items: [] };
    }
  }));
  const owned = results.flatMap(pageResult => pageResult.items);
  const previews = await collectionPreviews(nftFetch, rpc, call, owned);
  const items = owned.map(item => ({ ...item, preview: previews.get(`${item.standard}:${item.contract}:${item.tokenId}`) ?? null }));
  const observed = results.filter(result => result.status === "observed").length;
  const available = results.some(result => result.status !== "unavailable");
  return {
    ...scope, retrievedAt: now(), items,
    status: !available ? "unavailable" : observed === results.length ? "observed" : "partial",
    observation: available ? { position: anchor.number, observedAt: anchor.at, source,
      sourceUrl: `${explorer}/block/${anchor.number}` } : null,
    pages: results.map(({ standard, status, cursor, reason }) => ({ standard, status, cursor, reason })),
  };
}

export function nftPageParams(params) {
  const names = [...params.keys()];
  const allowed = ["network", "account", "scope", "standard", "cursor"];
  if (new Set(names).size !== names.length || !names.every(name => allowed.includes(name))) return null;
  const standard = params.get("standard");
  const cursor = params.get("cursor");
  if (names.length === 3) return {};
  return names.length === 5 && standards.includes(standard) && cursorFormat.test(cursor ?? "") ? { standard, cursor } : null;
}
