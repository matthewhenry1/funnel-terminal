import { alphaRpc, blockRequest, blockTag, parseBlock, quantity } from "./robinhood-launches.js";
import { decodeErc20Identity, erc20IdentitySelectors } from "./robinhood-research.js";
import { nativeRatio, swapMark } from "./curated-market-values.js";

const swapTopics = {
  2: "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822",
  3: "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
};
const tradeLimit = 10;
const hash = value => typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);

function words(value, count) {
  if (typeof value !== "string" || value.length !== 2 + count * 64 || !/^0x[0-9a-f]+$/i.test(value)) {
    throw new Error("invalid_pool_state");
  }
  return value.slice(2).match(/.{64}/g).map(word => BigInt("0x" + word));
}

function readAddress(value) {
  if (typeof value !== "string" || !/^0x0{24}[0-9a-f]{40}$/i.test(value)) throw new Error("invalid_pool_address");
  return "0x" + value.slice(-40).toLowerCase();
}

const addressWord = address => address.slice(2).padStart(64, "0");

export function decodeEvmSwap(log, market, block, baseFirst, baseDecimals, quoteDecimals) {
  const n = market.version;
  const isV2 = n === 2;
  const terms = isV2 ? 4 : 5;
  const data = log?.data;
  const logIndex = quantity(log?.logIndex);
  if (log?.removed !== false || log.address?.toLowerCase() !== market.pool || log.topics?.[0] !== swapTopics[n] ||
      !block || block.number !== quantity(log.blockNumber) || block.hash !== log.blockHash?.toLowerCase() ||
      !hash(log.transactionHash) || !Number.isSafeInteger(logIndex) || typeof data !== "string" ||
      data.length !== 2 + terms * 64 || !/^0x[0-9a-f]+$/i.test(data)) return null;
  const [x, y, outX, outY] = words(data, terms);
  const deltaX = isV2 ? x - outX : BigInt.asIntN(256, x);
  const deltaY = isV2 ? y - outY : BigInt.asIntN(256, y);
  const [base, quote] = baseFirst ? [deltaX, deltaY] : [deltaY, deltaX];
  if (!base || !quote || (base < 0n) === (quote < 0n)) return null;
  const transaction = log.transactionHash.toLowerCase();
  return swapMark({
    base: base < 0n ? -base : base, quote: quote < 0n ? -quote : quote, baseDecimals, quoteDecimals,
    id: [market.chain, block.hash, transaction, logIndex].join(":"), transaction, position: block.number,
    at: block.at, direction: base < 0n ? "buy" : "sell", sourceUrl: market.explorer + "/tx/" + transaction,
  });
}

async function sampleEvmSwaps(market, rpc, anchor, baseFirst, baseDecimals, quoteDecimals) {
  try {
    const from = Math.max(0, anchor.number - market.lookback + 1);
    const [logs, start] = await rpc([{
      method: "eth_getLogs",
      params: [{ address: market.pool, topics: [swapTopics[market.version]], fromBlock: blockTag(from), toBlock: blockTag(anchor.number) }],
    }, blockRequest(from)]);
    const first = parseBlock(start);
    if (first.number !== from || first.at > anchor.at || !Array.isArray(logs)) throw new Error("invalid_log_window");
    const recent = logs.filter(log => {
      const block = quantity(log?.blockNumber);
      return Number.isSafeInteger(block) && block >= from && block <= anchor.number;
    }).sort((a, b) => quantity(a.blockNumber) - quantity(b.blockNumber) || quantity(a.logIndex) - quantity(b.logIndex)).slice(-tradeLimit);
    const positions = [...new Set(recent.map(log => quantity(log.blockNumber)))];
    const blocks = new Map((await rpc(positions.map(blockRequest))).map(parseBlock).map(block => [block.number, block]));
    const swaps = new Map();
    for (const log of recent) {
      const trade = decodeEvmSwap(log, market, blocks.get(quantity(log.blockNumber)), baseFirst, baseDecimals, quoteDecimals);
      if (trade) swaps.set(trade.id, trade);
    }
    return { basis: "finalized_logs", fromAt: first.at, throughAt: anchor.at, scanned: logs.length,
      swaps: [...swaps.values()], reason: logs.length > tradeLimit ? "bounded_sample" : swaps.size !== logs.length ? "unresolved_swaps" : null };
  } catch (error) {
    return { basis: "finalized_logs", fromAt: null, throughAt: null, scanned: null, swaps: [],
      reason: error.message === "rpc_rate_limited" ? "history_rate_limited" : "history_unavailable" };
  }
}

