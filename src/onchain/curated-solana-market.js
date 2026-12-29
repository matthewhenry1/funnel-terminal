import bs58 from "bs58";
import { nativeRatio, swapMark, tokenMetadataText } from "./curated-market-values.js";

const metadataProgram = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const splTokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const base58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

// Published PumpSwap pool and event discriminators. The fields read here precede versioned extras.
const poolPrefix = [241, 154, 109, 4, 17, 177, 109, 188];
const buyPrefix = [103, 244, 82, 31, 44, 245, 119, 119];
const sellPrefix = [62, 47, 55, 10, 165, 3, 220, 42];
const cpiEventPrefix = [228, 69, 165, 46, 81, 203, 154, 29];
const multiHopInstruction = "2b644913e9f66f94";
const swapInstructions = new Map([
  ["66063d1201daebea", "buy"],
  ["c62e1552b4d9e870", "buy"],
  ["c2ab1c46684d5b2f", "buy"],
  ["b817ee6167c5d33d", "buy"],
  ["33e685a4017f83ad", "sell"],
  ["5df6823ce7e940b2", "sell"],
]);
// Pool administration and liquidity instructions from the published PumpSwap IDL.
const nonSwapInstructions = new Set([
  "2d3da597680031bd", // admin_cto_pool
  "e992d18ecf6840bc", // create_pool
  "f223c68952e1f2b6", // deposit
  "ea66c2cb96483ee5", // extend_account
  "8ce9215e845ac28f", // init_boost
  "d0089f044aaf103a", // migrate_pool_coin_creator
  "e3954c2a8227eacd", // set_boost_authority
  "d295802dbc3a4eaf", // set_coin_creator
  "75a1a04adf897663", // toggle_boost
  "b712469c946da122", // withdraw
]);
const signatureLimit = 16;
const transactionLimit = 8;

function keyBytes(key) {
  if (typeof key !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)) throw new Error("invalid_solana_key");
  let number = 0n;
  for (const char of key) number = number * 58n + BigInt(base58.indexOf(char));
  const leadingZeros = key.match(/^1*/)[0].length;
  const bytes = new Uint8Array(32);
  let position = bytes.length;
  while (number > 0n && position > 0) {
    bytes[--position] = Number(number & 255n);
    number >>= 8n;
  }
  if (number !== 0n || position !== leadingZeros) throw new Error("invalid_solana_key");
  return bytes;
}

function prefix(bytes, expected, offset = 0) {
  return expected.every((value, index) => value === bytes[index + offset]);
}

function accountBytes(account, owner, minLength) {
  if (account?.owner !== owner || account.executable !== false || account.data?.[1] !== "base64" ||
      typeof account.data[0] !== "string" || account.data[0].length > 8192) throw new Error("invalid_solana_account");
  const bytes = Uint8Array.from(atob(account.data[0]), char => char.charCodeAt(0));
  if (bytes.length < minLength) throw new Error("invalid_solana_account");
  return bytes;
}

function vaultAmount(account, mint, pool) {
  const bytes = accountBytes(account, splTokenProgram, 165);
  if (!prefix(bytes, keyBytes(mint)) || !prefix(bytes, keyBytes(pool), 32)) throw new Error("unverified_pool_vault");
  return new DataView(bytes.buffer).getBigUint64(64, true);
}

// PumpSwap appends a signed i128 quote-reserve adjustment after the legacy Pool fields.
export function pumpSwapVirtualQuote(pool) {
  const offset = 245;
  if (pool.length < offset + 16) return 0n;
  const view = new DataView(pool.buffer, pool.byteOffset, pool.byteLength);
  return (view.getBigInt64(offset + 8, true) << 64n) + view.getBigUint64(offset, true);
}

