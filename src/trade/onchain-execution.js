import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import bs58 from "bs58";
import { isAddress } from "viem";
import { z } from "zod";
import { onchainRoutes, prepareOnchainSwap, quoteOnchainSwap, verifyOnchainSwap } from "./onchain-swaps.js";
import { sepoliaSwapRoute } from "./onchain-ethereum.js";
import { walletTradeAccount } from "./wallet-auth.js";

const routeId = z.enum(onchainRoutes.map(route => route.id));
const account = z.string().min(32).max(44);
const amount = z.string().regex(/^[1-9][0-9]{0,37}$/);
const swapInput = {
  routeId,
  amountIn: amount,
  slippageBps: z.number().int().min(1).max(100),
};
const operations = {
  list_trade_routes: z.strictObject({}),
  quote_swap: z.strictObject({ ...swapInput, account: account.optional() }),
  prepare_swap: z.strictObject({ ...swapInput, account, minimumOut: amount, expiresAt: z.number().int().positive() }),
  get_swap_status: z.strictObject({ intentId: z.string().max(120), txId: z.string().min(64).max(88) }),
};
const descriptions = {
  list_trade_routes: "List externally signed Sepolia testnet routes and their asset units.",
  quote_swap: "Quote a swap in token base units. The quote includes an output floor and an expiry in UTC milliseconds.",
  prepare_swap: "Simulate and prepare an unsigned transaction for the connected wallet, retaining the quoted minimum and expiry. Sign and broadcast it with your external signer.",
  get_swap_status: "Verify a submitted transaction against the prepared intent and report on-chain finality and the received output.",
};
const noStore = { "Cache-Control": "no-store, no-transform" };
const savedFor = 7 * 24 * 60 * 60 * 1000;
const maxQuoteAge = 2 * 60 * 1000;
const executionRoutes = Object.freeze([sepoliaSwapRoute]);

function findRoute(id) {
  return onchainRoutes.find(route => route.id === id);
}

function normalizeAccount(id, address) {
  if (findRoute(id)?.chain.startsWith("eip155:")) return isAddress(address) ? address.toLowerCase() : null;
  try {
    return bs58.decode(address).length === 32 ? address : null;
  } catch {
    return null;
  }
}

function onchainFailure(code, status, message) {
  return { status, body: { error: { code, message } } };
}

const invalid = () => onchainFailure("invalid_request", 400, "Check the network, wallet address and amount.");
const expired = () => onchainFailure("quote_expired", 409, "Get a fresh quote before preparing the swap.");
const unavailable = () => onchainFailure("route_unavailable", 503, "Chain verification or simulation is unavailable. Try a fresh quote.");
const disabled = () => onchainFailure("trade_route_disabled", 403, "Swaps are available on Ethereum Sepolia testnet.");
const forbidden = () => onchainFailure("wallet_mismatch", 403, "The route or wallet does not match this execution session.");
const missing = () => onchainFailure("intent_not_found", 404, "This prepared intent is unavailable.");
const okay = body => ({ status: 200, body });

function adapterFailure(error) {
  switch (error?.message) {
    case "quote_expired": return expired();
    case "minimum_out_unavailable":
      return onchainFailure("minimum_out_unavailable", 409, "The route now returns less than the quoted minimum. Get a fresh quote.");
    case "swap_simulation_failed":
      return onchainFailure("swap_simulation_failed", 409, "The transaction failed simulation. Check wallet funds for the amount and network fees.");
    case "invalid_amount":
    case "invalid_wallet_account":
    case "invalid_transaction_id":
      return invalid();
    default: return unavailable();
  }
}

function response(result) {
  return Response.json(result.body, { status: result.status, headers: noStore });
}

function parseIntent(intentId) {
  const [id, address, key, extra] = intentId.split(":");
  if (extra !== undefined || !key || !z.uuidv4().safeParse(key).success || !findRoute(id)) return null;
  const normalized = normalizeAccount(id, address);
  return normalized === address ? { routeId: id, account: normalized } : null;
}