export async function readCuratedEvmMarket(market, rpc = requests => alphaRpc(requests, fetch, market.endpoint)) {
  const [chainId, head] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest("finalized")]);
  const anchor = parseBlock(head);
  if (quantity(chainId) !== market.chainId || anchor.at > Date.now() + 30_000) throw new Error("invalid_market_chain");
  const tag = { blockHash: anchor.hash, requireCanonical: true };
  const call = (to, data) => ({ method: "eth_call", params: [{ to, data }, tag], allowFailure: true });
  const isV2 = market.version === 2;
  const balance = "0x70a08231" + addressWord(market.pool);
  const poolCalls = isV2 ? [call(market.pool, "0x0902f1ac")] : [call(market.pool, "0x3850c7bd"),
    call(market.token, balance), call(market.quoteToken, balance), call(market.pool, "0xddca3f43")];
  const [token0, token1, rawFactory, quotePrecision, ...fields] = await rpc([
    call(market.pool, "0x0dfe1681"), call(market.pool, "0xd21220a7"), call(market.pool, "0xc45a0155"),
    call(market.quoteToken, "0x313ce567"), ...erc20IdentitySelectors.map(selector => call(market.token, selector)), ...poolCalls,
  ]);
  const baseFirst = readAddress(token0) === market.token;
  const pair = baseFirst ? [market.token, market.quoteToken] : [market.quoteToken, market.token];
  if (readAddress(token0) !== pair[0] || readAddress(token1) !== pair[1] || readAddress(rawFactory) !== market.factory) {
    throw new Error("unverified_market_pool");
  }
  const identity = decodeErc20Identity(fields.slice(0, erc20IdentitySelectors.length));
  const [precision] = words(quotePrecision, 1);
  const quoteDecimals = Number(precision);
  if (identity.decimals == null || precision > 36n) throw new Error("pool_precision_unavailable");
  const [state, baseBalance, quoteBalance, fee] = fields.slice(erc20IdentitySelectors.length);
  const checkPool = isV2 ? "0xe6a43905" : "0x1698ee82";
  const feeWord = isV2 ? "" : words(fee, 1)[0].toString(16).padStart(64, "0");
  const [factoryPool] = await rpc([call(market.factory, checkPool + pair.map(addressWord).join("") + feeWord)]);
  if (readAddress(factoryPool) !== market.pool) throw new Error("unverified_market_pool");

  let base, quote, price;
  if (isV2) {
    const [x, y] = words(state, 3);
    [base, quote] = baseFirst ? [x, y] : [y, x];
    price = nativeRatio(quote, base, quoteDecimals, identity.decimals);
  } else {
    [base] = words(baseBalance, 1);
    [quote] = words(quoteBalance, 1);
    const [sqrt] = words(state, 7);
    const ratio = Number(sqrt) / 2 ** 96;
    const mark = (baseFirst ? ratio ** 2 : 1 / ratio ** 2) * 10 ** (identity.decimals - quoteDecimals);
    price = sqrt > 0n && sqrt < 2n ** 160n && Number.isFinite(mark) && mark > 0 ? mark : null;
  }
  const history = await sampleEvmSwaps(market, rpc, anchor, baseFirst, identity.decimals, quoteDecimals);
  const [canonical] = await rpc([blockRequest(anchor.number)]);
  if (parseBlock(canonical).hash !== anchor.hash) throw new Error("unverified_market_anchor");
  return {
    identity: { ...identity, basis: "erc20", account: market.token, metadataUri: null,
      sourceUrl: market.explorer + "/address/" + market.token },
    anchor: { position: anchor.number, kind: "block", hash: anchor.hash, at: anchor.at, finality: "finalized" },
    quoteDecimals, balanceBasis: isV2 ? "pool_reserves" : "pool_balances", baseRaw: base.toString(), quoteRaw: quote.toString(), quoteAdjustmentRaw: null,
    price: price === null ? null : { value: price, basis: "pool_state", at: anchor.at }, history,
  };
}

