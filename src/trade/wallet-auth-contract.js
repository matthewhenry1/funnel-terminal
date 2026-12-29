import { createSignInMessageText } from "@solana/wallet-standard-util";
import bs58 from "bs58";
import { getAddress } from "viem";
import { createSiweMessage } from "viem/siwe";
import { z } from "zod";
import { ethereumMainnetId, ethereumSepoliaId, ethereumSepoliaChainId, solanaMainnetId } from "../onchain/network-ids.js";

export const TRADE_MCP_PATH = "/mcp/trade";
export const WALLET_CHALLENGE_PATH = "/api/trade/auth/challenge";
export const WALLET_EXCHANGE_PATH = "/api/trade/auth/exchange";
export const tradeScopes = Object.freeze(["trade:quote", "trade:prepare", "trade:status"]);
export const challengeLifetimeMs = 120_000;
export const sessionLifetimeMs = 300_000;

const networks = z.enum([ethereumMainnetId, ethereumSepoliaId, solanaMainnetId]);
const accessTokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const walletChallengeInput = z.strictObject({
  chain: z.enum(["ethereum", "solana"]), address: z.string().min(32).max(44), network: networks.optional(),
});
const challengeId = z.string().regex(/^[0-9a-f]{32}$/);
export const walletExchangeInput = z.strictObject({
  id: challengeId, signature: z.string().regex(/^(?:0x[0-9a-fA-F]{130}|[A-Za-z0-9_-]{86})$/),
});
export const walletChallengeOutput = z.strictObject({
  id: challengeId, nonce: challengeId, format: z.enum(["siwe", "siws"]),
  accountId: z.string(), audience: z.url(), message: z.string().max(1800),
  issuedAt: z.number().int(), expiresAt: z.number().int(),
});
export const walletSessionOutput = z.strictObject({
  accessToken: z.string().regex(accessTokenPattern), tokenType: z.literal("Bearer"),
  account: z.strictObject({
    accountId: z.string(), chain: z.enum(["ethereum", "solana"]),
    network: networks, address: z.string(),
    scopes: z.tuple([z.literal("trade:quote"), z.literal("trade:prepare"), z.literal("trade:status")]),
    expiresAt: z.number().int(),
  }),
  expiresAt: z.number().int(),
});

export function localWalletOrigin(url) {
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export function walletIdentity(input) {
  const result = walletChallengeInput.safeParse(input);
  if (!result.success) return null;
  const { chain, address: supplied, network } = result.data;
  if (chain === "ethereum") {
    if (network === solanaMainnetId || !/^0x[0-9a-fA-F]{40}$/.test(supplied)) return null;
    const checkAddress = getAddress(supplied.toLowerCase());
    const address = checkAddress.toLowerCase();
    const ethereumNetwork = network ?? ethereumMainnetId;
    return { chain, network: ethereumNetwork, format: "siwe", address, checkAddress, accountId: ethereumNetwork + ":" + address };
  }
  if ((network && network !== solanaMainnetId) || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(supplied)) return null;
  const bytes = bs58.decode(supplied);
  if (bytes.length !== 32 || bs58.encode(bytes) !== supplied) return null;
  return { chain, network: solanaMainnetId, format: "siws", address: supplied, checkAddress: supplied, accountId: solanaMainnetId + ":" + supplied };
}

export function walletChallenge(identity, origin, { id, nonce, issuedAt, expiresAt }) {
  const uri = origin + TRADE_MCP_PATH;
  const statement = "Sign in to Terminal to request quotes, prepare unsigned swaps, and read swap status.";
  const common = { address: identity.checkAddress, domain: new URL(origin).host, nonce, statement, uri,
    version: "1", requestId: id, resources: [uri] };
  if (identity.chain === "ethereum") {
    return { message: createSiweMessage({
      ...common, chainId: identity.network === ethereumSepoliaId ? ethereumSepoliaChainId : 1, issuedAt: new Date(issuedAt), expirationTime: new Date(expiresAt),
    }) };
  }
  const signInInput = { ...common, chainId: "solana:mainnet", issuedAt: new Date(issuedAt).toISOString(),
    expirationTime: new Date(expiresAt).toISOString() };
  return { message: createSignInMessageText(signInInput), signInInput };
}

export function encodeWalletBytes(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeWalletBytes(value) {
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
}
