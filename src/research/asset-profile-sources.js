import { PublicKey } from "@solana/web3.js";
import { z } from "zod";
import { solanaMainnetGenesis, solanaMainnetId } from "../onchain/network-ids.js";
import { solanaMarketRpc } from "../onchain/curated-solana-market.js";
import { assetIdForAddress, solanaAddressPattern } from "./asset-identity.js";
import { largestAccounts, rawAmount } from "./asset-profile-contract.js";
import { day, fact, gap, source } from "./asset-profile-seeds.js";

const tokenPrograms = new Set(["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]);
const pumpProgram = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
const curveDiscriminator = [23, 183, 248, 55, 96, 216, 172, 96];
const rpcUrl = "https://solana.api.pocket.network";
const stamp = value => Number.isSafeInteger(value) && value >= 0;
const single = (id, ...claims) => ({ id, claims });

export async function readBoundedBody(response, maximum) {
  if (!response.body || Number(response.headers.get("Content-Length")) > maximum) throw new Error("invalid_response");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let output = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return output + decoder.decode();
      size += value.byteLength;
      if (size > maximum) throw new Error("invalid_response");
      output += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function curatedAssetUpdate(id, config, record) {
  const { identity, anchor, pool, token, chain, state, reason, receivedAt } = record ?? {};
  if (state !== "observed") throw new Error(reason ?? "pending_collection");
  if (pool !== config.pool || token !== config.token || assetIdForAddress(chain, token) !== id ||
      identity?.account !== token || anchor?.finality !== "finalized" || !stamp(anchor.at) ||
      !stamp(anchor.position) || !stamp(receivedAt) || anchor.at > receivedAt ||
      (config.kind === "evm" && !/^0x[\da-f]{64}$/i.test(anchor.hash ?? ""))) throw new Error("market_identity_mismatch");
  const supply = rawAmount.parse({ raw: identity.totalSupplyRaw, decimals: identity.decimals });
  const evidence = source("curated-chain:" + anchor.position, record.source, config.explorer + "/address/" + token,
    "Finalized curated market and token account", { sourceId: "curated-chain", sourceKind: "chain",
      observedAt: anchor.at, retrievedAt: receivedAt, blockOrSlot: String(anchor.position), blockHash: anchor.hash,
      finality: "finalized", extractionPolicy: "curated_market_v1" });
  return { evidence: [evidence], sections: [
    single("tokenomics", fact("total_supply", "Total supply", supply, [evidence.id], {
      status: "observed", unit: config.symbol, scope: "Contract or mint total supply",
    })),
    single("markets", fact("verified_pool", "Verified pool", pool, [evidence.id], { status: "observed",
      scope: config.venue, qualifiers: [config.symbol + " / " + config.quoteUnit] })),
  ] };
}

function explorerSource(mint, slot, locator, now, hash, observedAt) {
  const key = "solana-" + locator;
  return source(key + ":" + slot, "Pocket Network Solana RPC", "https://explorer.solana.com/address/" + mint,
    locator, { sourceId: key, sourceKind: "chain", observedAt, retrievedAt: now, blockOrSlot: String(slot),
      blockHash: hash, finality: "finalized", extractionPolicy: "solana_mint_v1" });
}

export async function collectEmergingAsset(mint, now, fetcher = fetch) {
  const key = new PublicKey(mint);
  if (key.toBase58() !== mint) throw new Error("invalid_mint");
  const boundedFetch = async (...args) => {
    const response = await fetcher(...args);
    if (!response.ok) return response;
    return new Response(await readBoundedBody(response, 256_000), { status: 200 });
  };
  const rpc = (method, params) => solanaMarketRpc(rpcUrl, method, params, boundedFetch);
  const finalized = { commitment: "finalized" };
  const [curve] = PublicKey.findProgramAddressSync([new TextEncoder().encode("bonding-curve"), key.toBytes()], pumpProgram);
  const [genesis, accounts] = await Promise.all([
    rpc("getGenesisHash", []),
    rpc("getMultipleAccounts", [[mint, curve.toBase58()], { ...finalized, encoding: "jsonParsed" }]),
  ]);
  const { slot } = accounts?.context ?? {};
  const { owner, data } = accounts?.value?.[0] ?? {};
  const { info, type } = data?.parsed ?? {};
  if (genesis !== solanaMainnetGenesis || !stamp(slot) || !tokenPrograms.has(owner) || type !== "mint" ||
      info?.isInitialized !== true || !["mintAuthority", "freezeAuthority"].every(field =>
        info[field] === null || solanaAddressPattern.test(info[field] ?? ""))) throw new Error("unverified_mint");
  const supply = rawAmount.parse({ raw: info.supply, decimals: info.decimals });
  const [largest, block] = await Promise.allSettled([
    rpc("getTokenLargestAccounts", [mint, finalized]),
    rpc("getBlock", [slot, { ...finalized, transactionDetails: "none", rewards: false }]),
  ]);
  const anchored = block.status === "fulfilled" && typeof block.value?.blockhash === "string" &&
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(block.value.blockhash) && stamp(block.value.blockTime) && block.value.blockTime * 1000 <= now;
  const mintEvidence = explorerSource(mint, slot, "getMultipleAccounts:mint", now,
    anchored ? block.value.blockhash : null, anchored ? block.value.blockTime * 1000 : null);
  const observed = (field, label, value, options) => fact(field, label, value, [mintEvidence.id], {
    status: "observed", scope: "Solana mint", ...options,
  });
  const evidence = [mintEvidence];
  const sections = [
    single("overview", observed("mint", "Finalized token mint", mint)),
    single("control", observed("token_program", "Token program", owner),
      observed("mint_authority", "Mint authority", info.mintAuthority ?? false, { qualifiers: ["False means the mint authority is unset."] }),
      observed("freeze_authority", "Freeze authority", info.freezeAuthority ?? false, { qualifiers: ["False means the freeze authority is unset."] }),
      gap("token_extensions", "Transfer and extension controls", "Transfer hooks, fees and other token extensions have not been classified.")),
    single("tokenomics", observed("total_supply", "Total supply", supply, { unit: "tokens" }),
      gap("circulating_supply", "Circulating supply", "No independent supply classification is available.")),
    single("markets", gap("verified_pool", "Verified pools", "A pool account with independently verified mint and quote has not been retained.")),
  ];
  const curveAccount = accounts?.value?.[1];
  if (curveAccount?.owner === pumpProgram.toBase58() && curveAccount.data?.[1] === "base64" &&
      typeof curveAccount.data[0] === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(curveAccount.data[0]) &&
      curveAccount.data[0].length % 4 === 0) {
    const bytes = atob(curveAccount.data[0]);
    if (bytes.length > 48 && curveDiscriminator.every((byte, index) => bytes.charCodeAt(index) === byte) &&
        [0, 1].includes(bytes.charCodeAt(48))) {
      const complete = bytes.charCodeAt(48) === 1;
      const item = explorerSource(curve.toBase58(), slot, "getMultipleAccounts:Pump bonding curve", now,
        mintEvidence.blockHash, mintEvidence.observedAt);
      evidence.push(item);
      sections.find(section => section.id === "markets").claims.unshift(
        fact("pump_curve", "Pump bonding curve", curve.toBase58(), [item.id], {
          status: "observed", scope: "Pump program", qualifiers: ["Exact mint-derived launch market. Pool quote coverage is separate."],
        }));
      sections.push(single("developments", fact("bonding_completed", "Bonding curve completed", complete, [item.id], {
        status: "observed", scope: curve.toBase58(),
      })));
    }
  }
  const rows = largest.status === "fulfilled" && Array.isArray(largest.value?.value) ?
    largestAccounts.safeParse(largest.value.value.map(row => ({ address: row?.address, raw: row?.amount, decimals: row?.decimals }))) : null;
  if (rows?.success && stamp(largest.value.context?.slot) && rows.data.every(row => row.decimals === supply.decimals) &&
      new Set(rows.data.map(row => row.address)).size === rows.data.length) {
    const holderSlot = largest.value.context.slot;
    const sameAnchor = holderSlot === slot;
    const item = explorerSource(mint, holderSlot, "getTokenLargestAccounts", now,
      sameAnchor ? mintEvidence.blockHash : null, sameAnchor ? mintEvidence.observedAt : null);
    evidence.push(item);
    sections.push(single("ownership", fact("largest_accounts", "Largest token accounts", rows.data, [item.id],
      { status: "observed", unit: "tokens", scope: "Up to 20 raw token accounts", qualifiers: [
        "One owner may control multiple accounts. Pools and custodians are included.",
        "Supply and balances are read separately. A concentration percentage is withheld.",
      ] })));
  } else {
    sections.push(single("ownership", gap("largest_accounts", "Largest token accounts", "Finalized account coverage is unavailable.")));
  }
  const metadata = Array.isArray(info.extensions) ? info.extensions.find(item => item?.extension === "tokenMetadata" &&
    item.state?.mint === mint)?.state : null;
  function displayText(value, limit) {
    return typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, limit) : "";
  }
  const name = displayText(metadata?.name, 120);
  const symbol = displayText(metadata?.symbol, 40);
  if (name || symbol) sections[0].claims.push(observed("mint_metadata", "Name in mint metadata", name || symbol,
    { qualifiers: ["Token-supplied identity text."] }));
  return {
    assetId: assetIdForAddress(solanaMainnetId, mint), classification: "unknown",
    identity: { chain: solanaMainnetId, address: mint, name: name || "Solana mint " + mint.slice(0, 8), symbol: symbol || "SPL",
      native: false, instrumentId: null, launchAt: null, marketIds: [], officialLinks: [] },
    sections, evidence,
  };
}

export const hypeMetrics = {
  dailyFees: ["perp_fees", "Perpetuals fees"],
  dailyRevenue: ["perp_revenue", "Perpetuals retained revenue"],
  dailyHoldersRevenue: ["perp_holder_revenue", "Perpetuals holder-directed revenue"],
};

export async function collectHypeMetric(dataType, now, fetcher = fetch) {
  if (!Object.hasOwn(hypeMetrics, dataType)) throw new Error("unsupported_source");
  const [field, label] = hypeMetrics[dataType];
  const url = "https://api.llama.fi/summary/fees/hyperliquid-perps?" + new URLSearchParams({
    dataType, excludeTotalDataChartBreakdown: "true",
  });
  const response = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(6500) });
  if (!response.ok) {
    await response.body?.cancel();
    const retry = response.headers.get("Retry-After");
    const retryAt = retry && /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry ?? "");
    const code = response.status === 429 ? "rate_limited" : response.status === 403 ? "source_denied" : "source_unavailable";
    throw Object.assign(new Error(code), { retryAt: Number.isSafeInteger(retryAt) ? retryAt : 0 });
  }
  const parsed = z.object({ slug: z.literal("hyperliquid-perps"), totalDataChart: z.array(z.tuple([
    z.number().int().nonnegative(), z.number(),
  ])).max(10_000) }).parse(JSON.parse(await readBoundedBody(response, 512_000)));
  const complete = parsed.totalDataChart.filter(([seconds]) => seconds % 86_400 === 0 && seconds * 1000 + day <= now)
    .sort((left, right) => right[0] - left[0]);
  const [seconds, amount] = complete[0] ?? [];
  if (seconds === undefined || now - seconds * 1000 > 4 * day ||
      complete.some(([time, value]) => time === seconds && value !== amount)) throw new Error("missing_or_conflicting_period");
  const from = seconds * 1000;
  const item = source(field + ":" + seconds, "DefiLlama", url, "totalDataChart UTC daily bucket", {
    sourceId: "defillama:" + dataType, sourceKind: "provider_metric", observedAt: from + day, retrievedAt: now,
    extractionPolicy: "defillama_daily_v1",
  });
  return { evidence: [item], sections: [single("fundamentals", fact(field, label, amount, [item.id], {
    status: "reported", unit: "USD", scope: "Hyperliquid Perps", periodStartAt: from, periodEndAt: from + day,
    qualifiers: ["DefiLlama definition. USD per completed UTC day."],
  }))] };
}
