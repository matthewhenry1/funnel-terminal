import { day, lanes } from "./contract.js";
import { emptyBatch, traderLaneEnabled } from "./providers.js";

export const traderRetention = 30 * day;
const minute = 60_000;

export function scheduledTraderLane(env, scheduledMinute) {
  if (!env.ALPHA_BOARD || !env.ALPHA_COLLECTOR) return null;
  return Object.entries(lanes).find(([lane, [, , interval, offset]]) =>
    scheduledMinute % interval === offset && traderLaneEnabled(env, lane))?.[0] ?? null;
}

function comparison(row) {
  return [row.basis, row.unit, row.timeframe, row.market].join("|");
}

export function traderCohorts(lane, batch, samples) {
  const traders = new Map(batch.traders.map(row => [row.id, row]));
  const groups = new Map();
  const daily = new Map();
  for (const sample of samples) {
    for (const row of sample) {
      const key = row.traderId + "|" + comparison(row);
      let metrics = daily.get(key);
      if (!metrics) daily.set(key, metrics = { positiveSnapshots: 0, sampledDays: 0 });
      metrics.sampledDays++;
      if (row.pnl > 0) metrics.positiveSnapshots++;
    }
  }
  for (const performance of batch.performance) {
    const key = comparison(performance);
    const trader = traders.get(performance.traderId);
    if (!trader) continue;
    if (!groups.has(key)) groups.set(key, { lane, basis: performance.basis, unit: performance.unit,
      timeframe: performance.timeframe, market: performance.market, rows: [] });
    const metrics = daily.get(trader.id + "|" + key) ?? { positiveSnapshots: 0, sampledDays: 0 };
    groups.get(key).rows.push({ trader, performance, ...metrics });
  }
  return [...groups.values()].map(group => ({ ...group,
    rows: group.rows.sort((a, b) => b.performance.pnl - a.performance.pnl || a.trader.id.localeCompare(b.trader.id)) }));
}

function overlap(batch, now) {
  const positive = new Set(batch.performance.filter(row => row.timeframe === "30d" &&
    row.market === null && row.pnl > 0).map(row => row.traderId));
  const totals = new Map();
  for (const row of batch.activity) {
    if (!positive.has(row.traderId) || row.observedAt === null || row.observedAt < now - day ||
        (row.source === "cabalspy" && !row.receipt)) continue;
    const key = row.assetId + "|" + row.unit;
    if (!totals.has(key)) totals.set(key, { row, buy: new Set(), sell: new Set(), bought: 0, sold: 0 });
    const flow = totals.get(key);
    flow[row.side].add(row.traderId);
    if (row.side === "buy") flow.bought = flow.bought === null || row.value === null ? null : flow.bought + row.value;
    else flow.sold = flow.sold === null || row.value === null ? null : flow.sold + row.value;
  }
  return [...totals.values()].flatMap(({ row, buy, sell, bought, sold }) => {
    if (Math.max(buy.size, sell.size) < 2) return [];
    const walletIds = [...new Set([...buy, ...sell])].sort();
    return [{ source: row.source, sourceUrl: row.sourceUrl, observedAt: row.observedAt,
      retrievedAt: row.retrievedAt, coverage: "Same-side overlap in the bounded 24h activity sample for wallets with positive 30d provider-reported PnL",
      freshness: row.freshness, assetId: row.assetId, symbol: row.symbol, timeframe: "24h", basis: "covered_activity",
      walletIds, walletCount: walletIds.length, buyWalletCount: buy.size, sellWalletCount: sell.size, bought, sold, unit: row.unit }];
  }).slice(0, 8);
}

const recentActivityLimit = 30;
const sortsRecent = (a, b) => (b.observedAt ?? b.retrievedAt) - (a.observedAt ?? a.retrievedAt);

