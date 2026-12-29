import { verifySignIn } from "@solana/wallet-standard-util";
import bs58 from "bs58";
import { verifyMessage } from "viem";
import {
  TRADE_MCP_PATH, WALLET_CHALLENGE_PATH, WALLET_EXCHANGE_PATH, challengeLifetimeMs, decodeWalletBytes,
  encodeWalletBytes, localWalletOrigin, sessionLifetimeMs, tradeScopes, walletChallenge, walletChallengeInput,
  walletExchangeInput, walletIdentity,
} from "./wallet-auth-contract.js";

const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const bodyLimit = 4096;
const challengeLimit = 4096;
const tokenPattern = /^Bearer ([A-Za-z0-9_-]{43})$/i;
const encoder = new TextEncoder();
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const randomHex = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const tokenDigest = async token => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))));

function reply(value, status = 200, headers) {
  return Response.json(value, { status, headers: { ...noStore, ...headers } });
}

function tradeOrigin(request, env) {
  const url = new URL(request.url);
  if (url.search || url.hash) return null;
  const origin = env.WALLET_AUTH_ORIGIN;
  if (origin ? url.protocol !== "https:" || url.origin !== origin : !localWalletOrigin(url)) return null;
  const browserOrigin = request.headers.get("Origin");
  return browserOrigin === null || browserOrigin === url.origin ? url.origin : null;
}

async function readAuthBody(request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json" ||
      !request.body || Number(request.headers.get("Content-Length")) > bodyLimit) return null;
  const reader = request.body.getReader();
  const buffer = new Uint8Array(bodyLimit);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)));
      if (size + value.byteLength > bodyLimit) {
        await reader.cancel();
        return null;
      }
      buffer.set(value, size);
      size += value.byteLength;
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function callAuth(env, origin, method, input) {
  return env.WALLET_AUTH.getByName(origin).fetch("https://wallet-auth/" + method, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, origin }),
  });
}

export async function handleWalletAuth(request, env) {
  const path = new URL(request.url).pathname;
  if (path !== WALLET_CHALLENGE_PATH && path !== WALLET_EXCHANGE_PATH) return reply({ error: "not_found" }, 404);
  const origin = tradeOrigin(request, env);
  if (!origin) return reply({ error: "invalid_origin" }, 403);
  if (!env.WALLET_AUTH) return reply({ error: "wallet_auth_unavailable" }, 503);
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405, { Allow: "POST" });
  const challenge = path === WALLET_CHALLENGE_PATH;
  const parsed = (challenge ? walletChallengeInput : walletExchangeInput).safeParse(await readAuthBody(request));
  if (!parsed.success) return reply({ error: "invalid_wallet_request" }, 400);
  try {
    return await callAuth(env, origin, challenge ? "challenge" : "exchange", parsed.data);
  } catch {
    return reply({ error: "wallet_auth_unavailable" }, 503);
  }
}

export async function walletTradeAccount(request, env) {
  if (!env.WALLET_AUTH || new URL(request.url).pathname !== TRADE_MCP_PATH) return null;
  const origin = tradeOrigin(request, env);
  const token = tokenPattern.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!origin || !token) return null;
  try {
    const response = await callAuth(env, origin, "verify", { digest: await tokenDigest(token) });
    return response.ok ? (await response.json()).account : null;
  } catch {
    return null;
  }
}