function transactionId(id, value) {
  const evm = findRoute(id)?.chain.startsWith("eip155:");
  const pattern = evm ? /^0x[0-9a-f]{64}$/i : /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
  return pattern.test(value) ? (evm ? value.toLowerCase() : value) : null;
}

async function intentKey(input) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(input)));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

export class OnchainTradeIntents {
  constructor(state, env) {
    this.sql = state.storage.sql;
    this.env = env;
    this.pending = new Map();
    this.sql.exec(`CREATE TABLE IF NOT EXISTS prepared_trade (
      id TEXT PRIMARY KEY, request_key TEXT NOT NULL UNIQUE, prepared_at INTEGER NOT NULL, payload TEXT NOT NULL, receipt TEXT
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS prepared_trade_age ON prepared_trade(prepared_at)");
  }

  row(id) {
    return this.sql.exec("SELECT payload, receipt FROM prepared_trade WHERE id = ?", id).toArray()[0];
  }

  async prepare(input) {
    if (input.routeId !== sepoliaSwapRoute.id) return disabled();
    if (input.expiresAt <= Date.now()) return expired();
    const key = await intentKey(input);
    const row = this.sql.exec("SELECT payload FROM prepared_trade WHERE request_key = ?", key).toArray()[0];
    if (row) {
      const prepared = JSON.parse(row.payload);
      return prepared.expiresAt > Date.now() ? okay(prepared) : expired();
    }
    if (!this.pending.has(key)) {
      this.pending.set(key, this.createIntent(key, input).finally(() => this.pending.delete(key)));
    }
    return this.pending.get(key);
  }

  async createIntent(key, input) {
    const result = await prepareOnchainSwap(input, { env: this.env });
    if (result.simulation?.state !== "passed" || result.routeId !== input.routeId || result.chain !== findRoute(input.routeId)?.chain ||
        normalizeAccount(input.routeId, result.account) !== input.account || result.amountIn !== input.amountIn ||
        BigInt(result.minimumOut) < BigInt(input.minimumOut)) return unavailable();
    const now = Date.now();
    if (result.expiresAt <= now || result.expiresAt > input.expiresAt) return expired();
    const id = `${input.routeId}:${input.account}:${crypto.randomUUID()}`;
    const prepared = { ...result, intentId: id };
    this.sql.exec("DELETE FROM prepared_trade WHERE prepared_at < ?", now - savedFor);
    this.sql.exec("INSERT INTO prepared_trade VALUES (?, ?, ?, ?, NULL)", id, key, now, JSON.stringify(prepared));
    return okay(prepared);
  }

  async getStatus(id, txId) {
    const row = this.row(id);
    if (!row) return missing();
    if (row.receipt) return this.existingReceipt(row.receipt, txId);
    const receipt = await verifyOnchainSwap(JSON.parse(row.payload), txId, { env: this.env });
    if (receipt.state !== "confirmed") return okay(receipt);
    this.sql.exec("UPDATE prepared_trade SET receipt = ? WHERE id = ? AND receipt IS NULL", JSON.stringify(receipt), id);
    const saved = this.row(id)?.receipt;
    return saved ? this.existingReceipt(saved, txId) : missing();
  }

  existingReceipt(raw, txId) {
    const receipt = JSON.parse(raw);
    return receipt.txId === txId ? okay(receipt) : onchainFailure("intent_already_settled", 409, "This intent has a confirmed transaction.");
  }

  async fetch(request) {
    const { operation, args } = await request.json();
    try {
      if (operation === "prepare_swap") return response(await this.prepare(args));
      if (operation === "get_swap_status") return response(await this.getStatus(args.intentId, args.txId));
    } catch (error) {
      return response(adapterFailure(error));
    }
    return response(invalid());
  }
}

async function executionCall(env, operation, args, identity) {
  const receiptRead = operation === "get_swap_status";
  if (operation === "list_trade_routes") {
    return okay({ routes: identity ? executionRoutes.filter(route => route.chain === identity.network) : executionRoutes });
  }
  const details = receiptRead ? parseIntent(args.intentId) : args;
  if (!details) return invalid();
  const route = findRoute(details.routeId);
  if (!route) return invalid();
  if (!receiptRead && route.id !== sepoliaSwapRoute.id) return disabled();
  if (identity && route.chain !== identity.network) return forbidden();
  const supplied = details.account ?? identity?.address;
  const owner = supplied ? normalizeAccount(details.routeId, supplied) : null;
  if (supplied && !owner) return invalid();
  if (identity && owner !== identity.address) return forbidden();

  try {
    if (operation === "quote_swap") return okay(await quoteOnchainSwap({ ...args, account: owner ?? undefined }, { env }));
    if (!owner || !env.ONCHAIN_TRADE) return unavailable();
    if (operation === "prepare_swap") {
      const remaining = args.expiresAt - Date.now();
      if (remaining <= 0 || remaining > maxQuoteAge) return expired();
    } else {
      const txId = transactionId(details.routeId, args.txId);
      if (!txId) return invalid();
      args = { ...args, txId };
    }
    const target = env.ONCHAIN_TRADE.getByName(`${route.chain}:${owner}`);
    const result = await target.fetch("https://onchain-trade/", {
      method: "POST",
      body: JSON.stringify({ operation, args: { ...args, account: owner } }),
    });
    return { status: result.status, body: await result.json() };
  } catch (error) {
    return adapterFailure(error);
  }
}

export async function handleOnchainTrade(request, env) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return response(forbidden());
  if (request.method === "GET") {
    return response(okay({ routes: executionRoutes, walletConnectProjectId: env.WALLETCONNECT_PROJECT_ID || null }));
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "GET, POST", ...noStore } });
  if (request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") return response(invalid());
  try {
    if (!request.body || Number(request.headers.get("Content-Length")) > 4096) return response(invalid());
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let content = "";
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        return response(invalid());
      }
      content += decoder.decode(value, { stream: true });
    }
    const envelope = z.strictObject({ operation: z.enum(Object.keys(operations)), args: z.unknown() }).parse(JSON.parse(content + decoder.decode()));
    const args = operations[envelope.operation].parse(envelope.args);
    return response(await executionCall(env, envelope.operation, args, null));
  } catch {
    return response(invalid());
  }
}

export async function handleOnchainMcp(request, env) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return response(forbidden());
  const identity = await walletTradeAccount(request, env);
  if (!identity) {
    return Response.json({ error: "wallet_session_required" }, {
      status: 401, headers: { ...noStore, "WWW-Authenticate": 'Bearer realm="wallet-trade"' },
    });
  }
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "terminal-onchain-trade", version: "1.0.0" }, {
      instructions: "This server quotes and prepares unsigned Sepolia testnet swaps for the authenticated wallet. Use your external signer to broadcast. Recover uncertain submissions with get_swap_status before signing again.",
    });
    for (const [operation, inputSchema] of Object.entries(operations)) {
      server.registerTool(operation, { description: descriptions[operation], inputSchema, annotations: {
        readOnlyHint: operation !== "prepare_swap", destructiveHint: false, idempotentHint: true, openWorldHint: true,
      } }, async args => {
        const result = await executionCall(env, operation, args, identity);
        return { ...(result.status === 200 ? {} : { isError: true }), structuredContent: result.body,
          content: [{ type: "text", text: JSON.stringify(result.body) }] };
      });
    }
    return server;
  }, { legacy: "stateless", maxRequestBodySize: 16_384 });
  const result = await handler.fetch(request);
  const headers = new Headers(result.headers);
  headers.set("Cache-Control", noStore["Cache-Control"]);
  return new Response(result.body, { status: result.status, headers });
}
