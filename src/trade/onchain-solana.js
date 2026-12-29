import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { solanaMarketRpc } from "../onchain/curated-solana-market.js";
import { solanaMainnetGenesis, solanaMainnetId } from "../onchain/network-ids.js";
import { parseAmount, swapTerms } from "./onchain-values.js";

const raydium = new PublicKey("675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8");
const pool = new PublicKey("58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2");
const baseVault = new PublicKey("DQyrAcCrDXQ7NeoqGgDCZwBvWDcYmFCjSb9JtteuvPpz");
const quoteVault = new PublicKey("HLmqeL62xR1QoZ1HKKbXRrdN1p3phKpxRMb2VVopvBBz");
const wsol = new PublicKey("So11111111111111111111111111111111111111112");
const usdc = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const tokenProgram = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const associatedTokenProgram = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const [authority, authorityBump] = PublicKey.findProgramAddressSync([new TextEncoder().encode("amm authority")], raydium);
const genesis = solanaMainnetGenesis;
const confirmed = "confirmed";
const explorer = "https://explorer.solana.com";
const defaultRpc = (method, params) => solanaMarketRpc("https://solana.api.pocket.network", method, params);
const base58Text = /^[1-9A-HJ-NP-Za-km-z]+$/;
const programs = Object.freeze([associatedTokenProgram, SystemProgram.programId, tokenProgram, raydium].map(program => program.toBase58()));

export const solanaSwapRoute = Object.freeze({ id: "solana-sol-usdc", chain: solanaMainnetId, venue: "Raydium AMM v4",
  pool: pool.toBase58(), programs, input: Object.freeze({ symbol: "SOL", decimals: 9, address: null }),
  output: Object.freeze({ symbol: "USDC", decimals: 6, address: usdc.toBase58() }), maxAmountIn: "10000000000" });

function publicKey(value) {
  if (typeof value !== "string" || value.length < 32 || value.length > 44 || !base58Text.test(value)) throw new Error("invalid_wallet_account");
  try { return new PublicKey(value); } catch { throw new Error("invalid_wallet_account"); }
}

function solanaAccount(value) {
  const address = publicKey(value);
  if (!PublicKey.isOnCurve(address.toBytes())) throw new Error("invalid_wallet_account");
  return address;
}

