import { tendies } from "../market/instruments.js";
import { solanaMainnetId } from "../onchain/network-ids.js";

export const solanaAddressPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const evmAddressPattern = /^0x[\da-f]{40}$/i;
const nativePattern = /^(BTC|ETH|SOL|HYPE)$/;

export function assetIdForAddress(chain, address) {
  if (typeof address !== "string") return null;
  if (chain === solanaMainnetId && solanaAddressPattern.test(address)) return chain + ":" + address;
  if (chain === "eip155:4663" && evmAddressPattern.test(address)) return "4663:" + address.toLowerCase();
  if (chain === "eip155:1" && evmAddressPattern.test(address)) return chain + ":" + address.toLowerCase();
  return null;
}

export function normalizeAssetId(value) {
  if (typeof value !== "string" || value.length > 100) return null;
  if (nativePattern.test(value.toUpperCase())) return value.toUpperCase();
  const separator = value.lastIndexOf(":");
  if (separator < 0) return null;
  const chain = value.slice(0, separator);
  return assetIdForAddress(chain === "4663" ? "eip155:4663" : chain, value.slice(separator + 1));
}

export function assetProfilePath(id, path = "/alpha") {
  return path + (path.includes("?") ? "&" : "?") + new URLSearchParams({ asset: id });
}

export function instrumentProfileId(id) {
  return nativePattern.test(id) ? id : id === tendies.id ? assetIdForAddress("eip155:4663", tendies.contract) : null;
}