export function traderSummary(lane, reading, samples) {
  const { batch, ...status } = reading;
  return { ...status, cohorts: traderCohorts(lane, batch ?? emptyBatch(), samples),
    recentActivity: [...(batch?.activity ?? [])].sort(sortsRecent).slice(0, recentActivityLimit),
    flows: batch ? [...batch.flows, ...overlap(batch, status.retrievedAt)] : [] };
}

export async function publishTraderReading(db, lane, reading, samples) {
  const { batch, ...status } = reading;
  const summary = traderSummary(lane, reading, samples);
  const payload = { ...status, batch, samples };
  return db.prepare(`INSERT INTO alpha_trader_readings (lane, checked_at, summary, payload) VALUES (?, ?, ?, ?)
    ON CONFLICT(lane) DO UPDATE SET checked_at = excluded.checked_at, summary = excluded.summary, payload = excluded.payload
    WHERE excluded.checked_at > alpha_trader_readings.checked_at`)
    .bind(lane, reading.checkedAt, JSON.stringify(summary), JSON.stringify(payload)).run();
}

const pickWallet = value => value.slice(0, value.indexOf(":"));
const latestCapture = (a, b) => b.retrievedAt - a.retrievedAt;
const keyForPerformance = row => row.traderId + "|" + row.source + "|" + comparison(row) + "|" + (row.observedAt ?? row.retrievedAt);

async function loadReadings(env, args, kind, now) {
  const selected = Object.entries(lanes).filter(([, [source, network]]) =>
    (!args.source || source === args.source) && (!(args.id || args.network) || network === (args.network ?? pickWallet(args.id))));
  const enabled = selected.filter(([lane, [source]]) =>
    traderLaneEnabled(env, lane) || (source === "dextrading" && env.TRADER_PREVIEW_RANKINGS === "1"))
    .map(([lane]) => lane);
  const readings = new Map();
  let failed = false;
  if (enabled.length && env.ALPHA_BOARD) {
    try {
      const detailed = ["detail", "profile", "positions", "activity"].includes(kind);
      const column = kind === "tape" ? `CASE WHEN json_type(summary, '$.recentActivity') = 'array' THEN summary
        ELSE json_set(summary, '$.recentActivity', COALESCE(json_extract(payload, '$.batch.activity'), json('[]'))) END` :
        detailed ? "payload" : "summary";
      const tableQuery = `SELECT lane, ${column} AS data FROM alpha_trader_readings`;
      const entries = enabled.length === Object.keys(lanes).length ? [] : enabled;
      const where = entries.length ? ` WHERE lane IN (${entries.map(() => "?").join(",")})` : "";
      const { results } = await env.ALPHA_BOARD.prepare(tableQuery + where).bind(...entries).all();
      for (const row of results) readings.set(row.lane, JSON.parse(row.data));
    } catch {
      readings.clear();
      failed = true;
    }
  }
  const coverage = selected.map(([lane, [source, network, interval]]) => {
    const reading = readings.get(lane);
    const isEnabled = enabled.includes(lane);
    const retrievedAt = reading?.retrievedAt ?? null;
    const stale = retrievedAt !== null && (reading.state !== "current" || now - retrievedAt > 2 * interval * minute);
    const reason = !isEnabled ? "entitlement_disabled" : !env.ALPHA_BOARD ? "storage_unconfigured" : failed ? "storage_unavailable" :
      reading?.reason ?? (stale ? "collection_overdue" : reading ? null : "pending_collection");
    let status = reading?.state ?? "pending";
    if (!isEnabled) status = "disabled";
    else if (!env.ALPHA_BOARD || failed) status = "unavailable";
    else if (stale && status === "current") status = "stale";
    return { lane, source, network, status, reason, checkedAt: reading?.checkedAt ?? null, retrievedAt };
  });
  const base = { schemaVersion: 1, coverage, revision: readings.size ?
    coverage.filter(row => row.checkedAt !== null).map(row => row.lane + ":" + row.checkedAt).join("|") : null };
  const usable = coverage.flatMap(status => {
    const reading = readings.get(status.lane);
    if (!reading || reading.retrievedAt === null || now - reading.retrievedAt >= traderRetention) return [];
    return [{ reading, stale: status.status !== "current" }];
  });
  return { base, usable };
}