// Archive reads select blocks near a wall-clock cutoff, then use their actual
// finalized timestamps and pool state. A block estimate never enters the output.
export async function backfillPoolPrices(market, snapshot) {
  const rpc = requests => alphaRpc(requests, fetch, market.endpoint);
  const { anchor, identity, quoteDecimals, source } = snapshot;
  const hour = 3_600_000;
  const targets = [1, 6, 24, 168].map(hours => anchor.at - hours * hour);
  const spacing = market.chainId === 1 ? 12_000 : 120;
  const [chain, head] = await rpc([{ method: "eth_chainId", params: [] }, blockRequest(anchor.position)]);
  if (quantity(chain) !== market.chainId || parseBlock(head).hash !== anchor.hash) return { points: [], volume: null };
  const position = (at, basis) => Math.max(1, Math.min(anchor.position - 1, anchor.position - Math.round((anchor.at - at) / basis)));
  const load = async numbers => (await rpc(numbers.map(blockRequest))).map(parseBlock);
  let blocks = await load(targets.map(at => position(at, spacing)));
  for (let pass = 0; pass < 2 && blocks.some((block, index) => Math.abs(block.at - targets[index]) > 90_000); pass++) {
    blocks = await load(blocks.map((block, index) => {
      const rate = (anchor.at - block.at) / (anchor.position - block.number);
      return Math.abs(block.at - targets[index]) <= 90_000 || !(rate > 0) ? block.number : position(targets[index], rate);
    }));
  }
  const valid = blocks.filter((block, index) => Math.abs(block.at - targets[index]) <= 3 * 60_000);
  const isV2 = market.version === 2;
  const results = await rpc(valid.map(block => ({
    method: "eth_call", allowFailure: true,
    params: [{ to: market.pool, data: isV2 ? "0x0902f1ac" : "0x3850c7bd" }, { blockHash: block.hash, requireCanonical: true }],
  })));
  const baseFirst = market.token < market.quoteToken;
  const points = valid.flatMap((block, index) => {
    try {
      const [x, y] = words(results[index], isV2 ? 3 : 7);
      const ratio = Number(x) / 2 ** 96;
      const value = isV2 ? nativeRatio(baseFirst ? y : x, baseFirst ? x : y, quoteDecimals, identity.decimals) :
        (baseFirst ? ratio ** 2 : 1 / ratio ** 2) * 10 ** (identity.decimals - quoteDecimals);
      return value !== null && Number.isFinite(value) && value > 0 ? [{
        at: block.at, value, position: block.number, hash: block.hash, source, sourceUrl: market.explorer + "/block/" + block.number,
      }] : [];
    } catch {
      return [];
    }
  });
  const cutoff = blocks[2];
  let volume = null;
  if (Math.abs(cutoff.at - targets[2]) <= 3 * 60_000) {
    try {
      const span = market.chainId === 1 ? 3000 : 360_000;
      const windows = [];
      for (let from = cutoff.number + 1; from <= anchor.position; from += span) {
        if (windows.length >= 6) throw new Error("volume_window_too_large");
        windows.push([from, Math.min(from + span - 1, anchor.position)]);
      }
      const logs = await rpc(windows.map(([from, to]) => ({ method: "eth_getLogs", params: [{
        address: market.pool, topics: [swapTopics[market.version]], fromBlock: blockTag(from), toBlock: blockTag(to),
      }] })));
      const actions = new Set();
      let raw = 0n;
      for (const [index, rows] of logs.entries()) {
        if (!Array.isArray(rows) || rows.length >= 1000) throw new Error("incomplete_volume_logs");
        const [from, to] = windows[index];
        for (const log of rows) {
          const id = log.transactionHash + ":" + log.logIndex;
          const block = quantity(log.blockNumber);
          if (log.removed !== false || log.address?.toLowerCase() !== market.pool || log.topics?.[0] !== swapTopics[market.version] ||
              !hash(log.blockHash) || !hash(log.transactionHash) || !Number.isSafeInteger(quantity(log.logIndex)) ||
              !Number.isSafeInteger(block) || block < from || block > to || actions.has(id)) throw new Error("invalid_volume_log");
          actions.add(id);
          const [x, y, outX, outY] = words(log.data, isV2 ? 4 : 5);
          const deltaX = isV2 ? x - outX : BigInt.asIntN(256, x);
          const deltaY = isV2 ? y - outY : BigInt.asIntN(256, y);
          const [base, quote] = baseFirst ? [deltaX, deltaY] : [deltaY, deltaX];
          if (!base || !quote || (base < 0n) === (quote < 0n)) continue;
          raw += quote < 0n ? -quote : quote;
        }
      }
      const [prior, current] = await load([cutoff.number, anchor.position]);
      if (prior.hash === cutoff.hash && current.hash === anchor.hash) {
        volume = { raw: raw.toString(), from: cutoff.at, to: anchor.at, source, transactions: actions.size };
      }
    } catch {
      // An incomplete response is never labeled as 24-hour volume.
    }
  }
  return { points, volume };
}