export function readMetaplexIdentity(account, mint) {
  const bytes = accountBytes(account, metadataProgram, 77);
  if (bytes[0] !== 4 || !prefix(bytes, keyBytes(mint), 33)) throw new Error("unverified_token_metadata");
  const view = new DataView(bytes.buffer);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let offset = 65;
  function field(max) {
    if (offset + 4 > bytes.length) throw new Error("invalid_token_metadata");
    const length = view.getUint32(offset, true);
    offset += 4;
    if (length > max || offset + length > bytes.length) throw new Error("invalid_token_metadata");
    const result = tokenMetadataText(decoder.decode(bytes.subarray(offset, offset + length)), max);
    offset += length;
    return result;
  }
  return { name: field(96), symbol: field(32), metadataUri: field(256) };
}

function decodeSwapEvent(line, poolBytes) {
  const data = line.slice("Program data: ".length);
  if (data.length > 4096 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  return decodeSwapEventBytes(Uint8Array.from(atob(data), char => char.charCodeAt(0)), poolBytes);
}

function decodeSwapEventBytes(bytes, poolBytes) {
  if (!prefix(bytes, poolBytes, 120)) return null;
  const direction = prefix(bytes, buyPrefix) ? "buy" : prefix(bytes, sellPrefix) ? "sell" : null;
  if (!direction) return null;
  const words = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { direction, base: words.getBigUint64(16, true), quote: words.getBigUint64(64, true) };
}

function decodePumpSwapCpi(receipt, market, poolBytes) {
  const outer = receipt.transaction.message?.instructions;
  const inner = receipt.meta.innerInstructions;
  function unavailable() {
    throw new Error("tape_receipt_logs_unavailable");
  }
  if (!Array.isArray(outer) || !Array.isArray(inner)) return unavailable();
  const groups = new Map();
  for (const group of inner) {
    if (!Number.isInteger(group.index) || group.index < 0 || group.index >= outer.length ||
        groups.has(group.index) || !Array.isArray(group.instructions)) return unavailable();
    groups.set(group.index, group.instructions);
  }

  const found = [];
  const expected = [];
  for (const [index, outerInstruction] of outer.entries()) {
    const stack = [];
    const instructions = [outerInstruction, ...(groups.get(index) ?? [])];
    for (const [position, instruction] of instructions.entries()) {
      const depth = position === 0 ? 1 : instruction?.stackHeight;
      if (!instruction?.programId || !Number.isInteger(depth) || depth < 1 || depth > stack.length + 1 ||
          (position > 0 && depth === 1)) return unavailable();
      stack.length = depth;
      stack[depth - 1] = null;
      if (instruction.programId !== market.program) continue;
      if (!Array.isArray(instruction.accounts) || typeof instruction.data !== "string" ||
          !/^[1-9A-HJ-NP-Za-km-z]{1,4096}$/.test(instruction.data)) return unavailable();
      const bytes = bs58.decode(instruction.data);
      if (prefix(bytes, cpiEventPrefix)) {
        const swap = decodeSwapEventBytes(bytes.subarray(8), poolBytes);
        if (!swap) continue;
        const parent = stack[depth - 2];
        if (!parent || (parent.direction && (parent.events || parent.direction !== swap.direction))) return unavailable();
        parent.events++;
        found.push(swap);
        continue;
      }
      if (!instruction.accounts.includes(market.pool)) continue;
      const opcode = Array.from(bytes.subarray(0, 8), byte => byte.toString(16).padStart(2, "0")).join("");
      if (nonSwapInstructions.has(opcode)) continue;
      const direction = swapInstructions.get(opcode);
      if (opcode !== multiHopInstruction && (!direction || instruction.accounts[0] !== market.pool)) return unavailable();
      const invocation = { direction, events: 0 };
      expected.push(invocation);
      stack[depth - 1] = invocation;
    }
  }
  return expected.every(invocation => invocation.events > 0) ? found : unavailable();
}

export function decodePumpSwapTrades(receipt, witness, market, baseDecimals, strict = false) {
  function invalid() {
    if (strict) throw new Error("tape_unverified_receipt");
    return [];
  }
  if (!receipt || receipt.meta?.err !== null || receipt.slot !== witness.slot || !Number.isSafeInteger(receipt.blockTime) ||
      receipt.blockTime !== witness.blockTime || receipt.transaction?.signatures?.[0] !== witness.signature) return invalid();
  const logs = receipt.meta.logMessages;
  const poolBytes = keyBytes(market.pool);
  const transaction = witness.signature;
  function markSwap(swap, order) {
    return swapMark({ ...swap, baseDecimals, quoteDecimals: 9,
      id: [market.chain, transaction, order].join(":"), transaction, position: receipt.slot,
      at: receipt.blockTime * 1000, sourceUrl: market.explorer + "/tx/" + transaction,
    });
  }
  if (strict && (!Array.isArray(logs) || logs.includes("Log truncated"))) {
    return decodePumpSwapCpi(receipt, market, poolBytes).map((swap, order) => {
      const mark = markSwap(swap, order);
      return mark ?? invalid();
    });
  }
  if (!Array.isArray(logs)) return [];
  const stack = [];
  const swaps = [];
  for (const [lineIndex, line] of logs.entries()) {
    if (typeof line !== "string") return invalid();
    const invoked = /^Program (\w+) invoke \[(\d+)\]$/.exec(line);
    if (invoked) {
      const depth = Number(invoked[2]);
      if (depth !== stack.length + 1) return invalid();
      stack.push(invoked[1]);
      continue;
    }
    const returned = /^Program (\w+) (?:success|failed:.*)$/.exec(line);
    if (returned) {
      if (stack.pop() !== returned[1]) return invalid();
      continue;
    }
    if (stack.at(-1) !== market.program || !line.startsWith("Program data: ")) continue;
    const swap = decodeSwapEvent(line, poolBytes);
    if (!swap) continue;
    const mark = markSwap(swap, strict ? swaps.length : lineIndex);
    if (strict && !mark) return invalid();
    if (mark) swaps.push(mark);
  }
  return strict && stack.length ? invalid() : swaps;
}

export async function solanaMarketRpc(endpoint, method, params, fetcher = fetch) {
  const response = await fetcher(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" }, redirect: "manual", signal: AbortSignal.timeout(6500),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok) throw new Error(response.status === 429 ? "rpc_rate_limited" : "rpc_unavailable");
  const reply = await response.json();
  if (reply.id !== 1 || reply.error || !Object.hasOwn(reply, "result")) throw new Error("rpc_incomplete");
  return reply.result;
}

async function sampleSolanaSwaps(market, rpc, slot, decimals, retained) {
  const blank = { basis: "finalized_signatures", fromAt: null, throughAt: null, scanned: null, swaps: [] };
  try {
    const list = await rpc("getSignaturesForAddress", [market.pool, { commitment: "finalized", limit: signatureLimit }]);
    if (!Array.isArray(list)) throw new Error("invalid_signature_page");
    const signatures = [...new Map(list.filter(item => Number.isSafeInteger(item.slot) && item.slot <= slot &&
      Number.isSafeInteger(item.blockTime) && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(item.signature ?? "") &&
      item.confirmationStatus === "finalized").map(item => [item.signature, item])).values()];
    const successful = signatures.filter(item => item.err === null);
    const samples = await Promise.allSettled(successful.slice(0, transactionLimit).reverse().map(async item => {
      const saved = retained.filter(swap => swap.transaction === item.signature &&
        swap.position === item.slot && swap.at === item.blockTime * 1000);
      if (saved.length) return saved;
      const receipt = await rpc("getTransaction", [item.signature, {
        commitment: "finalized", encoding: "jsonParsed", maxSupportedTransactionVersion: 1,
      }]);
      if (!receipt) throw new Error("missing_transaction_receipt");
      return decodePumpSwapTrades(receipt, item, market, decimals);
    }));
    const swaps = samples.flatMap(result => result.status === "fulfilled" ? result.value : [])
      .sort((a, b) => a.position - b.position || a.at - b.at);
    const times = signatures.map(item => item.blockTime * 1000);
    return { ...blank, fromAt: times.length ? Math.min(...times) : null, throughAt: times.length ? Math.max(...times) : null,
      scanned: signatures.length, swaps, reason: samples.some(sample => sample.status === "rejected" && sample.reason?.message === "rpc_rate_limited")
        ? "history_rate_limited" : samples.some(sample => sample.status === "rejected") ? "unresolved_swaps" : "bounded_sample" };
  } catch (error) {
    return { ...blank, reason: error.message === "rpc_rate_limited" ? "history_rate_limited" : "history_unavailable" };
  }
}

export async function readCuratedSolanaMarket(market, rpc = (method, params) => solanaMarketRpc(market.endpoint, method, params), retained = []) {
  const [chain, result] = await Promise.all([
    rpc("getGenesisHash", []), rpc("getMultipleAccounts", [[market.pool, market.token, market.metadata,
      market.baseVault, market.quoteVault, market.quoteToken], { encoding: "base64", commitment: "finalized" }]),
  ]);
  const slot = result?.context?.slot;
  if (chain !== genesis || !Number.isSafeInteger(slot) || !Array.isArray(result?.value) || result.value.length !== 6) {
    throw new Error("invalid_market_chain");
  }
  const [pool, mint, profile, baseVault, quoteVault, quoteMint] = result.value;
  const poolBytes = accountBytes(pool, market.program, 203);
  if (!prefix(poolBytes, poolPrefix) || !prefix(poolBytes, keyBytes(market.token), 43) ||
      !prefix(poolBytes, keyBytes(market.quoteToken), 75) || !prefix(poolBytes, keyBytes(market.baseVault), 139) ||
      !prefix(poolBytes, keyBytes(market.quoteVault), 171)) throw new Error("unverified_market_pool");
  const mintBytes = accountBytes(mint, splTokenProgram, 82);
  const decimals = mintBytes[44];
  const quoteMintBytes = accountBytes(quoteMint, splTokenProgram, 82);
  if (decimals > 36 || mintBytes[45] !== 1 || quoteMintBytes[44] !== 9 || quoteMintBytes[45] !== 1) throw new Error("invalid_pool_mint");
  const base = vaultAmount(baseVault, market.token, market.pool);
  const quote = vaultAmount(quoteVault, market.quoteToken, market.pool);
  const adjustment = pumpSwapVirtualQuote(poolBytes);
  const effectiveQuote = quote + adjustment;
  const poolPrice = effectiveQuote <= 2n ** 64n - 1n ? nativeRatio(effectiveQuote, base, 9, decimals) : null;
  let profileFields = null;
  if (profile) {
    try { profileFields = readMetaplexIdentity(profile, market.token); }
    catch { /* An unavailable identity does not invalidate the verified pool or mint. */ }
  }
  const [seconds, history] = await Promise.all([rpc("getBlockTime", [slot]), sampleSolanaSwaps(market, rpc, slot, decimals, retained)]);
  const at = seconds * 1000;
  if (!Number.isSafeInteger(seconds) || at <= 0 || at > Date.now() + 30_000) throw new Error("invalid_slot_time");
  const mark = history.swaps.at(-1);
  const account = profileFields ? market.metadata : market.token;
  return {
    identity: { ...(profileFields ?? { name: null, symbol: null, metadataUri: null }),
      decimals, totalSupplyRaw: new DataView(mintBytes.buffer).getBigUint64(36, true).toString(),
      basis: profileFields ? "metaplex" : "spl_mint", account, sourceUrl: market.explorer + "/address/" + account },
    anchor: { position: slot, kind: "slot", hash: null, at, finality: "finalized" },
    quoteDecimals: 9, balanceBasis: "pool_vaults", baseRaw: base.toString(), quoteRaw: quote.toString(),
    quoteAdjustmentRaw: adjustment.toString(),
    price: poolPrice !== null ? { value: poolPrice, at, basis: "effective_pool_reserves" }
      : mark ? { value: mark.price, at: mark.at, basis: "last_sampled_swap" } : null, history,
  };
}