function decodeBase64(value) {
  if (typeof value !== "string" || value.length % 4 || value.length > 8192 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error("invalid_chain_account");
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

function accountBytes(account, owner, size) {
  if (account?.owner !== owner.toBase58() || account.executable !== false || account.data?.[1] !== "base64") throw new Error("unverified_market_pool");
  const bytes = decodeBase64(account.data[0]);
  if (bytes.length !== size) throw new Error("unverified_market_pool");
  return bytes;
}

function isKey(bytes, offset, key) {
  return new PublicKey(bytes.subarray(offset, offset + 32)).equals(key);
}

function vaultBalance(account, mint) {
  const bytes = accountBytes(account, tokenProgram, 165);
  if (!isKey(bytes, 0, mint) || !isKey(bytes, 32, authority) || bytes[108] !== 1) throw new Error("unverified_market_pool");
  return new DataView(bytes.buffer).getBigUint64(64, true);
}

function validateMint(account, decimals) {
  const bytes = accountBytes(account, tokenProgram, 82);
  if (bytes[44] !== decimals || bytes[45] !== 1) throw new Error("unverified_market_pool");
}

// Native AMM v4 state layout. OpenBook accounts are historical fields and never used by SwapBaseInV2.
function raydiumAmounts(accounts, amount, sourceAt) {
  const [state, sol, usd, solMint, usdMint] = accounts;
  const bytes = accountBytes(state, raydium, 752);
  const view = new DataView(bytes.buffer);
  const u64 = offset => view.getBigUint64(offset, true);
  if (!isKey(bytes, 336, baseVault) || !isKey(bytes, 368, quoteVault) || !isKey(bytes, 400, wsol) || !isKey(bytes, 432, usdc) ||
      u64(8) !== BigInt(authorityBump) || u64(32) !== 9n || u64(40) !== 6n) throw new Error("unverified_market_pool");
  if (![1n, 6n, 7n].includes(u64(0)) || u64(224) > BigInt(sourceAt / 1000)) throw new Error("swap_pool_unavailable");
  validateMint(solMint, 9);
  validateMint(usdMint, 6);
  const reserveIn = vaultBalance(sol, wsol) - u64(192);
  const reserveOut = vaultBalance(usd, usdc) - u64(200);
  const feeNumerator = u64(176);
  const feeDenominator = u64(184);
  if (reserveIn <= 0n || reserveOut <= 0n || feeDenominator <= 0n || feeNumerator >= feeDenominator) throw new Error("invalid_quote");
  const fee = (amount * feeNumerator + feeDenominator - 1n) / feeDenominator;
  const inputAfterFee = amount - fee;
  const output = inputAfterFee * reserveOut / (reserveIn + inputAfterFee);
  if (output <= 0n) throw new Error("invalid_quote");
  return output;
}

function associatedAccount(owner, mint) {
  return PublicKey.findProgramAddressSync([owner.toBytes(), tokenProgram.toBytes(), mint.toBytes()], associatedTokenProgram)[0];
}

const key = (pubkey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner });

function createAssociatedAccount(payer, account, mint) {
  return new TransactionInstruction({ programId: associatedTokenProgram, data: Uint8Array.of(1), keys: [key(payer, true, true),
    key(account, true), key(payer), key(mint), key(SystemProgram.programId), key(tokenProgram)] });
}

function buildSwap(owner, amount, minimum, blockhash, lastValidBlockHeight) {
  const input = associatedAccount(owner, wsol);
  const output = associatedAccount(owner, usdc);
  const data = new Uint8Array(17);
  const fields = new DataView(data.buffer);
  fields.setUint8(0, 16); // Raydium SwapBaseInV2.
  fields.setBigUint64(1, amount, true);
  fields.setBigUint64(9, minimum, true);
  const transaction = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight });
  transaction.add(createAssociatedAccount(owner, input, wsol), createAssociatedAccount(owner, output, usdc),
    SystemProgram.transfer({ fromPubkey: owner, toPubkey: input, lamports: amount }),
    new TransactionInstruction({ programId: tokenProgram, data: Uint8Array.of(17), keys: [key(input, true)] }),
    new TransactionInstruction({ programId: raydium, data, keys: [key(tokenProgram), key(pool, true), key(authority),
      key(baseVault, true), key(quoteVault, true), key(input, true), key(output, true), key(owner, false, true)] }));
  return transaction;
}

export async function loadSolanaSwap(args, prepare, { solanaRpc = defaultRpc, now = Date.now } = {}) {
  const wallet = args.account == null && !prepare ? null : solanaAccount(args.account);
  const amount = parseAmount(args.amountIn, BigInt(solanaSwapRoute.maxAmountIn));
  const [cluster, accounts] = await Promise.all([solanaRpc("getGenesisHash", []),
    solanaRpc("getMultipleAccounts", [[pool, baseVault, quoteVault, wsol, usdc].map(item => item.toBase58()),
      { commitment: confirmed, encoding: "base64" }])]);
  const slot = accounts?.context?.slot;
  if (cluster !== genesis || !Number.isSafeInteger(slot) || !Array.isArray(accounts?.value) || accounts.value.length !== 5) throw new Error("unavailable_chain_head");
  const [blockTime, recent] = await Promise.all([solanaRpc("getBlockTime", [slot]),
    prepare ? solanaRpc("getLatestBlockhash", [{ commitment: confirmed, minContextSlot: slot }]) : null]);
  const sourceAt = blockTime * 1000;
  if (!Number.isSafeInteger(blockTime) || blockTime <= 0 || Math.abs(now() - sourceAt) > 60_000) throw new Error("unavailable_chain_head");
  const expected = raydiumAmounts(accounts.value, amount, sourceAt);
  const terms = swapTerms(solanaSwapRoute, { ...args, account: wallet?.toBase58() }, expected, sourceAt, now());
  const quote = { ...terms, quoteSource: { provider: "Solana RPC", kind: "slot", position: slot,
    hash: null, at: sourceAt, sourceUrl: `${explorer}/block/${slot}` } };
  if (!prepare) return quote;
  const { blockhash, lastValidBlockHeight } = recent?.value ?? {};
  publicKey(blockhash);
  if (!Number.isSafeInteger(recent?.context?.slot) || recent.context.slot < slot || !Number.isSafeInteger(lastValidBlockHeight) || lastValidBlockHeight <= 0) throw new Error("unavailable_chain_head");
  const serializedTransaction = buildSwap(wallet, amount, BigInt(terms.minimumOut), blockhash, lastValidBlockHeight)
    .serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  const sim = await solanaRpc("simulateTransaction", [serializedTransaction,
    { commitment: confirmed, encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, minContextSlot: recent.context.slot }]);
  if (!Number.isSafeInteger(sim?.context?.slot) || sim.context.slot < recent.context.slot || sim?.value?.err !== null) throw new Error("swap_simulation_failed");
  const at = now();
  if (at >= terms.expiresAt) throw new Error("quote_expired");
  return { ...quote, programs, transaction: { kind: "solana", account: terms.account, serializedTransaction, encoding: "base64", blockhash, lastValidBlockHeight },
    simulation: { state: "passed", at, anchor: sim.context.slot } };
}