export class WalletAuth {
  constructor(state) {
    this.storage = state.storage;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS wallet_challenges (
      id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, record TEXT NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS wallet_challenge_expiry ON wallet_challenges(expires_at)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS wallet_sessions (
      digest TEXT PRIMARY KEY, audience TEXT NOT NULL, expires_at INTEGER NOT NULL, account TEXT NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS wallet_session_expiry ON wallet_sessions(expires_at)");
  }

  issue(origin, input) {
    const wallet = walletIdentity(input);
    if (!wallet) return reply({ error: "invalid_wallet_address" }, 400);
    const issuedAt = Date.now();
    const challenge = { id: randomHex(), nonce: randomHex(), issuedAt, expiresAt: issuedAt + challengeLifetimeMs };
    const payload = { ...challenge, format: wallet.format, accountId: wallet.accountId, audience: origin + TRADE_MCP_PATH,
      message: walletChallenge(wallet, origin, challenge).message };
    const created = this.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM wallet_challenges WHERE expires_at <= ?", issuedAt);
      this.sql.exec("DELETE FROM wallet_sessions WHERE expires_at <= ?", issuedAt);
      const pending = this.sql.exec("SELECT COUNT(*) AS total FROM wallet_challenges").toArray()[0].total;
      if (pending >= challengeLimit) return false;
      this.sql.exec("INSERT INTO wallet_challenges VALUES (?, ?, ?)", challenge.id, challenge.expiresAt,
        JSON.stringify({ origin, wallet, challenge }));
      return true;
    });
    return created ? reply(payload) : reply({ error: "wallet_challenge_limit" }, 429, { "Retry-After": "120" });
  }

  async redeem(origin, { id, signature }) {
    const saved = this.sql.exec("SELECT record FROM wallet_challenges WHERE id = ? AND expires_at > ?", id, Date.now()).toArray()[0];
    if (!saved) return reply({ error: "wallet_challenge_unavailable" }, 401);
    const { origin: expected, wallet, challenge } = JSON.parse(saved.record);
    if (origin !== expected) return reply({ error: "invalid_wallet_proof" }, 401);
    const { message, signInInput } = walletChallenge(wallet, expected, challenge);
    let verified = false;
    try {
      if (wallet.chain === "ethereum") {
        verified = await verifyMessage({ address: wallet.checkAddress, message, signature });
      } else {
        const bytes = decodeWalletBytes(signature);
        verified = bytes.length === 64 && encodeWalletBytes(bytes) === signature && verifySignIn(signInInput, {
          account: { address: wallet.address, publicKey: bs58.decode(wallet.address) },
          signedMessage: encoder.encode(message), signature: bytes,
        });
      }
    } catch {
      // A malformed proof is an ordinary authentication failure.
    }
    if (!verified) return reply({ error: "invalid_wallet_proof" }, 401);

    const accessToken = encodeWalletBytes(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await tokenDigest(accessToken);
    const now = Date.now();
    const expiresAt = now + sessionLifetimeMs;
    const { accountId, chain, network, address } = wallet;
    const account = { accountId, chain, network, address, scopes: tradeScopes, expiresAt };
    const consumed = this.storage.transactionSync(() => {
      const deleted = this.sql.exec("DELETE FROM wallet_challenges WHERE id = ? AND expires_at > ? RETURNING id", id, now).toArray();
      if (!deleted.length) return false;
      this.sql.exec("INSERT INTO wallet_sessions VALUES (?, ?, ?, ?)", digest, origin + TRADE_MCP_PATH, expiresAt, JSON.stringify(account));
      return true;
    });
    return consumed ? reply({ accessToken, tokenType: "Bearer", account, expiresAt })
      : reply({ error: "wallet_challenge_unavailable" }, 401);
  }

  async fetch(request) {
    if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
    const { origin, ...input } = await request.json();
    switch (new URL(request.url).pathname) {
      case "/challenge":
        return this.issue(origin, input);
      case "/exchange":
        return this.redeem(origin, input);
      case "/verify": {
        const session = this.sql.exec("SELECT account FROM wallet_sessions WHERE digest = ? AND audience = ? AND expires_at > ?",
          input.digest, origin + TRADE_MCP_PATH, Date.now()).toArray()[0];
        return session ? reply({ account: JSON.parse(session.account) }) : reply({ error: "unauthorized" }, 401);
      }
      default:
        return reply({ error: "not_found" }, 404);
    }
  }
}