function freshness(row, stale) {
  if (stale) {
    return { ...row, freshness: "stale" };
  }
  return row;
}

function details(kind, args, projection, now) {
  const { base, usable } = projection;
  const id = args.id;
  const baseProfile = { ...base, id };
  if (kind === "profile") {
    const traders = [], history = new Map();
    for (const { reading, stale } of usable) {
      const current = reading.batch?.traders.find(row => row.id === id);
      if (current) traders.push(freshness(current, stale));
      for (const row of [...reading.samples.flat(), ...(reading.batch?.performance ?? [])]) {
        if (row.traderId !== id || now - row.retrievedAt >= traderRetention) continue;
        history.set(keyForPerformance(row), freshness(row, stale || row.retrievedAt < reading.retrievedAt));
      }
    }
    return { ...baseProfile, traders, history: [...history.values()].sort(latestCapture).slice(0, 180) };
  }
  const key = kind === "positions" ? "positions" : "activity";
  const records = usable.flatMap(({ reading, stale }) => (reading.batch?.[key] ?? [])
    .filter(row => row.traderId === id && (kind !== "activity" || row.observedAt >= now - day))
    .map(row => freshness(row, stale)));
  return { ...baseProfile, [key]: records.sort(sortsRecent).slice(0, args.limit ?? 20) };
}

function summary(kind, args, projection, now) {
  const { base, usable } = projection;
  if (kind === "top") {
    const cohorts = usable.flatMap(({ reading, stale }) => (reading.cohorts ?? []).filter(group =>
      group.timeframe === (args.timeframe ?? "30d") && (!args.basis || group.basis === args.basis) &&
      (args.market ? group.market === args.market : group.market === null)).map(group => ({
      ...group, rows: group.rows.slice(0, args.limit ?? 10).map(row => ({ ...row,
        trader: freshness(row.trader, stale), performance: freshness(row.performance, stale) })),
    })));
    return { ...base, cohorts };
  }
  const flows = usable.flatMap(({ reading, stale }) => (reading.flows ?? []).filter(row =>
    (!args.market || row.assetId === args.market) && (!args.timeframe || row.timeframe === args.timeframe) &&
    now - (row.observedAt ?? row.retrievedAt) < (row.timeframe === "7d" ? 7 : 1) * day)
    .map(row => freshness(row, stale))).sort(sortsRecent).slice(0, args.limit ?? 20);
  return { ...base, flows };
}

export async function readTraders(env, kind, args, now = Date.now()) {
  const detailed = ["detail", "profile", "positions", "activity"].includes(kind);
  const projection = await loadReadings(env, args, kind, now);
  if (kind === "tape") {
    const activity = projection.usable.flatMap(({ reading, stale }) => (reading.recentActivity ?? [])
      .filter(row => row.observedAt !== null && row.observedAt >= now - day && (!args.side || row.side === args.side))
      .map(row => freshness(row, stale))).sort(sortsRecent).slice(0, args.limit ?? 30);
    return { ...projection.base, activity };
  }
  if (kind === "board") {
    const { timeframe, ...activityFilters } = args;
    const recentActivity = projection.usable.flatMap(({ reading, stale }) => (reading.recentActivity ?? [])
      .filter(row => row.observedAt !== null && row.observedAt >= now - day &&
        (!args.market || row.assetId === args.market))
      .map(row => freshness(row, stale))).sort(sortsRecent).slice(0, recentActivityLimit);
    return { ...summary("top", args, projection, now), recentActivity,
      flows: summary("flows", activityFilters, projection, now).flows };
  }
  if (kind === "detail") return { ...details("profile", args, projection, now),
    positions: details("positions", args, projection, now).positions, activity: details("activity", args, projection, now).activity };
  return detailed ? details(kind, args, projection, now) : summary(kind, args, projection, now);
}
