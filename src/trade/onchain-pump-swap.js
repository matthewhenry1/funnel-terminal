import { PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, AccountLayout, getAssociatedTokenAddressSync, MintLayout, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { GLOBAL_CONFIG_PDA, PUMP_AMM_FEE_CONFIG_PDA, PUMP_AMM_PROGRAM_ID, PUMP_AMM_SDK, PUMP_FEE_PROGRAM_ID,
  buyQuoteInput, sellBaseInput, supportsTradeV2 } from "@pump-fun/pump-swap-sdk";
import BN from "bn.js";
import bs58 from "bs58";
import { curatedMarkets } from "../onchain/curated-markets.js";
import { solanaMarketRpc } from "../onchain/curated-solana-market.js";
import { solanaMainnetGenesis, solanaMainnetId } from "../onchain/network-ids.js";
import { parseAmount, swapTerms } from "./onchain-values.js";

const commitment = "confirmed";
const programs = [PUMP_AMM_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, SystemProgram.programId, TOKEN_PROGRAM_ID].map(key => key.toBase58());
const sol = Object.freeze({ symbol: "SOL", decimals: 9, address: null });
const poolMarkets = curatedMarkets.filter(market => market.id === "neet-solana" || market.id === "fartcoin-solana");
const directions = new Map(poolMarkets.flatMap(market => {
  const token = Object.freeze({ symbol: market.symbol, decimals: 6, address: market.token });
  const shared = { chain: solanaMainnetId, venue: market.venue, pool: market.pool, programs };
  const name = market.symbol.toLowerCase();
  const buy = { ...shared, id: `solana-sol-${name}`, input: sol, output: token, maxAmountIn: "10000000000" };
  const sell = { ...shared, id: `solana-${name}-sol`, input: token, output: sol, maxAmountIn: "1000000000000" };
  return [[buy.id, { market, route: Object.freeze(buy), buying: true }], [sell.id, { market, route: Object.freeze(sell), buying: false }]];
}));
export const pumpSwapRoutes = [...directions.values()].map(({ route }) => route);

function walletKey(address) {
  try {
    const key = new PublicKey(address);
    if (key.toBase58() === address && PublicKey.isOnCurve(key.toBytes())) return key;
  } catch { /* Normalize malformed keys to the same input error. */ }
  throw new Error("invalid_wallet_account");
}

function readAccount(raw, program, optional = false) {
  if (optional && raw === null) return null;
  if (raw?.owner !== program.toBase58() || raw.executable !== false || raw.data?.[1] !== "base64" ||
      typeof raw.data[0] !== "string" || raw.data[0].length > 8192) throw new Error("unverified_market_pool");
  return { ...raw, owner: program, data: Buffer.from(raw.data[0], "base64") };
}

function vaultAmount(raw, mint, owner) {
  const data = readAccount(raw, TOKEN_PROGRAM_ID).data;
  if (data.length !== AccountLayout.span) throw new Error("unverified_market_pool");
  const account = AccountLayout.decode(data);
  if (!account.mint.equals(mint) || !account.owner.equals(owner) || account.state !== 1) throw new Error("unverified_market_pool");
  return new BN(account.amount.toString());
}

async function loadPool(market, owner, rpc) {
  const poolKey = new PublicKey(market.pool);
  const baseMint = new PublicKey(market.token);
  const quoteMint = new PublicKey(market.quoteToken);
  const userBaseTokenAccount = owner ? getAssociatedTokenAddressSync(baseMint, owner) : null;
  const userQuoteTokenAccount = owner ? getAssociatedTokenAddressSync(quoteMint, owner) : null;
  const addresses = [poolKey.toBase58(), market.token, market.quoteToken, market.baseVault, market.quoteVault,
    GLOBAL_CONFIG_PDA.toBase58(), PUMP_AMM_FEE_CONFIG_PDA.toBase58()];
  if (owner) addresses.push(userBaseTokenAccount.toBase58(), userQuoteTokenAccount.toBase58());
  const [chain, accounts] = await Promise.all([
    rpc("getGenesisHash", []), rpc("getMultipleAccounts", [addresses, { commitment, encoding: "base64" }]),
  ]);
  const slot = accounts?.context?.slot;
  if (chain !== solanaMainnetGenesis || !Number.isSafeInteger(slot) || accounts.value?.length !== addresses.length) {
    throw new Error("unavailable_chain_head");
  }
  const [poolRaw, baseRaw, quoteRaw, baseVault, quoteVault, globalRaw, feeRaw, userBaseRaw, userQuoteRaw] = accounts.value;
  const poolAccountInfo = readAccount(poolRaw, PUMP_AMM_PROGRAM_ID);
  const pool = PUMP_AMM_SDK.decodePool(poolAccountInfo);
  if (!pool.baseMint.equals(baseMint) || !pool.quoteMint.equals(quoteMint) ||
      pool.poolBaseTokenAccount.toBase58() !== market.baseVault || pool.poolQuoteTokenAccount.toBase58() !== market.quoteVault ||
      !supportsTradeV2(pool)) throw new Error("unverified_market_pool");
  const baseMintAccount = MintLayout.decode(readAccount(baseRaw, TOKEN_PROGRAM_ID).data);
  const quoteMintAccount = MintLayout.decode(readAccount(quoteRaw, TOKEN_PROGRAM_ID).data);
  if (!baseMintAccount.isInitialized || !quoteMintAccount.isInitialized || baseMintAccount.decimals !== 6 || quoteMintAccount.decimals !== 9) {
    throw new Error("unverified_market_pool");
  }

  return { slot, state: {
    poolKey, poolAccountInfo, pool, baseMint, baseMintAccount, baseTokenProgram: TOKEN_PROGRAM_ID, quoteTokenProgram: TOKEN_PROGRAM_ID,
    globalConfig: PUMP_AMM_SDK.decodeGlobalConfig(readAccount(globalRaw, PUMP_AMM_PROGRAM_ID)),
    feeConfig: PUMP_AMM_SDK.decodeFeeConfig(readAccount(feeRaw, PUMP_FEE_PROGRAM_ID)),
    poolBaseAmount: vaultAmount(baseVault, baseMint, poolKey), poolQuoteAmount: vaultAmount(quoteVault, quoteMint, poolKey),
    user: owner, userBaseTokenAccount, userQuoteTokenAccount,
    userBaseAccountInfo: readAccount(userBaseRaw ?? null, TOKEN_PROGRAM_ID, true),
    userQuoteAccountInfo: readAccount(userQuoteRaw ?? null, TOKEN_PROGRAM_ID, true),
  } };
}

function expectedOutput(state, amount, buying) {
  const { pool, poolBaseAmount, poolQuoteAmount, globalConfig, baseMintAccount, baseMint, feeConfig } = state;
  const terms = {
    slippage: 0, baseReserve: poolBaseAmount, quoteReserve: poolQuoteAmount, virtualQuoteReserves: pool.virtualQuoteReserves,
    feeBucketsTotal: pool.protocolFees.add(pool.creatorFees), globalConfig, baseMintAccount, baseMint,
    coinCreator: pool.coinCreator, creator: pool.creator, feeConfig, quoteMint: pool.quoteMint,
    isMayhemMode: pool.isMayhemMode, creatorFeeBps: pool.creatorFeeBps,
  };
  const output = buying ? buyQuoteInput({ ...terms, quote: amount, tradeV2: true }).base :
    sellBaseInput({ ...terms, base: amount }).uiQuote;
  return BigInt(output.toString());
}

async function quoteAndPrepare(args, prepare, { now = Date.now, market, route, buying, rpc }) {
  const account = args.account == null && !prepare ? null : walletKey(args.account);
  const amount = new BN(parseAmount(args.amountIn, BigInt(route.maxAmountIn)).toString());
  const { slot, state } = await loadPool(market, account, rpc);
  const [seconds, latest] = await Promise.all([
    rpc("getBlockTime", [slot]), prepare ? rpc("getLatestBlockhash", [{ commitment, minContextSlot: slot }]) : null,
  ]);
  const sourceAt = seconds * 1000;
  if (!Number.isSafeInteger(seconds) || seconds <= 0 || Math.abs(now() - sourceAt) >= 60_000) throw new Error("unavailable_chain_head");
  const terms = swapTerms(route, { ...args, account: account?.toBase58() }, expectedOutput(state, amount, buying), sourceAt, now());
  const quote = { ...terms, quoteSource: { provider: "Solana RPC · PumpSwap", kind: "slot", position: slot, hash: null,
    at: sourceAt, sourceUrl: `${market.explorer}/block/${slot}` } };
  if (!prepare) return quote;

  const { blockhash, lastValidBlockHeight } = latest?.value ?? {};
  if (typeof blockhash !== "string" || bs58.decode(blockhash).length !== 32 || !Number.isSafeInteger(lastValidBlockHeight) ||
      lastValidBlockHeight <= 0 || !Number.isSafeInteger(latest?.context?.slot) || latest.context.slot < slot) {
    throw new Error("unavailable_chain_head");
  }
  const minimum = new BN(terms.minimumOut);
  const instructions = buying ? await PUMP_AMM_SDK.buyExactQuoteInV2Instructions(state, amount, minimum) :
    await PUMP_AMM_SDK.sellV2Instructions(state, amount, minimum);
  if (!buying) {
    const close = instructions.at(-1);
    if (!close?.programId.equals(TOKEN_PROGRAM_ID) || close.data[0] !== 9 ||
        !close.keys[0]?.pubkey.equals(state.userQuoteTokenAccount) || !close.keys[1]?.pubkey.equals(account) ||
        !close.keys[2]?.pubkey.equals(account)) throw new Error("unverified_swap_recipient");
  }
  const transaction = new Transaction({ feePayer: account, blockhash, lastValidBlockHeight }).add(...instructions);
  if (transaction.compileMessage().header.numRequiredSignatures !== 1 ||
      instructions.some(instruction => !programs.includes(instruction.programId.toBase58()))) throw new Error("unverified_swap_program");
  const serializedTransaction = transaction.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  const result = await rpc("simulateTransaction", [serializedTransaction,
    { commitment, encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, minContextSlot: latest.context.slot }]);
  if (!Number.isSafeInteger(result?.context?.slot) || result.context.slot < latest.context.slot || result.value?.err !== null) {
    throw new Error("swap_simulation_failed");
  }
  const at = now();
  if (at >= terms.expiresAt) throw new Error("quote_expired");
  return { ...quote, programs, transaction: { kind: "solana", account: terms.account, blockhash, lastValidBlockHeight,
    serializedTransaction, encoding: "base64" }, simulation: { state: "passed", at, anchor: result.context.slot } };
}

function marketRpc(market, endpoint = market.endpoint) {
  return (method, params) => solanaMarketRpc(endpoint, method, params);
}

export async function loadPumpSwap(args, prepare, { solanaRpc, now } = {}) {
  const direction = directions.get(args.routeId);
  if (!direction) throw new Error("unsupported_swap_route");
  const { market } = direction;
  try {
    return await quoteAndPrepare(args, prepare, { ...direction, now, rpc: solanaRpc ?? marketRpc(market) });
  } catch (error) {
    if (solanaRpc || (!["rpc_unavailable", "rpc_rate_limited", "rpc_incomplete"].includes(error.message) &&
        error.name !== "TimeoutError" && !(error instanceof TypeError))) throw error;
    return quoteAndPrepare(args, prepare, { ...direction, now, rpc: marketRpc(market, market.fallback.endpoint) });
  }
}

function walletOutput(result, transaction, market, buying, owner) {
  const message = transaction.compileMessage();
  const mint = new PublicKey(buying ? market.token : market.quoteToken);
  const recipient = getAssociatedTokenAddressSync(mint, owner);
  const source = buying ? market.baseVault : market.quoteVault;
  const index = transaction.instructions.findIndex(instruction => instruction.programId.equals(PUMP_AMM_PROGRAM_ID));
  const inner = result.meta.innerInstructions?.find(group => group.index === index)?.instructions ?? [];
  let amount = 0n;
  for (const instruction of inner) {
    if (!message.accountKeys[instruction.programIdIndex]?.equals(TOKEN_PROGRAM_ID)) continue;
    const data = Buffer.from(bs58.decode(instruction.data));
    const plain = data[0] === 3 && data.length === 9;
    const checked = data[0] === 12 && data.length === 10;
    if (!plain && !checked) continue;
    const [from, next, after] = instruction.accounts.map(account => message.accountKeys[account]?.toBase58());
    if (from === source && (plain ? next : after) === recipient.toBase58() &&
        (!checked || next === mint.toBase58())) amount += data.readBigUInt64LE(1);
  }
  return amount;
}

export async function verifyPumpSwap(prepared, txId, { solanaRpc } = {}) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(txId) || bs58.decode(txId).length !== 64) throw new Error("invalid_transaction_id");
  const direction = directions.get(prepared.routeId);
  const { market, buying } = direction;
  const rpc = solanaRpc ?? marketRpc(market);
  const owner = walletKey(prepared.account);
  const sourceUrl = `${market.explorer}/tx/${txId}`;
  const outcome = (state, reason, observedAt = null, amountOut = null) => ({ state, txId, amountOut, observedAt, sourceUrl, reason });
  const [chain, head, result] = await Promise.all([rpc("getGenesisHash", []), rpc("getSlot", [{ commitment: "finalized" }]),
    rpc("getTransaction", [txId, { commitment: "finalized", encoding: "base64", maxSupportedTransactionVersion: 0 }])]);
  if (chain !== solanaMainnetGenesis || !Number.isSafeInteger(head)) throw new Error("unavailable_chain_head");
  if (result === null || result.slot > head) return outcome("pending", "awaiting_finality");
  if (!Number.isSafeInteger(result.slot) || !Number.isSafeInteger(result.blockTime) || result.blockTime <= 0 ||
      !result.meta || result.transaction?.[1] !== "base64") throw new Error("invalid_chain_receipt");
  const at = result.blockTime * 1000;
  let actual;
  try {
    const expected = Transaction.from(Buffer.from(prepared.transaction.serializedTransaction, "base64"));
    actual = Transaction.from(Buffer.from(result.transaction[0], "base64"));
    if (!actual.signature || bs58.encode(actual.signature) !== txId || !actual.serializeMessage().equals(expected.serializeMessage()) ||
        !actual.feePayer?.equals(owner) || result.slot < prepared.quoteSource.position) throw new Error("transaction_intent_mismatch");
  } catch {
    return outcome("mismatch", "transaction_intent_mismatch", at);
  }
  if (result.meta.err !== null) return outcome("failed", "swap_reverted", at);
  const received = walletOutput(result, actual, market, buying, owner);
  return received >= BigInt(prepared.minimumOut) ? outcome("confirmed", null, at, received.toString()) :
    outcome("mismatch", "recipient_output_unverified", at);
}
