import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { ethereumSepoliaId, ethereumSepoliaChainId } from "../onchain/network-ids.js";
import {
  TRADE_MCP_PATH, WALLET_CHALLENGE_PATH, WALLET_EXCHANGE_PATH, challengeLifetimeMs, encodeWalletBytes,
  localWalletOrigin, sessionLifetimeMs, walletChallenge, walletChallengeOutput, walletIdentity, walletSessionOutput,
} from "./wallet-auth-contract.js";

function tradeUrl(serverUrl) {
  const url = new URL(serverUrl);
  if ((url.protocol !== "https:" && !localWalletOrigin(url)) || url.username || url.password ||
      url.pathname !== TRADE_MCP_PATH || url.search || url.hash) throw new Error("invalid_trade_mcp_url");
  return url;
}

/** Pass a signer whose signMessage accepts a string for Ethereum or Uint8Array for Solana. */
export function walletMcpAuth({ serverUrl, signer, fetch: request = globalThis.fetch }) {
  const url = tradeUrl(serverUrl);
  const identity = walletIdentity({ chain: signer?.chain, address: signer?.address, network: signer?.network });
  if (!identity || typeof signer.signMessage !== "function") throw new Error("invalid_wallet_signer");
  let session;
  let inFlight;

  async function post(path, body) {
    const response = await request(new URL(path, url), {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "omit", redirect: "error",
      body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(path === WALLET_CHALLENGE_PATH ? "wallet_challenge_failed" : "wallet_exchange_failed");
    return response.json();
  }

  async function authorize() {
    const challenge = walletChallengeOutput.parse(await post(WALLET_CHALLENGE_PATH, { chain: identity.chain, address: identity.address, network: identity.network }));
    const now = Date.now();
    if (challenge.accountId !== identity.accountId || challenge.audience !== url.href || challenge.format !== identity.format ||
        challenge.expiresAt <= now || challenge.issuedAt > now + 30_000 ||
        challenge.expiresAt - challenge.issuedAt !== challengeLifetimeMs) throw new Error("invalid_wallet_challenge");
    const { message } = walletChallenge(identity, url.origin, challenge);
    if (challenge.message !== message) throw new Error("invalid_wallet_challenge");
    const signature = identity.chain === "ethereum" ? await signer.signMessage(message)
      : encodeWalletBytes(await signer.signMessage(new TextEncoder().encode(message)));
    const issued = walletSessionOutput.parse(await post(WALLET_EXCHANGE_PATH, { id: challenge.id, signature }));
    const { account, expiresAt } = issued;
    const receivedAt = Date.now();
    if (account.accountId !== identity.accountId || account.chain !== identity.chain || account.address !== identity.address ||
        account.network !== identity.network || account.expiresAt !== expiresAt || expiresAt <= receivedAt ||
        expiresAt > receivedAt + sessionLifetimeMs + 30_000) throw new Error("invalid_wallet_session");
    session = issued;
  }

  function refresh() {
    inFlight ??= authorize().finally(() => { inFlight = undefined; });
    return inFlight;
  }

  return {
    async token() {
      if (!session || session.expiresAt <= Date.now() + 10_000) await refresh();
      return session.accessToken;
    },
    async onUnauthorized({ serverUrl: actual }) {
      if (new URL(actual).href !== url.href) throw new Error("invalid_trade_mcp_url");
      await refresh();
    },
  };
}

/** Keep the wallet approval and broadcasting implementation in the caller's signing environment. */
export async function connectWalletMcpTrade({ serverUrl, signer, fetch: request, name = "terminal-wallet-agent" }) {
  const url = tradeUrl(serverUrl);
  const client = new Client({ name, version: "1.0.0" });
  const authProvider = walletMcpAuth({ serverUrl: url, signer, fetch: request });
  const transport = new StreamableHTTPClientTransport(url, { authProvider, fetch: request });
  try {
    await client.connect(transport);
    return client;
  } catch (error) {
    await client.close();
    throw error;
  }
}

async function callSwapTool(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError || !result.structuredContent) throw new Error(result.structuredContent?.error?.code ?? "trade_tool_failed");
  return result.structuredContent;
}

export function walletSwapStatus(client, { intentId, txId }) {
  return callSwapTool(client, "get_swap_status", { intentId, txId });
}

function matchesSignerTransaction(identity, transaction, amountIn) {
  if (identity.chain === "ethereum") {
    const chainId = identity.network === ethereumSepoliaId ? ethereumSepoliaChainId : 1;
    return transaction?.kind === "evm" && transaction.chainId === chainId && transaction.from === identity.address &&
      typeof transaction.value === "string" && /^0x[0-9a-f]{1,64}$/i.test(transaction.value) &&
      BigInt(transaction.value).toString() === amountIn;
  }
  return transaction?.kind === "solana" && transaction.account === identity.address && transaction.encoding === "base64" &&
    typeof transaction.serializedTransaction === "string" && transaction.serializedTransaction.length > 0;
}

/**
 * The external signer validates the prepared transaction against its own policy.
 * Its callback receives an intent ID to reconcile if submission is uncertain.
 */
export async function runWalletMcpSwap(client, { wallet, routeId, amountIn, slippageBps, signAndBroadcast, record }) {
  const identity = walletIdentity({ chain: wallet?.chain, address: wallet?.address, network: wallet?.network });
  if (!identity || typeof signAndBroadcast !== "function" || typeof record !== "function") throw new Error("invalid_wallet_signer");
  const request = { routeId, amountIn, slippageBps, account: identity.address };
  const matchesRequest = value => value.routeId === routeId && value.chain === identity.network &&
    value.account === identity.address && value.amountIn === amountIn && value.slippageBps === slippageBps;
  const live = value => Number.isSafeInteger(value.expiresAt) && value.expiresAt > Date.now();
  const hasMinimum = value => typeof value.minimumOut === "string" && /^[1-9][0-9]{0,77}$/.test(value.minimumOut);
  const quote = await callSwapTool(client, "quote_swap", request);
  if (!matchesRequest(quote) || !live(quote) || !hasMinimum(quote)) throw new Error("invalid_swap_quote");
  const intent = await callSwapTool(client, "prepare_swap", { ...request, minimumOut: quote.minimumOut, expiresAt: quote.expiresAt });
  if (!matchesRequest(intent) || !live(intent) || !hasMinimum(intent) || intent.expiresAt > quote.expiresAt ||
      BigInt(intent.minimumOut) < BigInt(quote.minimumOut) || intent.simulation?.state !== "passed" ||
      typeof intent.intentId !== "string" || !intent.intentId ||
      !matchesSignerTransaction(identity, intent.transaction, amountIn)) throw new Error("invalid_swap_intent");

  const { intentId } = intent;
  await record({ intentId, txId: null });
  if (!live(intent)) throw new Error("quote_expired");
  let txId;
  try {
    txId = await signAndBroadcast({ intent, quote });
    if (typeof txId !== "string" || !txId) throw new Error("transaction_id_required");
  } catch {
    return { intentId, txId: null, status: null, error: "submission_unknown" };
  }
  try {
    await record({ intentId, txId });
  } catch {
    return { intentId, txId, status: null, error: "submission_record_failed" };
  }
  try {
    return { intentId, txId, status: await walletSwapStatus(client, { intentId, txId }), error: null };
  } catch {
    return { intentId, txId, status: null, error: "status_unavailable" };
  }
}