function tokenBalance(balances, index, wallet) {
  const matches = balances.filter(balance => balance.accountIndex === index);
  if (!matches.length) return null;
  const [fields] = matches;
  const amount = fields.uiTokenAmount?.amount;
  if (matches.length !== 1 || fields.mint !== usdc.toBase58() || fields.owner !== wallet || fields.uiTokenAmount?.decimals !== 6 ||
      !/^\d{1,20}$/.test(amount ?? "")) throw new Error("invalid_chain_receipt");
  return BigInt(amount);
}

export async function verifySolanaSwap(prepared, txId, { solanaRpc = defaultRpc } = {}) {
  if (typeof txId !== "string" || txId.length < 64 || txId.length > 88 || !base58Text.test(txId) || bs58.decode(txId).length !== 64) throw new Error("invalid_transaction_id");
  const sourceUrl = `${explorer}/tx/${txId}`;
  const outcome = (state, reason, observedAt = null, amountOut = null) => ({ state, txId, amountOut, observedAt, sourceUrl, reason });
  const wallet = solanaAccount(prepared.account);
  const { blockhash, lastValidBlockHeight } = prepared.transaction ?? {};
  if (!Number.isSafeInteger(lastValidBlockHeight) || lastValidBlockHeight <= 0) throw new Error("invalid_prepared_swap");
  publicKey(blockhash);
  const [cluster, finalizedSlot, result] = await Promise.all([solanaRpc("getGenesisHash", []),
    solanaRpc("getSlot", [{ commitment: "finalized" }]),
    solanaRpc("getTransaction", [txId, { commitment: "finalized", encoding: "base64", maxSupportedTransactionVersion: 0 }])]);
  if (cluster !== genesis || !Number.isSafeInteger(finalizedSlot)) throw new Error("unavailable_chain_head");
  if (result === null) return outcome("pending", "receipt_unavailable");
  if (!Number.isSafeInteger(result?.slot) || !Number.isSafeInteger(result.blockTime) || result.blockTime <= 0 ||
      !result.meta || result.transaction?.[1] !== "base64") throw new Error("invalid_chain_receipt");
  if (result.slot > finalizedSlot) return outcome("pending", "awaiting_finality");
  const observedAt = result.blockTime * 1000;
  const expected = buildSwap(wallet, BigInt(prepared.amountIn), BigInt(prepared.minimumOut), blockhash, lastValidBlockHeight);
  let actual;
  try { actual = Transaction.from(decodeBase64(result.transaction[0])); }
  catch { return outcome("mismatch", "transaction_intent_mismatch", observedAt); }
  if (!actual.signature || bs58.encode(actual.signature) !== txId || !actual.serializeMessage().equals(expected.serializeMessage()) ||
      result.slot < prepared.quoteSource?.position) return outcome("mismatch", "transaction_intent_mismatch", observedAt);
  if (result.meta.err !== null) return outcome("failed", "swap_reverted", observedAt);
  const pre = result.meta.preTokenBalances;
  const post = result.meta.postTokenBalances;
  if (!Array.isArray(pre) || !Array.isArray(post)) throw new Error("invalid_chain_receipt");
  const output = associatedAccount(wallet, usdc);
  const index = actual.compileMessage().accountKeys.findIndex(key => key.equals(output));
  const after = tokenBalance(post, index, prepared.account);
  const amountOut = after === null ? 0n : after - (tokenBalance(pre, index, prepared.account) ?? 0n);
  if (index < 0 || amountOut < BigInt(prepared.minimumOut)) return outcome("mismatch", "recipient_output_unverified", observedAt);
  return outcome("confirmed", null, observedAt, amountOut.toString());
}
