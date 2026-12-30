import { alphaRpc, quantity } from "../../onchain/robinhood-launches.js";
import { erc20Transfer } from "../../onchain/robinhood-activity.js";
import { hyperliquidInfo } from "../../market/hyperliquid-perpetuals.js";
import { batchSchema, day, lanes, networks, providers, walletId } from "./contract.js";

export const emptyBatch = () => ({ traders: [], performance: [], positions: [], activity: [], flows: [] });
const hlExplorer = "https://app.hyperliquid.xyz/explorer";
const rhExplorer = "https://robinhoodchain.blockscout.com";
const evmHash = /^0x[0-9a-f]{64}$/i;
const minute = 60_000;
const discoveryWallets = [
  "0x7fdafde5cfb5465924316eced2d3715494c517d1",
  "0xfe7ce058edc7cfcde9ef8262ba51f8d4796ab7ae",
];

export function traderLaneEnabled(env, lane) {
  const [source] = lanes[lane];
  if (source === "hyperliquid") return env.TRADER_HYPERLIQUID !== "0";
  if (source === "dextrading") return env.TRADER_DEXTRADING === "1";
  if (source === "solanatracker") return env.TRADER_SOLANA_TRACKER === "1" && !!env.SOLANA_TRACKER_API_KEY?.trim();
  return env.TRADER_CABALSPY === "1" && !!env.CABALSPY_API_KEY?.trim() && env.CABALSPY_API_KEY.trim() !== "demo";
}

export function number(value) {
  return (typeof value === "number" || (typeof value === "string" && value.trim())) && Number.isFinite(Number(value))
    ? Number(value) : null;
}
const nonnegative = value => number(value) >= 0 ? number(value) : null;
const count = value => Number.isSafeInteger(number(value)) ? nonnegative(value) : null;
const percent = value => number(value) >= 0 && number(value) <= 100 ? number(value) : null;
const iso = value => typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const text = (value, size = 80) => typeof value === "string" ? value.trim().slice(0, size) : "";
const list = value => Array.isArray(value) ? value : invalid();
const invalid = () => { throw new ProviderError("unexpected_payload"); };

class ProviderError extends Error {
  constructor(reason, retryMs = 0) {
    super(reason);
    this.reason = reason;
    this.retryMs = retryMs;
  }
}

function rateReset(value) {
  const seconds = number(value);
  return seconds !== null ? seconds * 1000 : (iso(value) ?? 0) - Date.now();
}

async function boundedJson(fetcher, url, options = {}) {
  const response = await fetcher(url, { ...options, redirect: "manual", signal: AbortSignal.timeout(8000) });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 429) throw new ProviderError("quota_exhausted", Math.max(6 * 60 * minute, rateReset(response.headers.get("Retry-After"))));
    if ([401, 403].includes(response.status)) throw new ProviderError("access_denied", day);
    throw new ProviderError(response.status === 404 ? "not_found" : "provider_unavailable");
  }
  const stream = response.body?.getReader();
  if (!stream) return invalid();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const { value, done } = await stream.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2 * 1024 * 1024) throw new ProviderError("response_too_large");
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    await stream.cancel().catch(() => {});
  }
  body += decoder.decode();
  if (response.headers.get("Content-Type")?.includes("text/event-stream")) {
    body = body.split(/\r?\n\r?\n/).map(event => event.split(/\r?\n/).filter(line => line.startsWith("data:"))
      .map(line => line.slice(5).trimStart()).join("\n")).filter(Boolean).at(-1) ?? "";
  }
  return JSON.parse(body);
}

