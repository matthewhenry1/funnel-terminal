import { tendiesRpcUrl } from "../market/tendies.js";

export const robinhoodChainId = 4663;
export const robinhoodChain = "Robinhood Chain";
export const explorer = "https://robinhoodchain.blockscout.com";
export const ponsV3 = {
  version: "pons-v3",
  emitter: "0x134216de473810945cd63d6c874e7a5c42e64ced",
  topic: "0x842c5bda411a0e2bd89d5c6ff6127908991b5ace838b8ffea29341800846f331",
  sourceUrl: "https://docs.ponsfamily.com/v3/events",
};
export const ponsV2 = {
  version: "pons-v2",
  emitter: "0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e",
  startBlock: 26_841_846,
  topic: "0x8d4aad4953d0ca700d468f3753aa14432d1b35b43ec6409f051fb6aa43a89607",
  sourceUrl: "https://docs.ponsfamily.com/developers/events",
};
const manager = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
const hookTopic = "0x85233385d7c2d337976a76494ae7c60c53442ad0843d53bbbcbe028bdc35c851";
const initialize = "0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438";
const zero = "0x" + "0".repeat(40);
const isHash = value => typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
const address = word => /^0x0{24}[0-9a-f]{40}$/i.test(word ?? "") ? "0x" + word.slice(-40).toLowerCase() : null;
const word = (data, index) => "0x" + data.slice(2 + 64 * index, 66 + 64 * index);

export const blockTag = value => "0x" + value.toString(16);
export function quantity(value) {
  return typeof value === "string" && /^0x[0-9a-f]{1,13}$/i.test(value) ? Number(value) : NaN;
}

export function parseBlock(value) {
  const number = quantity(value?.number);
  const at = quantity(value?.timestamp) * 1000;
  if (!Number.isSafeInteger(number) || !Number.isSafeInteger(at) || at <= 0 ||
      !isHash(value.hash) || !isHash(value.parentHash)) throw new Error("invalid_block");
  return { number, at, hash: value.hash.toLowerCase(), parentHash: value.parentHash.toLowerCase() };
}

export function blockRequest(number) {
  return { method: "eth_getBlockByNumber", params: [typeof number === "number" ? blockTag(number) : number, false] };
}

export async function alphaRpc(requests, fetcher = fetch, endpoint = tendiesRpcUrl) {
  const results = [];
  for (let offset = 0; offset < requests.length; offset += 10) {
    const entries = requests.slice(offset, offset + 10);
    const batch = entries.map(({ method, params }, id) => ({ jsonrpc: "2.0", id, method, params }));
    const response = await fetcher(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json" }, redirect: "manual",
      body: JSON.stringify(batch), signal: AbortSignal.timeout(6500),
    });
    if (!response.ok) throw new Error(response.status === 429 ? "rpc_rate_limited" : "rpc_unavailable");
    const payload = await response.json();
    // The existing Pinax fallback unwraps a one-request batch.
    const rows = batch.length === 1 && !Array.isArray(payload) && payload ? [payload] : payload;
    if (!Array.isArray(rows) || rows.length !== batch.length) throw new Error("rpc_incomplete");
    const replies = new Map(rows.map(row => [row.id, row]));
    for (const { id, method } of batch) {
      const row = replies.get(id);
      if (method === "eth_call" && entries[id].returnRevert && row?.error?.code === 3) {
        results.push({ revertData: row.error.data });
        continue;
      }
      if (row?.error && method === "eth_call" && entries[id].allowFailure) {
        results.push(null);
        continue;
      }
      if (!row || row.error || !Object.hasOwn(row, "result")) {
        throw new Error(method === "eth_getLogs" ? "log_window_failed" : "rpc_incomplete");
      }
      results.push(row.result);
    }
  }
  return results;
}

function resolvePool(token, quote, receiptLogs) {
  const hooks = receiptLogs.filter(log => log.address?.toLowerCase() === ponsV3.emitter &&
    log.topics?.[0] === hookTopic && address(log.topics[1]) === token).map(log => address(log.topics[2]));
  if (hooks.length !== 1 || !hooks[0] || hooks[0] === zero) return null;
  const [currency0, currency1] = [token, quote].sort();
  const pools = receiptLogs.filter(log => log.address?.toLowerCase() === manager &&
    log.topics?.[0] === initialize && isHash(log.topics[1]) &&
    address(log.topics[2]) === currency0 && address(log.topics[3]) === currency1 &&
    /^0x[0-9a-f]{320}$/i.test(log.data ?? "") && address(word(log.data, 2)) === hooks[0]);
  return pools.length === 1 ? { manager, id: pools[0].topics[1].toLowerCase(), hook: hooks[0] } : null;
}

export function decodeLaunch(log, block, receiptLogs = []) {
  const venue = [ponsV3, ponsV2].find(entry => log.address?.toLowerCase() === entry.emitter && log.topics?.[0] === entry.topic);
  if (!venue || log.removed || log.topics.length !== 4 || block.number !== quantity(log.blockNumber) ||
      block.hash !== log.blockHash?.toLowerCase() || !isHash(log.transactionHash) ||
      !/^0x[0-9a-f]{192}$/i.test(log.data ?? "")) return null;
  const logIndex = quantity(log.logIndex);
  const transactionIndex = quantity(log.transactionIndex);
  const direct = venue === ponsV3;
  const token = address(log.topics[1]);
  const deployer = address(log.topics[direct ? 2 : 3]);
  const quoteAddress = address(direct ? log.topics[3] : word(log.data, 0));
  const curve = direct ? null : address(log.topics[2]);
  if (!token || token === zero || !deployer || !quoteAddress || (!direct && (!curve || curve === zero)) ||
      !Number.isSafeInteger(logIndex) || !Number.isSafeInteger(transactionIndex)) return null;
  const transaction = log.transactionHash.toLowerCase();
  return {
    id: robinhoodChainId + ":" + token, contract: token, protocol: venue.version, emitter: venue.emitter,
    deployer, quoteAddress, curve, pool: direct ? resolvePool(token, quoteAddress, receiptLogs) : null,
    launchedAt: block.at, block: block.number, blockHash: block.hash, transaction, transactionIndex, logIndex,
    evidenceId: [robinhoodChainId, block.hash, transaction, logIndex].join(":"),
    sourceUrl: explorer + "/tx/" + transaction, finality: "finalized",
  };
}