export async function dexTool(name, args, fetcher = fetch) {
  const payload = await boundedJson(fetcher, "https://dextrading.com/api/mcp", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-03-26" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  if (payload.id !== 1 || payload.error || payload.result?.isError || !payload.result) return invalid();
  return payload.result.structuredContent ?? JSON.parse(payload.result.content?.find(item => item.type === "text")?.text ?? "");
}

function observed(source, retrievedAt, coverage, observedAt = null, sourceUrl = providers[source].url) {
  return { source, sourceUrl, coverage, observedAt, retrievedAt, freshness: "delayed" };
}

function identity(network, address, evidence, labels = [], typicalHoldMinutes = null) {
  const id = walletId(network, address);
  return id ? { ...evidence, id, network, address: id.split(":")[1], labels: [...new Set(labels.filter(Boolean))].slice(0, 8), typicalHoldMinutes } : null;
}

function pnl(evidence, traderId, timeframe, basis, value, values = {}) {
  return { ...evidence, traderId, timeframe, basis, pnl: value, market: null, unit: "USD", roiPct: null,
    winRatePct: null, tradeCount: null, ...values };
}

function dexPerformance(evidence, id, row, timeframe) {
  return pnl(evidence, id, timeframe, "realized", number(row.profitTakenUsd),
    { roiPct: number(row.roiPct), winRatePct: percent(row.winRatePct), tradeCount: count(row.trades) });
}

function dexRollups(payload, network, now) {
  if (payload.chain !== networks[network] || payload.period !== "24 hours") return invalid();
  const evidence = observed("dextrading", now, "Provider-selected tracked wallets and reported USD buy/sell totals",
    iso(payload.asOf), "https://dextrading.com/smart-money-buying/" + network);
  return list(payload.coins).slice(0, 6).flatMap(row => {
    const assetId = walletId(network, row.address);
    return assetId ? [{ ...evidence, assetId, symbol: text(row.coin) || assetId, timeframe: "24h", basis: "provider_rollup",
      walletIds: [...new Set((row.topBuyers ?? []).map(item => walletId(network, item.wallet)).filter(Boolean))].slice(0, 12),
      walletCount: count(row.provenWallets), buyWalletCount: null, sellWalletCount: null,
      bought: nonnegative(row.boughtUsd), sold: nonnegative(row.soldUsd), unit: "USD" }] : [];
  });
}

async function dexTrading(network, now, fetcher) {
  const batch = emptyBatch();
  const tool = (name, args) => dexTool(name, { ...args, chain: network }, fetcher);
  const [board, flows] = await Promise.all([
    tool("find_traders_to_copy", { period: "30d", limit: 5 }),
    tool("smart_money_buying_now", { period: "24h", limit: 6 }),
  ]);
  if (board.chain !== networks[network] || board.period !== "30 days") return invalid();
  for (const row of list(board.traders).slice(0, 5)) {
    const id = walletId(network, row.wallet);
    if (!id || number(row.profitTakenUsd) === null) continue;
    const evidence = observed("dextrading", now, "Filtered ranking sample; profit taken and closed-coin win rate", iso(board.rankedAt),
      "https://dextrading.com/wallet/" + row.wallet + "/" + network);
    batch.traders.push(identity(network, row.wallet, evidence, [text(row.style)]));
    batch.performance.push(dexPerformance(evidence, id, row, "30d"));
  }
  if (board.traders.length && !batch.traders.length) return invalid();
  batch.flows = dexRollups(flows, network, now);
  const [first, second] = batch.traders;
  if (first) {
    const card = await tool("trader_report_card", { wallet: first.address });
    if (walletId(network, card.wallet) !== first.id || card.chain !== networks[network]) return invalid();
    const sourceEvidence = observed("dextrading", now, "Report card; profit taken and closed-coin win rate", null, first.sourceUrl);
    for (const row of list(card.rankings).filter(item => item.chain === networks[network] && item.period === "7 days")) {
      if (number(row.profitTakenUsd) !== null) batch.performance.push(dexPerformance(sourceEvidence, first.id, row, "7d"));
    }
  }
  if (second) {
    const comparison = await tool("compare_traders", { wallets: [first.address, second.address] });
    for (const row of list(comparison.boughtInCommon).slice(0, 4)) {
      // Provider occasionally names a shared holding without a contract. It cannot be joined to a market.
      const assetId = walletId(network, row.address);
      if (!assetId) continue;
      batch.flows.push({ ...observed("dextrading", now, "Provider comparison of two covered wallets; window unspecified"),
        assetId, symbol: text(row.coin) || assetId, timeframe: null, basis: "wallet_comparison",
        walletIds: [first.id, second.id], walletCount: 2, buyWalletCount: 2, sellWalletCount: null, bought: null, sold: null, unit: null });
    }
  }
  return batch;
}

const hlCoin = /^(?:[a-z0-9]+:)?[A-Za-z0-9._-]{1,28}$/;
const hlAsset = coin => "hyperliquid:perp:" + coin;
const hlFillAction = (dir, startingSize) => {
  if (dir === "Long > Short" || dir === "Short > Long") return "flip";
  if (dir === "Open Long" || dir === "Open Short") return startingSize === 0 ? "open" : "increase";
  if (dir === "Close Long" || dir === "Close Short") return "reduce";
  return null;
};

async function hyperliquid(now, fetcher, env) {
  const batch = emptyBatch();
  const wallets = [...new Set((env.TRADER_HYPERLIQUID_WALLETS || discoveryWallets.join(",")).split(",")
    .map(address => walletId("hyperliquid", address.trim())).filter(Boolean))].slice(0, 2);
  if (!wallets.length) return invalid();
  // Chunk per wallet to stay under the simultaneous connection cap. No leaderboard dump in the Worker.
  for (const id of wallets) {
    const user = id.split(":")[1];
    const info = body => hyperliquidInfo({ ...body, user }, fetcher,
      (request, url, options) => boundedJson(request, url, { ...options, signal: undefined }));
    const [portfolio, native, xyz, fills] = await Promise.all([
      info({ type: "portfolio" }), info({ type: "clearinghouseState" }), info({ type: "clearinghouseState", dex: "xyz" }),
      info({ type: "userFillsByTime", startTime: now - day, endTime: now }),
    ]);
    const evidence = observed("hyperliquid", now, "Leaderboard-discovered watchlist; native portfolio PnL",
      null, hlExplorer + "/address/" + user);
    batch.traders.push(identity("hyperliquid", user, evidence));
    for (const [name, timeframe] of [["day", "24h"], ["week", "7d"], ["month", "30d"], ["allTime", "lifetime"]]) {
      const point = list(portfolio).find(item => item[0] === name)?.[1]?.pnlHistory?.at(-1);
      if (count(point?.[0]) && number(point?.[1]) !== null) {
        batch.performance.push(pnl({ ...evidence, observedAt: point[0] }, id, timeframe, "account_pnl", number(point[1]), { unit: "USDC" }));
      }
    }
    for (const snapshot of [native, xyz]) {
      for (const { position: row } of list(snapshot.assetPositions).slice(0, 7)) {
        const size = number(row.szi);
        if (!hlCoin.test(row.coin ?? "") || !size) continue;
        batch.positions.push({ ...evidence, observedAt: count(snapshot.time),
          coverage: "Current perpetual positions, first seven per venue (native and trade[XYZ])", traderId: id,
          assetId: hlAsset(row.coin), symbol: row.coin, status: "open", side: size < 0 ? "short" : "long", quantity: Math.abs(size),
          exposure: nonnegative(row.positionValue), unit: "USDC", entryPrice: nonnegative(row.entryPx), holdMinutes: null });
      }
    }
    const marketRows = new Map();
    const usedFills = new Set();
    const sample = list(fills).slice(0, 2000).sort((a, b) => b.time - a.time || b.tid - a.tid);
    for (const row of sample) {
      const starting = number(row.startPosition), size = number(row.sz), price = number(row.px);
      const side = row.side === "B" ? "buy" : row.side === "A" ? "sell" : null;
      const mode = hlFillAction(row.dir, starting);
      if (!mode || starting === null || !side || !hlCoin.test(row.coin ?? "") || !(size > 0 && price > 0) ||
          !count(row.tid) || !count(row.time) || row.time > now || row.time < now - day || usedFills.has(row.tid)) continue;
      usedFills.add(row.tid);
      const action = mode === "reduce" && size === Math.abs(starting) ? "close" : mode;
      const assetId = hlAsset(row.coin);
      let market = marketRows.get(assetId);
      if (!market) marketRows.set(assetId, market = { events: [], pnl: 0, closes: 0, latest: row.time });
      if (["reduce", "close", "flip"].includes(action) && number(row.closedPnl) !== null) {
        market.pnl += number(row.closedPnl);
        market.closes++;
      }
      const transaction = evmHash.test(row.hash ?? "") && !/^0x0+$/.test(row.hash) ? row.hash.toLowerCase() : null;
      if (market.events.length < 8) market.events.push({ ...evidence, coverage: "Sample of recent native Hyperliquid perpetual fills",
        observedAt: row.time, sourceUrl: transaction ? hlExplorer + "/tx/" + transaction : evidence.sourceUrl,
        id: "hyperliquid:" + user + ":" + row.tid, traderId: id, assetId, symbol: row.coin, action, side, quantity: size,
        value: price * size, unit: "USDC", transaction, receipt: null });
    }
    const selectedMarkets = [...marketRows].sort(([a, x], [b, y]) =>
      Number(priorityMarket(b)) - Number(priorityMarket(a)) || y.latest - x.latest).slice(0, 8);
    for (const [market, row] of selectedMarkets) {
      if (row.closes) batch.performance.push(pnl({ ...evidence, observedAt: row.latest,
        coverage: "Closed PnL on covered perpetual fills in the last 24h, before fees; up to 2,000 returned fills" },
        id, "24h", "fill_closed_pnl", row.pnl, { market, unit: "USDC", tradeCount: row.closes }));
    }
    batch.activity.push(...selectedMarkets.flatMap(([, row]) => row.events).sort((a, b) => b.observedAt - a.observedAt).slice(0, 20));
  }
  if (batch.performance.length === 0) return invalid();
  return batch;
}

const priorityMarket = id => /:(BTC|ETH|SOL|HYPE|DOGE|kPEPE|kSHIB|kBONK|WIF|FARTCOIN|PUMP|POPCAT)$/.test(id);

export async function collectTraderLane(lane, env, now, fetcher = fetch) {
  const [source, network] = lanes[lane];
  if (!traderLaneEnabled(env, lane)) return { state: "disabled", reason: "entitlement_disabled", retryMs: 0 };
  try {
    const collector = { dextrading: () => dexTrading(network, now, fetcher), hyperliquid: () => hyperliquid(now, fetcher, env),
      solanatracker: () => solanaTracker(now, fetcher, env), cabalspy: () => cabalSpy(now, fetcher, env) }[source];
    const result = await collector();
    const retrievedAt = Math.max(now, Date.now());
    for (const values of Object.values(result)) for (const row of values) row.retrievedAt = retrievedAt;
    return { state: "current", retrievedAt, batch: batchSchema.parse(result) };
  } catch (error) {
    return { state: error.reason === "quota_exhausted" ? "quota_exhausted" : "unavailable",
      reason: error.reason ?? "collection_failed", retryMs: error.retryMs ?? 0 };
  }
}

const solanaBase = "https://data.solanatracker.io/v2/pnl";
const minutesFromSeconds = value => nonnegative(value) === null ? null : number(value) / 60;
const solanaIdentity = (info, tags) => [...new Set([
  text(info?.type), ...(Array.isArray(info?.labels) ? info.labels : []).map(label => text(typeof label === "string" ? label : label?.type)),
  ...(Array.isArray(info?.tags) ? info.tags.map(label => text(label)) : []),
  tags?.isArbitrage === true ? "Arbitrage bot" : "",
].filter(Boolean))].slice(0, 8);

async function solanaTracker(now, fetcher, env) {
  const batch = emptyBatch();
  let lastStart = 0;
  const get = async path => {
    const delay = 400 - (Date.now() - lastStart);
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    lastStart = Date.now();
    return boundedJson(fetcher, solanaBase + path, { headers: { "x-api-key": env.SOLANA_TRACKER_API_KEY.trim() } });
  };
  const boardPath = "/leaderboard/top?days=30&sort=realized&direction=desc&limit=5&excludeArbitrage=false&pnlMode=strict";
  const board = await get(boardPath);
  const evidence = observed("solanatracker", now, "Strict realized USD PnL; provider leaderboard, bounded to five wallets",
    null, solanaBase + boardPath);
  for (const row of list(board.traders).slice(0, 5)) {
    const id = walletId("solana", row.wallet);
    if (!id || number(row.period?.realized) === null) continue;
    if (row.pnlAdjustments?.mode && row.pnlAdjustments.mode !== "strict") return invalid();
    const reading = { ...evidence, observedAt: iso(row.updatedAt) };
    batch.traders.push(identity("solana", row.wallet, reading, solanaIdentity(row.identity, row.tags)));
    batch.performance.push(pnl(reading, id, "30d", "realized", number(row.period.realized), {
      roiPct: number(row.period.roi), winRatePct: percent(row.winRate), tradeCount: count(row.counts?.trades) }));
  }
  if (board.traders.length && !batch.traders.length) return invalid();
  const nominated = batch.traders[0];
  if (nominated) {
    const path = "/wallets/" + nominated.address;
    const profile = await get(path + "?pnlMode=strict");
    const summary = profile.summary;
    if (number(summary?.pnl?.realized) === null || (profile.wallet && profile.wallet !== nominated.address)) return invalid();
    nominated.typicalHoldMinutes = minutesFromSeconds(summary.timing?.avgHoldTimeSecs);
    nominated.labels = [...new Set([...nominated.labels, ...solanaIdentity(profile.identity, profile.tags)])].slice(0, 8);
    const walletEvidence = observed("solanatracker", now, "Strict realized USD PnL across covered token trades", iso(profile.updatedAt), solanaBase + path);
    batch.performance.push(pnl(walletEvidence, nominated.id, "lifetime", "realized", number(summary.pnl.realized), {
      winRatePct: percent(profile.analysis?.winRate), tradeCount: count(summary.counts?.trades) }));
    const positionsPath = path + "/positions?sort=value&direction=desc&limit=12&pnlMode=strict";
    const positions = await get(positionsPath);
    for (const row of list(positions.positions).slice(0, 12)) {
      const assetId = walletId("solana", row.token);
      const quantity = nonnegative(row.current?.balance);
      if (!assetId || quantity === null) continue;
      batch.positions.push({ ...walletEvidence, sourceUrl: solanaBase + positionsPath, traderId: nominated.id, assetId,
        coverage: "Top 12 covered token positions by USD value", symbol: text(row.meta?.symbol) || assetId,
        status: quantity > 0 ? "open" : "closed", side: "spot", quantity, exposure: nonnegative(row.current.value),
        unit: "USD", entryPrice: nonnegative(row.current.avgCost), holdMinutes: minutesFromSeconds(row.timing?.holdTimeSecs) });
    }
  }

  const configuredMint = env.TRADER_SOLANA_TRACKER_MINT?.trim();
  const assetId = walletId("solana", configuredMint);
  if (assetId) {
    for (const route of ["traders?sort=realized&direction=desc", "first-buyers?sort=first_trade&direction=asc"]) {
      const path = "/tokens/" + configuredMint + "/" + route + "&limit=5&pnlMode=strict";
      const payload = await get(path);
      const first = route.startsWith("first-buyers");
      const sourceEvidence = observed("solanatracker", now,
        first ? "First five covered buyers of configured mint" : "Strict realized PnL on configured mint; top five traders",
        null, solanaBase + path);
      for (const row of list(payload.traders).slice(0, 5)) {
        const id = walletId("solana", row.wallet);
        if (!id) continue;
        const existing = batch.traders.find(item => item.id === id);
        const labels = [...solanaIdentity(row.identity), ...(first ? ["Early buyer in covered mint sample"] : [])];
        if (existing) existing.labels = [...new Set([...existing.labels, ...labels])].slice(0, 8);
        else batch.traders.push(identity("solana", row.wallet, sourceEvidence, labels));
        const value = number(row.pnl?.token?.realized);
        if (!first && value !== null) batch.performance.push(pnl(sourceEvidence, id, "lifetime", "realized", value, {
          market: assetId, roiPct: number(row.pnl?.token?.roi), tradeCount: count(row.counts?.total) }));
      }
    }
  }
  return batch;
}

const cabalUrl = "https://api.cabalspy.xyz/v1";
const rhTime = value => iso(typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
  ? value.replace(" ", "T") + "Z" : value);

export function robinhoodTransferEvidence(event, receipt, finalized) {
  if (!receipt || receipt.status !== "0x1" || receipt.transactionHash?.toLowerCase() !== event.transaction ||
      !evmHash.test(receipt.blockHash ?? "") || !finalized || !finalized.hash) return null;
  const block = quantity(receipt.blockNumber);
  const head = quantity(finalized.number);
  if (!Number.isSafeInteger(block) || !Number.isSafeInteger(head) || block > head) return null;
  const account = "0x" + event.traderId.split(":")[1].slice(2).padStart(64, "0");
  const contract = event.assetId.split(":")[1];
  const matching = (receipt.logs ?? []).filter(log => log.address?.toLowerCase() === contract &&
    log.topics?.[0]?.toLowerCase() === erc20Transfer && !log.removed &&
    log.topics?.[event.side === "buy" ? 2 : 1]?.toLowerCase() === account &&
    log.topics?.[event.side === "buy" ? 1 : 2]?.toLowerCase() !== account && /^0x0*[1-9a-f][0-9a-f]*$/i.test(log.data ?? ""));
  const logIndex = matching.length === 1 ? quantity(matching[0].logIndex) : null;
  return !Number.isSafeInteger(logIndex) ? null : { block, blockHash: receipt.blockHash.toLowerCase(), logIndex };
}

async function cabalSpy(now, fetcher, env) {
  const batch = emptyBatch();
  const get = async path => {
    const payload = await boundedJson(fetcher, cabalUrl + path, { headers: { Authorization: "Bearer " + env.CABALSPY_API_KEY.trim() } });
    if (payload.success !== true || payload.demo || !payload.data) return invalid();
    return payload;
  };
  const boardPath = "/wallets/leaderboard?blockchain=rh&type=smart&period=30d&limit=10";
  const latestPath = "/transactions/latest?blockchain=rh&type=smart&limit=15";
  const [board, latest] = await Promise.all([get(boardPath), get(latestPath)]);
  if (board.data.blockchain !== "rh" || latest.data.blockchain !== "rh") return invalid();
  const evidence = observed("cabalspy", now, "30-day realized PnL in CabalSpy’s top 10 tracked Robinhood wallets by volume",
    null, cabalUrl + boardPath);
  for (const row of list(board.data.leaderboard).slice(0, 10)) {
    const person = identity("robinhood", row.wallet, evidence,
      [text(row.profile?.wallet_type), text(row.profile?.name)], nonnegative(row.period_stats?.avg_hold_time_minutes));
    if (!person || row.period_stats?.period !== "30d" || number(row.period_stats.realized_pnl_usd) === null) continue;
    batch.traders.push(person);
    batch.performance.push(pnl(evidence, person.id, "30d", "realized", number(row.period_stats.realized_pnl_usd), {
      roiPct: number(row.period_stats.realized_pnl_percentage), tradeCount: count(row.period_stats.total_txn),
      winRatePct: percent(row.period_win_rate_distribution?.win_rate_percentage) }));
  }
  const top = [...batch.performance].sort((a, b) => b.pnl - a.pnl)[0];
  if (top) {
    const person = batch.traders.find(row => row.id === top.traderId);
    const path = "/wallets/holdings?blockchain=rh&address=" + person.address;
    const holdings = await get(path);
    const deployer = await get("/deployers/profile?blockchain=rh&address=" + person.address).catch(error => {
      if (error.reason === "not_found") return null;
      throw error;
    });
    if (deployer?.data.profile?.type === "deployer") person.labels.push("Token deployer" +
      (deployer.data.quality?.tier ? " · " + text(deployer.data.quality.tier) : ""));
    const active = holdings.data.active_holdings;
    if (!active || active.loading || active.stale) return invalid();
    for (const row of list(active.tokens).slice(0, 15)) {
      const assetId = row.token_address === "native" ? "robinhood:native:ETH" : walletId("robinhood", row.token_address);
      if (!assetId) continue;
      const quantity = nonnegative(row.amount_formatted);
      batch.positions.push({ ...observed("cabalspy", now, "First 15 current on-chain holdings",
        count(active.last_updated) ? active.last_updated * 1000 : null, cabalUrl + path), traderId: person.id, assetId,
        symbol: text(row.symbol) || assetId, status: quantity === 0 ? "closed" : "open", side: "spot",
        quantity, exposure: nonnegative(row.value_usd), unit: "USD", entryPrice: null, holdMinutes: null });
    }
  }
  const seen = new Map();
  for (const row of list(latest.data.transactions).slice(0, 15)) {
    const timestamp = rhTime(row.created_at), side = row.transaction_type;
    const person = identity("robinhood", row.profile?.wallet_address,
      observed("cabalspy", now, "Latest tracked Robinhood smart-wallet transactions", timestamp, cabalUrl + latestPath),
      [text(row.profile?.type), text(row.profile?.name)]);
    const assetId = walletId("robinhood", row.mint);
    if (!person || !assetId || !timestamp || timestamp > now || timestamp < now - day ||
        !["buy", "sell"].includes(side) || !evmHash.test(row.tx_signature ?? "")) continue;
    const transaction = row.tx_signature.toLowerCase();
    const id = ["cabalspy", transaction, person.id, assetId, side].join(":");
    if (!batch.traders.some(item => item.id === person.id) && batch.traders.length < 20) batch.traders.push(person);
    if (!batch.traders.some(item => item.id === person.id)) continue;
    // Several fills can share a transaction. Keep one address/token/side observation and avoid double-counting value.
    if (seen.has(id)) {
      const existing = seen.get(id);
      existing.quantity = null;
      existing.value = null;
      continue;
    }
    seen.set(id, { ...observed("cabalspy", now, "Provider-reported transaction; receipt verification covers only matching token transfer",
      timestamp, rhExplorer + "/tx/" + transaction), id, traderId: person.id, assetId,
      symbol: text(row.token_name) || assetId, action: side, side, quantity: nonnegative(row.token_amount),
      value: nonnegative(row.value_usd), unit: "USD", transaction, receipt: null });
  }
  batch.activity = [...seen.values()];
  const sample = batch.activity.slice(0, 3);
  if (sample.length) {
    const requests = [{ method: "eth_getBlockByNumber", params: ["finalized", false] },
      ...sample.map(item => ({ method: "eth_getTransactionReceipt", params: [item.transaction] }))];
    const [head, ...receipts] = await alphaRpc(requests, fetcher).catch(() => []);
    sample.forEach((item, index) => { item.receipt = robinhoodTransferEvidence(item, receipts[index], head); });
  }
  return batch;
}
