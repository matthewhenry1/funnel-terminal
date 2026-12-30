import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import bs58 from "bs58";
import { decodeFunctionData, encodeAbiParameters, encodeErrorResult, parseAbi, parseAbiParameters, toFunctionSelector } from "viem";
import { AlphaCollector } from "../src/events/alpha-collector.js";
import worker from "../src/index.js";
import { curatedMarkets } from "../src/onchain/curated-markets.js";
import { decodePumpSwapTrades, pumpSwapVirtualQuote } from "../src/onchain/curated-solana-market.js";
import { alphaRpc, blockTag, decodeLaunch, ponsV3 } from "../src/onchain/robinhood-launches.js";
import { activityMethod, activityWindowMs, decodePoolSwap, scanPoolActivity, summarizePoolActivity, v4Swap } from "../src/onchain/robinhood-activity.js";
import { alphaCandidates } from "../src/onchain/alpha-candidates.js";
import { paperQuoteDelayMs, paperQuoteGraceMs, paperQuoteInputWei, ponsQuoter } from "../src/onchain/alpha-paper-quotes.js";
import { replayPaperPair, selectLaunchRecencyControl } from "../src/onchain/alpha-paper-replay.js";
import { marketMaxAge, tokenMarket } from "../src/onchain/robinhood-research.js";
import { RobinhoodTape } from "../src/onchain/robinhood-tape.js";

const fixtures = JSON.parse(readFileSync(new URL("./fixtures/robinhood-receipts.json", import.meta.url)));
const swapFixtures = JSON.parse(readFileSync(new URL("./fixtures/robinhood-alpha-swaps.json", import.meta.url)));
const { log, at, receiptLogs } = fixtures.v3;
const launchBlock = Number(log.blockNumber);
const retainedLaunchLogs = receiptLogs.map(item => ({ ...item, blockHash: log.blockHash, transactionHash: log.transactionHash }));

const word = value => BigInt(value).toString(16).padStart(64, "0");
function textResult(value) {
  const bytes = Buffer.from(value);
  return "0x" + word(32) + word(bytes.length) + bytes.toString("hex").padEnd(Math.ceil(bytes.length / 32) * 64, "0");
}

test("PumpSwap receipts bind native trade amounts to the verified pool and invoking program", () => {
  const market = curatedMarkets.find(entry => entry.id === "neet-solana");
  const account = Buffer.from(bs58.decode(market.pool));
  const event = Buffer.alloc(152);
  Buffer.from([103, 244, 82, 31, 44, 245, 119, 119]).copy(event);
  account.copy(event, 120);
  event.writeBigUInt64LE(2_000_000n, 16);
  event.writeBigUInt64LE(50_000_000n, 64);
  const witness = { slot: 487182951, blockTime: 1_798_494_312, signature: "s".repeat(88) };
  const outerProgram = "11111111111111111111111111111111";
  const record = "Program data: " + event.toString("base64");
  const receipt = { ...witness, transaction: { signatures: [witness.signature] }, meta: { err: null, logMessages: [
    `Program ${outerProgram} invoke [1]`, record, `Program ${market.program} invoke [2]`, record,
    `Program ${market.program} success`, record, `Program ${outerProgram} success`,
  ] } };
  const [swap, extra] = decodePumpSwapTrades(receipt, witness, market, 6);
  assert.equal(extra, undefined);
  assert.equal(swap.direction, "buy");
  assert.equal(swap.quoteRaw, "50000000");
  assert.equal(swap.baseRaw, "2000000");
  assert.equal(swap.price, 0.025);
  assert.deepEqual(decodePumpSwapTrades(receipt, witness, { ...market, pool: market.token }, 6), []);
  assert.deepEqual(decodePumpSwapTrades(receipt, { ...witness, slot: witness.slot + 1 }, market, 6), []);
  const pool = Buffer.alloc(261, 0xff);
  pool.writeBigInt64LE(-2n, 245);
  assert.equal(pumpSwapVirtualQuote(pool), -2n);
  assert.equal(pumpSwapVirtualQuote(pool.subarray(0, 245)), 0n);
});

function durableState(sqlite) {
  return { storage: {
    sql: { exec(statement, ...bindings) {
      const query = sqlite.prepare(statement);
      if (query.columns().length) return { toArray: () => query.all(...bindings) };
      query.run(...bindings);
      return { toArray: () => [] };
    } },
    transactionSync(run) {
      sqlite.exec("BEGIN");
      try {
        const result = run();
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } };
}

test("Alpha pool tape reuses its bounded read across viewers and reloads after collection or restart", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = durableState(db);
  const collector = new AlphaCollector(state);
  const id = "tendies-robinhood";
  const market = curatedMarkets.find(entry => entry.id === id);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);

  const snapshot = { state: "observed", reason: null, throughPosition: 10, throughAt: now };
  db.prepare("INSERT INTO alpha_pool_scan VALUES (?, ?, ?)").run(id, now, JSON.stringify(snapshot));
  const swap = db.prepare("INSERT INTO alpha_pool_swaps VALUES (?, ?, ?, ?, ?)");
  for (let index = 0; index < 60; index++) {
    swap.run(id, String(index), now - index, 10, JSON.stringify({ id: String(index) }));
  }
  swap.run(id, "pending", now, 11, JSON.stringify({ id: "pending" }));

  const exec = state.storage.sql.exec;
  const queries = t.mock.method(state.storage.sql, "exec", exec);
  const first = collector.poolTape({ id });
  assert.equal(first.state, "observed");
  assert.equal(first.total, 60);
  assert.equal(first.swaps.length, 50);
  assert.equal(queries.mock.callCount(), 3);

  assert.deepEqual(collector.poolTape({ id }), first);
  now += 7 * 60_000;
  assert.equal(collector.poolTape({ id }).reason, "tape_overdue");
  assert.equal(queries.mock.callCount(), 3);

  t.mock.method(collector, "queueMarket", async () => {});
  await collector.collectPoolTape(market);
  const updated = collector.poolTape({ id });
  assert.equal(updated.reason, "waiting_for_pool_identity");
  assert.equal(updated.checkedAt, now);
  assert.equal(updated.total, 60);

  const restarted = new AlphaCollector(state);
  assert.deepEqual(restarted.poolTape({ id }), updated);
});

const sampleWei = value => (BigInt(value) * 10n ** 13n).toString();

function signalRow(index, launchedAt, amounts = {}) {
  const contract = "0x" + index.toString(16).padStart(40, "0");
  return { token: `4663:${contract}`, contract, poolId: "0x" + index.toString(16).padStart(64, "0"), launchedAt, rank: null,
    buys: 2, sells: 1, excluded: 0, buyWei: sampleWei(360), sellWei: sampleWei(60), netWei: sampleWei(300), unrankedReason: null,
    swaps: [], ...amounts };
}

function signalWindow(throughAt, throughBlock, rows, overrides = {}) {
  return { status: "observed", chain: "Robinhood Chain", quoteUnit: "ETH", basis: activityMethod, complete: true, reason: null, fromAt: throughAt - activityWindowMs,
    throughAt, observedAt: throughAt + 500, fromBlock: throughBlock - 100, throughBlock, rpcSource: "Robinhood Chain RPC", rows, ...overrides };
}

function signalIdentity(row) {
  return { name: "Example pool", symbol: "EX", observedAt: row.launchedAt, sourceUrl: `https://example.com/${row.contract}` };
}

test("scheduled Alpha publishes one D1 board shared by browser and MCP without request-time collector reads", async t => {
  const sqlite = new DatabaseSync(":memory:");
  const projection = new DatabaseSync(":memory:");
  t.after(() => { sqlite.close(); projection.close(); });
  projection.exec(readFileSync(new URL("../migrations/0001_alpha_candidate_board.sql", import.meta.url), "utf8"));
  let writes = 0;
  const database = {
    prepare(statement) {
      const query = projection.prepare(statement);
      return {
        first: async () => query.get(),
        bind: (...values) => ({
          async run() {
            const { changes } = query.run(...values);
            writes += changes;
          },
        }),
      };
    },
  };

  const env = { ALPHA_BOARD: database, ALPHA_COLLECTOR: {
    getByName() { assert.fail("Published board reads must not call the collector"); },
  } };
  const collector = new AlphaCollector(durableState(sqlite), env);
  collector.save({ ...collector.status(), reason: null });
  t.mock.method(collector, "scan", async () => {});
  t.mock.method(collector, "collectActivity", async () => {});
  t.mock.method(collector, "collectMetadata", async () => {});
  const origin = "https://terminal.test";
  const read = async (limit = 1) => {
    const response = await worker.fetch(new Request(origin + "/api/alpha/candidates?limit=" + limit), env);
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await read()).reason, "pending_collection");

  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const prepared = sqlite.prepare("INSERT INTO alpha_launches VALUES (?, ?, ?, ?, ?, NULL)");
  const metadata = sqlite.prepare("INSERT INTO alpha_token_metadata VALUES (?, ?, ?, ?, ?)");
  const pools = [signalRow(1, now - 10_000), signalRow(2, now - 10_000)];
  for (const [index, pool] of pools.entries()) {
    const launch = { id: pool.token, pool: { id: pool.poolId }, evidenceId: "fixture-" + index };
    prepared.run(index + 1, 100, pool.launchedAt, "{}", JSON.stringify(launch));
    metadata.run(launch.id, launch.evidenceId, 100, now, JSON.stringify(signalIdentity(pool)));
  }
  const window = signalWindow(now - 1_000, 200, pools);
  sqlite.prepare("INSERT INTO alpha_activity_windows VALUES (?, ?, ?)")
    .run(window.observedAt, window.throughBlock, JSON.stringify(window));
  await Promise.all([collector.collect(), collector.collect()]);
  assert.equal(writes, 1);
  const board = await read();
  assert.equal(board.candidates.length, 1);
  assert.equal(board.eligibleCount, 2);
  assert.equal(board.currentWindow.throughBlock, 200);
  assert.equal((await read(2)).candidates.length, 2);

  const client = new Client({ name: "alpha-board-test", version: "1" });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), {
    fetch: (request, init) => worker.fetch(new Request(request, init), env),
  }));
  const reply = await client.callTool({ name: "get_alpha_candidates", arguments: { limit: 1 } });
  assert.equal(reply.isError, undefined, JSON.stringify(reply.content));
  assert.deepEqual(reply.structuredContent, board);
  now += 1_000;
  await collector.collect();
  assert.equal(writes, 1);

  now += 7 * 60_000;
  const stale = await read();
  assert.equal(stale.status, "stale");
  assert.equal(stale.reason, "activity_overdue");
  assert.equal(stale.currentWindow.throughBlock, 200);
  assert.deepEqual(stale.candidates, []);
  await collector.collect();
  assert.equal(writes, 2);

  projection.exec("DROP TABLE alpha_candidate_board");
  await collector.collect();
  assert.equal((await read()).reason, "alpha_board_read_unavailable");
});

test("Alpha qualifies only current, comparable and named pool evidence and caps the prioritized board", () => {
  const now = Date.now();
  const latestAt = now - 5_000;
  const latestBlock = 500;
  const launchedAt = now - 55 * 60_000;
  const row = signalRow(1, launchedAt);
  const early = signalRow(2, latestAt - 60_000);
  const quiet = signalRow(3, launchedAt, { buys: 0, sells: 0, buyWei: "0", sellWei: "0", netWei: "0", unrankedReason: "fewer_than_two_buys" });
  const noName = signalRow(4, launchedAt);
  const ambiguous = signalRow(5, launchedAt, { unrankedReason: "ambiguous_flow" });
  const dust = signalRow(6, launchedAt, { buyWei: "65", sellWei: "21", netWei: "44" });
  const latest = signalWindow(latestAt, latestBlock, [row, early, quiet, noName, ambiguous, dust]);
  const prior = signalWindow(latest.fromAt, latest.fromBlock - 1, [signalRow(1, launchedAt, { buyWei: sampleWei(170), sellWei: sampleWei(30), netWei: sampleWei(140) }), signalRow(3, launchedAt)]);
  const identity = item => item === noName ? null : signalIdentity(item);
  const read = windows => alphaCandidates(latest, windows, identity, now);

  const result = read([prior, latest]);
  assert.equal(result.poolsReviewed, 6);
  assert.equal(result.eligibleCount, 2);
  assert.deepEqual(result.candidates.map(item => item.signal), ["accelerating_buy_flow", "early_buy_flow"]);
  assert.equal(result.candidates[0].comparison.grossWei, sampleWei(200));
  assert.equal(result.candidates[0].grossWei, sampleWei(420));
  assert.equal(read([latest, { ...prior, throughBlock: latest.fromBlock }]).candidates[1].comparison, null);
  assert.equal(read([latest, { ...prior, fromAt: prior.fromAt + 1000 }]).candidates[1].comparison, null);
  assert.equal(read([latest, { ...prior, rows: [signalRow(1, launchedAt, {
    buys: 0, sells: 0, buyWei: "0", sellWei: "0", netWei: "0", unrankedReason: "fewer_than_two_buys",
  })] }]).candidates[0].signal, "new_buy_flow");
  assert.equal(alphaCandidates({ ...latest, complete: false }, [prior, latest], identity, now).status, "partial");
  assert.deepEqual(alphaCandidates({ ...latest, status: "stale" }, [prior, latest], identity, now).candidates, []);

  const rotatedPool = signalRow(100, launchedAt);
  const partialOnly = signalRow(101, launchedAt);
  const rotatedComplete = signalWindow(latestAt - 2000, latestBlock - 2, [rotatedPool]);
  const laterPartial = signalWindow(latestAt - 1000, latestBlock - 1, [rotatedPool, partialOnly], { complete: false });
  const withRotatedCoverage = read([rotatedComplete, laterPartial, latest]);
  assert.equal(withRotatedCoverage.poolsReviewed, 7);
  assert.ok(withRotatedCoverage.candidates.some(candidate => candidate.id === rotatedPool.token));
  assert.ok(withRotatedCoverage.candidates.every(candidate => candidate.id !== partialOnly.token));

  const many = signalWindow(latestAt, latestBlock, Array.from({ length: 21 }, (_, index) => signalRow(index + 10, launchedAt)));
  assert.equal(alphaCandidates(many, [many], signalIdentity, now).candidates.length, 15);
  const bounded = alphaCandidates(many, [many], signalIdentity, now, 2);
  assert.equal(bounded.eligibleCount, 21);
  assert.deepEqual(bounded.candidates.map(item => item.id), [signalRow(10, launchedAt).token, signalRow(11, launchedAt).token]);
});

test("Alpha candidates expose the same retained evidence through HTTP and MCP without RPC reads", async t => {
  const now = at + 10 * 60_000;
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", () => { throw new Error("A stored candidate read must not request upstream data"); });
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const collector = new AlphaCollector(durableState(db));
  const launch = decodeLaunch(log, { number: launchBlock, hash: log.blockHash, at }, receiptLogs);
  const pool = signalRow(1, at, { token: launch.id, contract: launch.contract, poolId: launch.pool.id });
  const source = "Pinax Robinhood Chain RPC + Robinhood Chain RPC";
  const window = signalWindow(now - 1500, launchBlock + 50, [pool], { rpcSource: source });
  collector.save({ head: { number: window.throughBlock, at: window.throughAt }, reason: null });
  db.prepare("INSERT INTO alpha_launches VALUES (?, ?, ?, ?, ?, NULL)").run(1, launchBlock, at, "{}", JSON.stringify(launch));
  db.prepare("INSERT INTO alpha_token_metadata VALUES (?, ?, ?, ?, ?)").run(launch.id, launch.evidenceId, launchBlock, at, JSON.stringify(signalIdentity(pool)));
  db.prepare("INSERT INTO alpha_activity_windows VALUES (?, ?, ?)").run(window.observedAt, window.throughBlock, JSON.stringify(window));
  const origin = "https://terminal.example";
  const env = { ALPHA_COLLECTOR: { getByName: () => ({ fetch: (input, options) => collector.fetch(new Request(input, options)) }) } };
  const read = query => worker.fetch(new Request(origin + "/api/alpha/candidates" + query), env);
  const browser = await (await read("?limit=2")).json();
  assert.equal(browser.limit, 2);
  assert.equal(browser.candidates[0].id, launch.id);
  assert.equal(browser.candidates[0].signal, "early_buy_flow");
  assert.equal((await read("?limit=31")).status, 400);
  const client = new Client({ name: "alpha-candidates-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
  }));
  t.after(() => client.close());
  const result = await client.callTool({ name: "get_alpha_candidates", arguments: { limit: 2 } });
  assert.equal(result.isError, undefined, JSON.stringify(result.content));
  assert.deepEqual(result.structuredContent, browser);
  assert.equal(result.structuredContent.currentWindow.rpcSource, source);
  const activity = await client.callTool({ name: "get_alpha_activity" });
  assert.equal(activity.isError, undefined, JSON.stringify(activity.content));
  assert.equal(activity.structuredContent.rpcSource, source);
});

test("signal publications replay their original verified evidence across restart, outage, and reorg", async t => {
  let now = at + 30 * 60_000;
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", () => { throw new Error("The retained signal journal must not read a provider"); });
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = durableState(db);
  let collector = new AlphaCollector(state);
  const launch = decodeLaunch(log, { number: launchBlock, hash: log.blockHash, at }, receiptLogs);
  const hash = index => "0x" + index.toString(16).padStart(64, "0");
  const source = "Pinax Robinhood Chain RPC + Robinhood Chain RPC";
  const pool = signalRow(1, at, { token: launch.id, contract: launch.contract, poolId: launch.pool.id });
  const quiet = { ...pool, buys: 0, sells: 0, buyWei: "0", sellWei: "0", netWei: "0", unrankedReason: "fewer_than_two_buys" };
  db.prepare("INSERT INTO alpha_launches VALUES (?, ?, ?, ?, ?, NULL)").run(1, launchBlock, at, JSON.stringify({ relatedLogs: retainedLaunchLogs }), JSON.stringify(launch));
  db.prepare("INSERT INTO alpha_token_metadata VALUES (?, ?, ?, ?, ?)").run(launch.id, launch.evidenceId, launchBlock, at,
    JSON.stringify({ ...signalIdentity(pool), decimals: 18 }));
  let anchor;
  function store(number, row, options) {
    now += 120_000;
    const throughAt = now - 60_000;
    anchor = { number, at: throughAt, hash: hash(number), parentHash: hash(number - 1) };
    const swaps = row.buys ? [{ tokenId: launch.id, evidenceId: "receipt:" + number,
      direction: "buy", at: throughAt - 1000, block: number - 1, transaction: hash(number + 1),
      quoteWei: "2000000000000000000", tokenDeltaRaw: "-4000000000000000000",
      sourceUrl: "https://robinhoodchain.blockscout.com/tx/" + hash(number + 1),
    }] : [];
    const window = signalWindow(throughAt, number, [{ ...row, swaps }], { rpcSource: source, ...options });
    collector.save({ head: anchor, reason: null, floor: 0 });
    db.prepare("INSERT INTO alpha_activity_windows VALUES (?, ?, ?)").run(window.observedAt, number, JSON.stringify(window));
    return window;
  }
  const ordinal = launchBlock + 50;
  store(ordinal, pool);
  collector.recordSignalPublications();
  assert.deepEqual(collector.events({ includeSignals: true }).events, []);
  store(ordinal + 1, quiet);
  collector.recordSignalPublications();
  const window = store(ordinal + 2, pool);
  const publishedAt = now;
  collector.recordSignalPublications();
  const first = collector.events({ includeSignals: true }).events[0];
  assert.equal(first.kind, "signal.published");
  assert.equal(first.receivedAt, publishedAt);
  assert.equal(collector.paperOutcome(launch.id, launch.pool.id).cursor, first.cursor);
  assert.equal(first.evidence.firstRecordedAt, publishedAt);
  assert.equal(first.block, window.throughBlock);
  assert.equal(first.evidence.candidate.poolId, launch.pool.id);
  assert.equal(first.evidence.candidate.window.throughAt, window.throughAt);
  assert.equal(first.evidence.candidate.window.observedAt, window.observedAt);
  assert.equal(first.evidence.candidate.window.rpcSource, source);
  assert.equal(first.evidence.quoteUnit, "ETH");
  assert.equal(first.evidence.quoteMark.block, window.throughBlock - 1);
  assert.equal(first.evidence.quoteMark.at, window.throughAt - 1000);
  assert.equal(first.evidence.quoteMark.tokenDecimals, 18);
  assert.equal(first.evidence.quoteMark.basis, "observed_pool_swap");
  assert.deepEqual(collector.events({}).events, []);

  collector = new AlphaCollector(state);
  collector.recordSignalPublications();
  collector.saveActivityStatus({ checkedAt: now, reason: "rpc_rate_limited" });
  collector.recordSignalPublications();
  collector.saveActivityStatus({ checkedAt: now, reason: null });
  store(ordinal + 3, quiet, { complete: false });
  collector.recordSignalPublications();
  const advanced = store(ordinal + 4, pool);
  collector.recordSignalPublications();
  assert.deepEqual(collector.events({ includeSignals: true }).events, [first]);

  const origin = "https://terminal.example";
  const env = { ALPHA_COLLECTOR: { getByName: () => ({ fetch: (input, init) => collector.fetch(new Request(input, init)) }) } };
  const read = query => worker.fetch(new Request(origin + "/api/alpha/events" + query), env);
  assert.equal((await read("?includeSignals=malformed")).status, 400);
  const client = new Client({ name: "alpha-signal-journal-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
  }));
  t.after(() => client.close());
  const call = async after => {
    const result = await client.callTool({ name: "get_alpha_events", arguments: { after, includeSignals: true } });
    assert.equal(result.isError, undefined, JSON.stringify(result.content));
    const browser = await (await read("?includeSignals=true&after=" + after)).json();
    assert.deepEqual(result.structuredContent, browser);
    return browser;
  };
  const readBoard = async () => {
    const mcp = await client.callTool({ name: "get_alpha_candidates", arguments: {} });
    assert.equal(mcp.isError, undefined, JSON.stringify(mcp.content));
    const browser = await (await worker.fetch(new Request(origin + "/api/alpha/candidates"), env)).json();
    assert.deepEqual(mcp.structuredContent, browser);
    return browser;
  };
  assert.deepEqual((await call(0)).events, [first]);
  assert.deepEqual((await readBoard()).recentPublications.map(item => [item.cursor, item.publishedAt]), [[first.cursor, publishedAt]]);

  store(ordinal + 5, quiet);
  collector.recordSignalPublications();
  store(ordinal + 6, pool);
  collector.recordSignalPublications();
  const second = (await call(first.cursor)).events[0];
  assert.equal(second.kind, "signal.published");
  assert.equal(second.block, ordinal + 6);
  assert.deepEqual((await readBoard()).recentPublications.map(item => item.cursor), [second.cursor, first.cursor]);
  const rewind = (number, at) => {
    const boundary = { number, at, hash: hash(number), parentHash: hash(number - 1) };
    return collector.rollback([boundary], collector.status(), now, async () => [{
      number: blockTag(boundary.number), timestamp: blockTag(boundary.at / 1000),
      hash: boundary.hash, parentHash: boundary.parentHash,
    }]);
  };
  await rewind(ordinal + 4, advanced.throughAt);
  const secondCorrection = (await call(second.cursor)).events[0];
  assert.equal(secondCorrection.evidence.originalCursor, second.cursor);
  assert.equal(collector.paperOutcome(launch.id, launch.pool.id).cursor, first.cursor);
  assert.equal(collector.paperOutcome(launch.id, launch.pool.id).correctedAt, null);
  assert.deepEqual((await readBoard()).recentPublications.map(item => item.cursor), [first.cursor]);
  collector.save({ ...collector.status(), reason: null });
  collector.saveActivityStatus({ checkedAt: now, reason: null });
  collector.recordSignalPublications();
  assert.deepEqual((await call(secondCorrection.cursor)).events, []);

  await rewind(ordinal + 1, advanced.throughAt - 360_000);
  const amended = await call(secondCorrection.cursor);
  assert.equal(amended.events.length, 1);
  assert.deepEqual(amended.events[0].evidence, { id: launch.id, poolId: launch.pool.id, originalCursor: first.cursor, reason: "block_reorganized" });
  assert.equal(amended.events[0].kind, "signal.publication_corrected");
  assert.deepEqual((await readBoard()).recentPublications, []);
  assert.deepEqual((await (await read("?after=0")).json()).events, []);
  assert.deepEqual((await call(amended.nextCursor)).events, []);
});

test("scheduled Alpha paper quotes retain only on-time read-only samples and verify finality", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = durableState(db);
  let collector = new AlphaCollector(state);
  const launch = decodeLaunch(log, { number: launchBlock, hash: log.blockHash, at }, receiptLogs);
  db.prepare("INSERT INTO alpha_launches VALUES (?, ?, ?, ?, ?, NULL)").run(1, launchBlock, at,
    JSON.stringify({ relatedLogs: retainedLaunchLogs }), JSON.stringify({ ...launch, receivedAt: at, backfill: false }));
  const publishedAt = at + 1_000;
  let now = publishedAt;
  let quoted = 0;
  let backupCalls = 0;
  let exitPool = launch.pool.id;
  let canonicalHash;
  let allowEntryReverse = true;
  const quoterAbi = parseAbi([
    "function quoteExactInputSingle(((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,bool zeroForOne,uint128 exactAmount,bytes hookData) params) returns (uint256 amountOut,uint256 gasEstimate)",
    "error UnexpectedRevertBytes(bytes revertData)",
    "error NotEnoughLiquidity(bytes32 poolId)",
  ]);
  const blockNo = launchBlock + 100;
  const hash = number => "0x" + word(number);
  const block = (number, blockHash) => ({ number: blockTag(number), timestamp: blockTag(Math.trunc(now / 1_000)),
    hash: blockHash, parentHash: hash(number - 1) });
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const batch = JSON.parse(options.body);
    const viaBackup = new URL(url).hostname === "robinhood.rpc.pinax.network";
    if (viaBackup) backupCalls++;
    if (!viaBackup && quoted === 0 && batch.some(request => request.method === "eth_chainId")) {
      return new Response(null, { status: 429 });
    }
    return Response.json(batch.map(({ id, method, params }) => {
      if (method === "eth_chainId") return { id, result: "0x1237" };
      if (method === "eth_getBlockByNumber") return { id, result: block(blockNo, canonicalHash ?? hash(blockNo)) };
      assert.equal(method, "eth_call");
      assert.equal(params[0].to, ponsQuoter);
      assert.deepEqual(params[1], { blockHash: hash(blockNo), requireCanonical: true });
      const { args: [quote] } = decodeFunctionData({ abi: quoterAbi, data: params[0].data });
      if (!quote.zeroForOne) {
        assert.equal(quote.exactAmount, 2_000_000n);
        if (allowEntryReverse && now === publishedAt + paperQuoteDelayMs) {
          quoted++;
          return { id, result: "0x" + word(9_700_000_000_000_000n) + word(110_000) };
        }
        if (!viaBackup) return { id, error: { code: -32000, message: "historical state is not available" } };
        const cause = encodeErrorResult({ abi: quoterAbi, errorName: "NotEnoughLiquidity", args: [exitPool] });
        const data = encodeErrorResult({ abi: quoterAbi, errorName: "UnexpectedRevertBytes", args: [cause] });
        quoted++;
        return { id, error: { code: 3, message: "execution reverted", data } };
      }
      quoted++;
      return { id, result: "0x" + word(2_000_000) + word(120_000) };
    }));
  });
  collector.queuePaperSample(10, { id: launch.id, poolId: launch.pool.id }, publishedAt);
  const stored = () => collector.paperOutcome(launch.id, launch.pool.id);
  const tick = () => collector.fetch(new Request("https://alpha/collect-paper-quotes", { method: "POST" }));
  assert.equal(stored().observations[0].state, "pending");
  collector.queuePaperSample(11, { id: launch.id, poolId: launch.pool.id }, publishedAt + 60_000);
  assert.equal(stored().cursor, 10);
  await tick();
  assert.equal(quoted, 0);
  now += paperQuoteDelayMs;
  await tick();
  assert.equal(quoted, 2);
  assert.equal(stored().inWei, paperQuoteInputWei);
  assert.equal(stored().observations[0].state, "provisional");
  assert.equal(stored().observations[0].amountOut, "2000000");
  assert.equal(stored().observations[0].source, "Pinax Robinhood Chain RPC");
  assert.deepEqual(stored().observations[0].reverseQuote, { amountOut: "9700000000000000", gasUnits: "110000" });
  assert.equal(backupCalls, 3);
  collector = new AlphaCollector(state);
  collector.save({ ...collector.status(), head: { number: blockNo, hash: hash(blockNo) } });
  now += 60_000;
  await tick();
  assert.equal(stored().observations[0].state, "finalized");
  const env = { ALPHA_COLLECTOR: { getByName: () => ({ fetch: (input, init) => collector.fetch(new Request(input, init)) }) } };
  const origin = "https://terminal.example";
  const client = new Client({ name: "alpha-paper-quote-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
  }));
  t.after(() => client.close());
  assert.equal(quoted, 2);
  now = publishedAt + paperQuoteDelayMs + 5 * 60_000 + paperQuoteGraceMs;
  await tick();
  assert.equal(stored().observations[1].state, "missed");
  assert.equal(quoted, 2);

  // Finality advances independently of the provisional quote captures.
  collector.save({ ...collector.status(), head: null });
  now = publishedAt + paperQuoteDelayMs + 15 * 60_000;
  await tick();
  const exit = stored().observations[2];
  assert.equal(exit.state, "unavailable");
  assert.equal(exit.reason, "insufficient_pool_liquidity");
  assert.equal(exit.source, "Pinax Robinhood Chain RPC");
  assert.equal(exit.finality, "provisional");
  assert.equal(exit.amountOut, undefined);
  const readBrowser = async () => (await worker.fetch(new Request(origin + "/api/alpha/token?id=" + launch.id), env)).json();
  const beforeFinality = await readBrowser();
  collector.save({ ...collector.status(), head: { number: blockNo, hash: hash(blockNo) } });
  now += 60_000;
  await tick();
  const browser = await readBrowser();
  assert.notEqual(browser.revision, beforeFinality.revision);
  assert.equal(browser.paperOutcome.observations[2].finality, "finalized");
  const mcp = await client.callTool({ name: "get_alpha_token", arguments: { id: launch.id } });
  assert.equal(mcp.isError, undefined, JSON.stringify(mcp.content));
  assert.deepEqual(browser.paperOutcome, mcp.structuredContent.paperOutcome);

  exitPool = hash(blockNo);
  now = publishedAt + paperQuoteDelayMs + 60 * 60_000;
  await tick();
  assert.equal(stored().observations[3].reason, "quote_unavailable");
  assert.equal(stored().observations[3].finality, undefined);

  exitPool = launch.pool.id;
  collector.save({ ...collector.status(), head: null });
  now = publishedAt + paperQuoteDelayMs + 360 * 60_000;
  await tick();
  assert.equal(stored().observations[4].finality, "provisional");
  canonicalHash = hash(blockNo + 1);
  collector.save({ ...collector.status(), head: { number: blockNo, hash: canonicalHash } });
  now += 60_000;
  await tick();
  assert.equal(stored().observations[4].state, "orphaned");
  assert.equal(stored().observations[4].reason, "block_reorganized");
  assert.equal(stored().observations[4].finality, undefined);
  canonicalHash = undefined;
  allowEntryReverse = false;
  collector.save({ ...collector.status(), head: null, primaryRetryAt: now + 120_000 });
  collector.queuePaperSample(11, { id: launch.id, poolId: launch.pool.id }, now);
  now += paperQuoteDelayMs;
  await tick();
  assert.equal(stored().observations[0].state, "unavailable");
  assert.equal(stored().observations[0].reason, "entry_exit_insufficient_liquidity");
  assert.equal(stored().observations[0].amountOut, "2000000");
  assert.ok(stored().observations.slice(1).every(leg => leg.reason === "entry_quote_unavailable"));
});

test("paper history joins exact publication cursors and preserves coverage gaps through HTTP and MCP", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = durableState(db);
  const collector = new AlphaCollector(state);
  const sql = t.mock.method(state.storage.sql, "exec");
  const launch = decodeLaunch(log, { number: launchBlock, hash: log.blockHash, at }, receiptLogs);
  const now = Date.now();
  const candidate = { id: launch.id, poolId: launch.pool.id, signal: "early_buy_flow",
    identity: { symbol: "TEST", name: "Paper history fixture", observedAt: now, sourceUrl: launch.sourceUrl },
    window: { throughAt: now - 80_000 } };
  const evidence = { candidate };
  const events = db.prepare("INSERT INTO alpha_events (cursor, kind, block, received_at, payload) VALUES (?, ?, ?, ?, ?)");
  events.run(1, "signal.published", launchBlock, now - 8 * 86_400_000, JSON.stringify(evidence));
  for (const cursor of [2, 3, 4, 5]) events.run(cursor, "signal.published", launchBlock, now, JSON.stringify(evidence));
  events.run(6, "signal.publication_corrected", launchBlock, now + 1, JSON.stringify({ originalCursor: 3 }));
  const quotes = [
    { minutes: 0, state: "finalized", amountOut: "1000000" },
    { minutes: 5, state: "finalized", amountOut: "10200000000000000" },
    { minutes: 15, state: "finalized", amountOut: "10000000000000000" },
    { minutes: 60, state: "unavailable", reason: "insufficient_pool_liquidity", finality: "finalized" },
    { minutes: 360, state: "unavailable", reason: "insufficient_pool_liquidity", finality: "provisional" },
    { minutes: 1440, state: "missed" },
  ].map(quote => ({ ...quote, dueAt: now + paperQuoteDelayMs + quote.minutes * 60_000 }));
  db.prepare("INSERT INTO alpha_paper_quotes VALUES (?, ?, ?, NULL, NULL, ?)").run(4, launch.id, now,
    JSON.stringify({ poolId: launch.pool.id, observations: quotes }));
  db.prepare("INSERT INTO alpha_paper_quotes VALUES (?, ?, ?, NULL, NULL, ?)").run(2, launch.id, now,
    JSON.stringify({ poolId: launch.pool.id, observations: quotes.map(quote => quote.minutes ? quote :
      { minutes: 0, state: "missed", dueAt: quote.dueAt }) }));

  const env = { ALPHA_COLLECTOR: { getByName: () => ({ fetch: (input, init) => collector.fetch(new Request(input, init)) }) } };
  const origin = "https://terminal.example";
  const api = (path, config = env) => worker.fetch(new Request(origin + "/api/alpha/paper-history" + path), config);
  t.mock.method(globalThis, "fetch", () => assert.fail("Paper history must read retained evidence only"));
  const current = await (await api("?limit=3")).json();
  const [statement, ...bindings] = sql.mock.calls.find(call => call.arguments[0].startsWith("WITH page AS")).arguments;
  const plan = db.prepare("EXPLAIN QUERY PLAN " + statement).all(...bindings).map(step => step.detail);
  assert.ok(plan.some(step => step.includes("SEARCH alpha_events USING INDEX alpha_event_kind_cursor")));
  assert.ok(plan.some(step => step.includes("SEARCH alpha_events USING INDEX alpha_publication_correction_cursor")));
  assert.equal(current.nextBefore, 3);
  assert.deepEqual(current.rows.map(row => [row.cursor, row.sampleState]), [[5, "not_sampled"], [4, "sampled"], [3, "corrected"]]);
  assert.equal(current.rows[0].outcome, null);
  assert.equal(current.rows[2].correctedAt, now + 1);
  assert.deepEqual(current.rows[1].exits.map(exit => [exit.status, exit.profitable, exit.returnPercent]), [
    ["quoted", true, 2], ["quoted", false, 0], ["illiquid", null, null], ["provisional", null, null], ["missed", null, null],
  ]);
  const earlier = await (await api("?before=3")).json();
  assert.equal(earlier.nextBefore, null);
  assert.deepEqual(earlier.rows.map(row => [row.cursor, row.sampleState]), [[2, "sampled"], [1, "outside_sample_retention"]]);
  assert.ok(earlier.rows[0].exits.every(exit => exit.status === "entry_missing" && exit.profitable === null));
  assert.equal((await api("?limit=26")).status, 400);
  assert.equal((await api("?before=0")).status, 400);
  assert.equal((await api("?limit=2&limit=3")).status, 400);
  assert.equal((await (await api("", {})).json()).state, "unavailable");

  const client = new Client({ name: "alpha-paper-history-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
  }));
  t.after(() => client.close());
  const result = await client.callTool({ name: "get_alpha_paper_history", arguments: { limit: 3 } });
  assert.equal(result.isError, undefined, JSON.stringify(result.content));
  assert.deepEqual(result.structuredContent, current);
});

test("historical paper replay excludes future launches and compares the exact finalized anchors", async () => {
  const launch = decodeLaunch(log, { number: launchBlock, hash: log.blockHash, at }, receiptLogs);
  const publishedAt = at + 60_000;
  const signalLaunch = { ...launch, receivedAt: at + 1_000 };
  const controlContract = "0x" + "a".repeat(40);
  const controlPool = "0x" + word(20);
  const controlTx = "0x" + word(21);
  const control = { ...signalLaunch, id: "4663:" + controlContract, contract: controlContract,
    pool: { ...signalLaunch.pool, id: controlPool }, transaction: controlTx };
  const future = { ...control, receivedAt: publishedAt + 1 };
  const candidate = { id: launch.id, poolId: launch.pool.id, window: { throughAt: at }, identity: { symbol: "SIGNAL" } };
  const catalog = { state: "partial", coverage: { fromAt: publishedAt - 3_600_000, throughAt: publishedAt },
    launches: [signalLaunch, future, control] };
  assert.equal(selectLaunchRecencyControl(catalog, candidate, publishedAt).launch, control);
  assert.equal(selectLaunchRecencyControl({ ...catalog, launches: [future], nextPage: "older" }, candidate, publishedAt).reason,
    "catalog_coverage_incomplete");

  const rawBlock = (number, time) => ({ number: blockTag(number), hash: "0x" + word(number),
    timestamp: blockTag(time / 1_000), parentHash: "0x" + word(number - 1) });
  const dueAt = publishedAt + paperQuoteDelayMs;
  const entry = { minutes: 0, state: "finalized", dueAt, blockAt: dueAt, block: launchBlock + 100 };
  const exit = { minutes: 60, state: "finalized", dueAt: dueAt + 3_600_000, blockAt: dueAt + 3_600_000,
    block: launchBlock + 200 };
  const [entryBlock, exitBlock] = [entry, exit].map(anchor => rawBlock(anchor.block, anchor.blockAt));
  entry.blockHash = entryBlock.hash;
  exit.blockHash = exitBlock.hash;
  const publication = { cursor: 42, receivedAt: publishedAt, evidence: { candidate } };
  const sample = { cursor: 42, poolId: launch.pool.id, publishedAt, inWei: paperQuoteInputWei, correctedAt: null,
    observations: [entry, exit] };
  const controlLogs = retainedLaunchLogs.filter(log => log.topics?.[1] === launch.pool.id).map(log =>
    ({ ...log, transactionHash: controlTx, topics: [log.topics[0], controlPool, log.topics[2], "0x" + word(controlContract)] }));
  const receipt = logs => ({ status: "0x1", blockHash: launch.blockHash, logs });
  const abi = parseAbi([
    "function quoteExactInputSingle(((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,bool zeroForOne,uint128 exactAmount,bytes hookData) params) returns (uint256 amountOut,uint256 gasEstimate)",
    "error NotEnoughLiquidity(bytes32 poolId)",
  ]);
  let illiquid = false;
  let blockedEntry = false;
  let reorg = false;
  const quoteCalls = [];
  const rpc = async requests => {
    if (requests.length === 6) return ["0x1237", exitBlock, entryBlock,
      reorg ? { ...exitBlock, hash: "0x" + word(7) } : exitBlock, receipt(retainedLaunchLogs), receipt(controlLogs)];
    const [request] = requests;
    assert.equal(request.method, "eth_call");
    assert.equal(request.params[0].to, ponsQuoter);
    const { args: [quote] } = decodeFunctionData({ abi, data: request.params[0].data });
    const isControl = quote.poolKey.currency1.toLowerCase() === controlContract;
    const atEntry = request.params[1].blockHash === entry.blockHash;
    if (quote.zeroForOne) assert.equal(atEntry, true);
    const blockHash = atEntry ? entry.blockHash : exit.blockHash;
    assert.deepEqual(request.params[1], { blockHash, requireCanonical: true });
    quoteCalls.push([quote.exactAmount, atEntry]);
    if (!quote.zeroForOne && isControl && (atEntry ? blockedEntry : illiquid)) {
      return [{ revertData: encodeErrorResult({ abi, errorName: "NotEnoughLiquidity", args: [controlPool] }) }];
    }
    const amount = quote.zeroForOne ? isControl ? 2000n : 1000n :
      BigInt(paperQuoteInputWei) * (isControl ? 95n : 102n) / 100n;
    return ["0x" + word(amount) + word(120_000)];
  };
  const compare = () => replayPaperPair({ publication, signalLaunch, sample, catalog, rpc });
  const measured = await compare();
  assert.equal(measured.status, "measured");
  assert.deepEqual(measured.forwardSample, {
    entry: { state: "finalized", reason: null }, exit: { state: "finalized", reason: null },
  });
  assert.equal(measured.signal.profitableBeforeTransactionCosts, true);
  assert.equal(measured.control.profitableBeforeTransactionCosts, false);
  assert.equal(measured.pairedDeltaPercentagePoints, 7);
  assert.deepEqual(quoteCalls, [[BigInt(paperQuoteInputWei), true], [1000n, true], [1000n, false],
    [BigInt(paperQuoteInputWei), true], [2000n, true], [2000n, false]]);
  assert.equal(measured.method, "pons_launch_recency_v2");
  blockedEntry = true;
  const blocked = await compare();
  assert.equal(blocked.control.status, "entry_blocked");
  assert.equal(blocked.control.entrySellCheck.status, "insufficient_pool_liquidity");
  assert.equal(blocked.control.exit, null);
  assert.equal(blocked.pairedDeltaPercentagePoints, null);
  blockedEntry = false;
  illiquid = true;
  const insufficient = await compare();
  assert.equal(insufficient.control.exit.status, "insufficient_pool_liquidity");
  assert.equal(insufficient.control.profitableBeforeTransactionCosts, null);
  assert.equal(insufficient.pairedDeltaPercentagePoints, null);
  reorg = true;
  const previousCalls = quoteCalls.length;
  assert.equal((await compare()).reason, "retained_anchor_changed");
  assert.equal(quoteCalls.length, previousCalls);
});

test("Alpha wallet activity reconciles exact token transfers across retained pools and keeps ambiguous receipts out", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const collector = new AlphaCollector(durableState(db));
  const { launch, data } = swapFixtures;
  const [launchTrade, buy, oldSell, sell] = data;
  const currentTime = sell.block.at + 1700;
  t.mock.method(Date, "now", () => currentTime);
  t.mock.method(globalThis, "fetch", () => { throw new Error("A stored wallet read must not request upstream data"); });
  const router = "0x" + "a".repeat(40);
  const alternateCaller = "0x" + "b".repeat(40);
  const poolB = "0x" + "c".repeat(64);
  function decodeTrade(entry, poolId, from, to) {
    const swap = { ...entry.log, topics: [v4Swap, poolId, "0x" + "0".repeat(24) + router.slice(2)] };
    const receipt = { ...entry.receipt, from, to, logs: entry.receipt.logs.map(log => log.logIndex === swap.logIndex ? swap : log) };
    return decodePoolSwap(swap, receipt, entry.block, { ...launch, pool: { ...launch.pool, id: poolId } });
  }
  const logs = [
    decodePoolSwap(launchTrade.log, launchTrade.receipt, launchTrade.block, launch),
    decodeTrade(buy, launch.pool.id, buy.receipt.from, router),
    decodeTrade(oldSell, launch.pool.id, alternateCaller),
    decodeTrade(sell, poolB, sell.receipt.from, router),
  ];
  assert.deepEqual(logs.map(row => row.exclusion), ["launch", null, null, null]);
  const poolRows = [launch.pool.id, poolB].map(poolId => signalRow(1, launch.launchedAt, {
    token: launch.id, contract: launch.contract, poolId,
  }));
  const top = { ...sell.block, hash: sell.log.blockHash };
  const snapshot = signalWindow(top.at, top.number, poolRows, { fromBlock: launch.block, rpcSource: "Pinax Robinhood Chain RPC + Robinhood Chain RPC" });
  collector.save({ head: top, reason: null, floor: 0 });
  const storeWindow = window => db.prepare("INSERT INTO alpha_activity_windows VALUES (?, ?, ?)")
    .run(window.observedAt, window.throughBlock, JSON.stringify(window));
  storeWindow(snapshot);
  for (const evidence of logs) {
    db.prepare("INSERT INTO alpha_activity_evidence VALUES (?, ?, ?, ?)").run(
      evidence.raw.log.transactionHash, evidence.raw.block.number, snapshot.observedAt, JSON.stringify(evidence));
  }
  const result = collector.wallets();
  assert.equal(result.state, "observed");
  assert.equal(result.id, null);
  assert.equal(result.poolId, null);
  assert.deepEqual(result.totals, { observedSwaps: 4, attributedSwaps: 2, unattributedSwaps: 1, excludedSwaps: 1, addresses: 1 });
  const [address] = result.rows;
  assert.equal(address.address, "0x2616ff4eddeb884a9a348235848182a0b7db76db");
  assert.notEqual(address.address, buy.receipt.from);
  assert.equal(address.buys, 1);
  assert.equal(address.sells, 1);
  assert.equal(address.pools.length, 2);
  assert.equal(address.poolGrossWei, (BigInt(logs[1].action.quoteWei) + BigInt(logs[3].action.quoteWei)).toString());
  assert.equal(address.swaps[0].transaction, sell.log.transactionHash);
  assert.equal(address.swaps[0].transactionFrom, sell.receipt.from);
  assert.equal(address.swaps[0].transactionTo, router);
  assert.equal(address.swaps[0].poolCaller, router);

  const origin = "https://terminal.example";
  const env = { ALPHA_COLLECTOR: { getByName: () => ({ fetch: (input, init) => collector.fetch(new Request(input, init)) }) } };
  const read = query => worker.fetch(new Request(origin + "/api/alpha/wallets" + query), env);
  assert.equal((await read("?poolId=" + poolB)).status, 400);
  assert.equal((await read("?id=" + launch.id + "&id=" + launch.id)).status, 400);
  const client = new Client({ name: "alpha-wallets-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
  }));
  t.after(() => client.close());
  const call = async args => {
    const mcp = await client.callTool({ name: "get_alpha_wallets", arguments: args });
    assert.equal(mcp.isError, undefined, JSON.stringify(mcp.content));
    const browser = await (await read("?" + new URLSearchParams(args))).json();
    assert.deepEqual(mcp.structuredContent, browser);
    return browser;
  };
  assert.deepEqual(await call({}), result);
  const scoped = await call({ id: launch.id, poolId: poolB });
  assert.equal(scoped.poolId, poolB);
  assert.deepEqual(scoped.totals, { observedSwaps: 1, attributedSwaps: 1, unattributedSwaps: 0, excludedSwaps: 0, addresses: 1 });
  assert.deepEqual(scoped.rows[0].pools, [{ id: launch.id, poolId: poolB }]);
  storeWindow({ ...snapshot, observedAt: snapshot.observedAt + 1, throughBlock: snapshot.throughBlock + 1, complete: false });
  const stale = await call({});
  assert.equal(stale.state, "stale");
  assert.equal(stale.coverage.throughBlock, result.coverage.throughBlock);
  assert.deepEqual(stale.rows, result.rows);
  assert.equal((await call({ id: "4663:0x" + "d".repeat(40) })).state, "unavailable");
});

test("the scheduled scanner drains a hot canonical window in minute batches across fallback and restart", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = durableState(db);
  const base = Date.UTC(2026, 11, 29, 14, 0);
  const hash = number => "0x" + number.toString(16).padStart(64, "0");
  const block = number => ({ number, hash: hash(number), at: base + (number - 100) * 8000, parentHash: hash(number - 1) });
  const original = swapFixtures.data[1];
  const launch = { ...swapFixtures.launch, block: 100, blockHash: hash(100), launchedAt: base };
  const verifiedTarget = block(300);
  const newer = block(320);
  let now = verifiedTarget.at + 11 * 60_000;
  let primaryLogRequests = 0;
  let divergences = 0;
  let calls = 0;
  let pass = 0;
  const receiptPasses = new Map();
  let changedBlock;
  const requestedReceipts = [];
  const requestedRanges = [];
  const trades = Array.from({ length: 180 }, (_, index) => {
    const number = index === 35 ? 154 : 120 + index;
    return { ...original.log, blockNumber: blockTag(number), blockHash: hash(number), transactionHash: hash(1000 + index),
      logIndex: blockTag(Number(index === 35)) };
  });
  trades.push({ ...trades.at(-1), blockNumber: blockTag(319), blockHash: hash(319), transactionHash: hash(2000), logIndex: "0x0" });
  const byTransaction = new Map(trades.map(log => [log.transactionHash, log]));
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const requests = JSON.parse(init.body);
    calls += requests.length;
    const fallback = new URL(url).hostname === "robinhood.rpc.pinax.network";
    if (!fallback && requests.some(({ method }) => method === "eth_getLogs") && ++primaryLogRequests === 1) {
      return new Response(null, { status: 429 });
    }
    return Response.json(requests.map(({ method, params, id }) => {
      if (method === "eth_chainId") return { id, result: blockTag(4663) };
      if (method === "eth_getBlockByNumber") {
        const number = params[0] === "finalized" ? newer.number : Number(params[0]);
        const header = block(number);
        if (number === changedBlock) {
          divergences++;
          header.hash = hash(9999);
        }
        return { id, result: { ...header, number: blockTag(number), timestamp: blockTag(header.at / 1000) } };
      }
      if (method === "eth_getLogs") {
        const from = Number(params[0].fromBlock);
        const to = Number(params[0].toBlock);
        requestedRanges.push([from, to]);
        return { id, result: trades.filter(log => Number(log.blockNumber) >= from && Number(log.blockNumber) <= to) };
      }
      assert.equal(method, "eth_getTransactionReceipt");
      requestedReceipts.push(params[0]);
      receiptPasses.set(params[0], pass);
      const log = byTransaction.get(params[0]);
      return { id, result: { ...original.receipt, transactionHash: log.transactionHash, blockHash: log.blockHash,
        logs: [log], to: "0x" + "a".repeat(40) } };
    }));
  });
  function collectorAt(head) {
    const instance = new AlphaCollector(state);
    instance.scan = async () => {};
    instance.collectMetadata = async () => {};
    instance.save({ head, reason: null, floor: 0 });
    db.prepare("INSERT OR REPLACE INTO alpha_checkpoints VALUES (?, ?)").run(head.number, JSON.stringify(head));
    return instance;
  }
  let collector = collectorAt(verifiedTarget);
  db.prepare("INSERT INTO alpha_launches VALUES (?, ?, ?, ?, ?, NULL)").run(1, launch.block, base, "{}", JSON.stringify(launch));
  db.prepare("INSERT INTO alpha_token_metadata VALUES (?, ?, ?, ?, ?)").run(launch.id, launch.evidenceId, launch.block, base,
    JSON.stringify(signalIdentity({ launchedAt: base, contract: launch.contract })));

  async function tick() {
    calls = 0;
    pass++;
    const before = requestedReceipts.length;
    await Promise.all([collector.collect(), collector.collect(), collector.collect()]);
    assert.ok(calls <= 112, `pass ${pass} made ${calls} JSON-RPC calls`);
    assert.ok(requestedReceipts.length - before <= 80);
  }

  await tick();
  assert.equal(primaryLogRequests, 1);
  const firstReceiptCount = requestedReceipts.length;
  assert.ok(firstReceiptCount > 0 && firstReceiptCount < 80);
  assert.ok(collector.activity().throughBlock < verifiedTarget.number);
  assert.equal(collector.activity().complete, false);
  assert.equal(collector.activity().rows[0].rank, null);
  assert.equal(collector.candidates().reason, "receipt_verification_pending");

  const replay = collector.activityReplay(collector.activityStatus().pending);
  changedBlock = replay.head.number;
  await assert.rejects(scanPoolActivity(verifiedTarget, [launch], now, alphaRpc, activityWindowMs, replay), /activity_checkpoint_changed/);
  assert.equal(divergences, 1);
  assert.equal(requestedReceipts.length, firstReceiptCount);
  changedBlock = undefined;

  const rangeStarts = [113];
  while (collector.activityStatus().pending && pass < 6) {
    const progress = collector.activityStatus().pending;
    assert.equal(progress.target.number, verifiedTarget.number);
    rangeStarts.push(progress.anchor.number + 1);
    now += 60_000;
    collector = collectorAt(newer);
    await tick();
    if (collector.activityStatus().pending) {
      assert.equal(collector.candidates().status, "partial");
      assert.equal(collector.activity().rows[0].rank, null);
    }
  }
  assert.equal(primaryLogRequests, 1);
  assert.equal(requestedReceipts.length, 180);
  assert.equal(new Set(requestedReceipts).size, 180);
  assert.equal(receiptPasses.get(hash(1034)), receiptPasses.get(hash(1035)));
  assert.equal(collector.activity().throughBlock, verifiedTarget.number);
  assert.equal(collector.activity().complete, true);
  assert.equal(collector.activity().rows[0].buys, 180);
  assert.equal(collector.candidates().status, "observed");
  assert.equal(collector.candidates().eligibleCount, 1);
  assert.equal(collector.activityStatus().pending, null);
  assert.equal(collector.latestCompleteActivity().head.number, verifiedTarget.number);

  now += 60_000;
  await tick();
  assert.equal(requestedReceipts.length, 180);
  now += 60_000;
  await tick();
  assert.equal(collector.activity().throughBlock, newer.number);
  assert.equal(requestedReceipts.length, 181);
  assert.equal(new Set(requestedReceipts).size, 181);
  assert.deepEqual(requestedRanges.map(([from]) => from), [...rangeStarts, 301]);

  now = newer.at + 31 * 60_000;
  assert.equal(collector.candidates().status, "stale");
  assert.equal(collector.candidates().eligibleCount, 0);
});

test("a changed frozen target discards its pending scan before receipt requests even with an unchanged prefix", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const collector = new AlphaCollector(durableState(db));
  const fixture = swapFixtures.data.at(-1).block;
  const target = { ...fixture, hash: "0x" + "1".repeat(64) };
  const anchor = swapFixtures.data.at(-2).block;
  const now = target.at + 120_000;
  t.mock.method(Date, "now", () => now);
  collector.save({ head: target, reason: null, floor: 0 });
  collector.saveActivityStatus({ checkedAt: now - 60_000, reason: null, pending: {
    target, anchor, fromBlock: swapFixtures.launch.block, source: "Robinhood Chain RPC",
    launches: [swapFixtures.launch], startedAt: now - 60_000,
  } });
  const requested = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => Response.json(JSON.parse(options.body).map(({ method, params, id }) => {
    requested.push([method, Number(params[0])]);
    assert.equal(method, "eth_getBlockByNumber");
    const block = Number(params[0]) === target.number ? fixture : anchor;
    return { id, result: { ...block, number: blockTag(block.number), timestamp: blockTag(block.at / 1000) } };
  })));
  await collector.collectActivity();
  assert.deepEqual(requested, [["eth_getBlockByNumber", target.number]]);
  assert.equal(collector.activityStatus().pending, null);
  assert.equal(collector.activityStatus().reason, "activity_checkpoint_changed");
  assert.equal(collector.candidates().eligibleCount, 0);
});

test("covered pools share finalized snapshots through HTTP and MCP across RPC failover and outage", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = durableState(db);
  const refreshes = [];
  state.waitUntil = promise => refreshes.push(promise);
  let collector = new AlphaCollector(state);
  const env = { ALPHA_COLLECTOR: { getByName: () => ({
    fetch: (input, options) => collector.fetch(new Request(input, options)),
  }) } };
  const market = curatedMarkets.find(entry => entry.id === "pepe-ethereum");
  const tip = 26_700_000;
  const blockTime = at / 1000;
  let now = at + 1_000;
  let upstream = 0;
  const endpoints = new Set([market.endpoint, market.fallback.endpoint]);
  const hex = (...values) => "0x" + values.map(word).join("");
  const log = { removed: false, address: market.pool, blockNumber: blockTag(tip), blockHash: hex(tip),
    transactionHash: hex(1), logIndex: "0x0", data: hex(0, 5n * 10n ** 18n, 1000n * 10n ** 18n, 0),
    topics: ["0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822"] };
  const calls = { "0x0dfe1681": hex(market.token), "0xd21220a7": hex(market.quoteToken),
    "0xc45a0155": hex(market.factory), "0x313ce567": hex(18), "0x06fdde03": textResult("Pepe"),
    "0x95d89b41": textResult("PEPE"), "0x18160ddd": hex(1000n * 10n ** 18n),
    "0x0902f1ac": hex(1000n * 10n ** 18n, 5n * 10n ** 18n, blockTime),
    ["0xe6a43905" + word(market.token) + word(market.quoteToken)]: hex(market.pool) };
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    upstream++;
    if (!endpoints.has(url)) return new Response(null, { status: 429 });
    return Response.json(JSON.parse(options.body).map(({ id, method, params }) => {
      if (method === "eth_chainId") return { id, result: "0x1" };
      if (method === "eth_getBlockByNumber") {
        const position = params[0] === "finalized" ? tip : Number(params[0]);
        return { id, result: { number: blockTag(position), timestamp: blockTag(blockTime - (tip - position)),
          hash: hex(position), parentHash: hex(position - 1) } };
      }
      if (method === "eth_getLogs") {
        assert.equal(Number(params[0].fromBlock), tip - market.lookback + 1);
        assert.equal(Number(params[0].toBlock), tip);
        return { id, result: [log] };
      }
      assert.equal(method, "eth_call");
      assert.deepEqual(params[1], { blockHash: log.blockHash, requireCanonical: true });
      assert.ok(Object.hasOwn(calls, params[0].data), params[0].data);
      return { id, result: calls[params[0].data] };
    }));
  });
  const origin = "https://terminal.example";
  const read = async (id = market.id) => (await worker.fetch(new Request(`${origin}/api/alpha/markets?id=${id}`), env)).json();
  assert.equal((await read()).markets[0].reason, "pending_collection");
  assert.equal(upstream, 0);
  await collector.collectMarkets();
  collector = new AlphaCollector(state);
  const snapshot = await read();
  assert.equal(snapshot.markets[0].source, market.source);
  assert.equal(snapshot.markets[0].identity.symbol, "PEPE");
  assert.equal(snapshot.markets[0].price.value, 0.005);
  assert.equal(snapshot.markets[0].marketCap, null);
  assert.equal(snapshot.markets[0].history.swaps[0].direction, "buy");
  assert.equal(snapshot.markets[0].anchor.hash, log.blockHash);
  const client = new Client({ name: "alpha-curated-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
  }));
  t.after(() => client.close());
  const beforeReads = upstream;
  const readMcp = async () => {
    const result = await client.callTool({ name: "get_alpha_markets", arguments: { id: market.id } });
    assert.equal(result.isError, undefined, JSON.stringify(result.content));
    return result.structuredContent;
  };
  assert.deepEqual(await readMcp(), snapshot);
  await collector.collectMarkets();
  assert.equal(upstream, beforeReads);
  now += 300_001;
  endpoints.delete(market.endpoint);
  await collector.collectMarkets();
  const backup = await read();
  assert.deepEqual(backup.markets[0], { ...snapshot.markets[0], source: market.fallback.source, receivedAt: now });
  assert.deepEqual(await readMcp(), backup);
  const getLive = () => worker.fetch(new Request(`${origin}/api/alpha/market-live?id=${market.id}`), env).then(response => response.json());
  const beforeLive = upstream;
  await getLive();
  await Promise.all(refreshes.splice(0));
  assert.equal(upstream, beforeLive);
  now += 20_001;
  const [first, second] = await Promise.all([getLive(), getLive()]);
  assert.deepEqual(first, backup);
  assert.deepEqual(second, backup);
  const queued = refreshes.splice(0);
  assert.equal(queued[0], queued[1]);
  await Promise.all(queued);
  const refreshed = await read();
  assert.equal(refreshed.markets[0].receivedAt, now);
  assert.deepEqual(refreshed.markets[0].history.swaps, backup.markets[0].history.swaps);
  assert.deepEqual(await readMcp(), refreshed);
  now += 300_001;
  endpoints.delete(market.fallback.endpoint);
  await collector.collectMarkets();
  const retained = await read();
  assert.deepEqual(retained.markets[0], { ...refreshed.markets[0], state: "stale", reason: "rpc_rate_limited" });
  assert.deepEqual(await readMcp(), retained);
});

test("current and legacy launch receipts retain identities and only map a verified same-transaction pool", () => {
  const direct = decodeLaunch(log, { number: launchBlock, hash: log.blockHash, at }, receiptLogs);
  assert.equal(direct.id, "4663:0x33e2cc4a7db130b1c3e40c242a774d21e69cfd2f");
  assert.equal(direct.pool.id, "0x35c56d4e158b43404963ca557bc923c59630d184bece0fa1847c8a532afe93ec");
  assert.equal(direct.quoteAddress, "0x" + "0".repeat(40));
  assert.equal(decodeLaunch(log, { number: launchBlock, hash: log.blockHash, at }).pool, null);
  assert.equal(decodeLaunch({ ...log, address: "0x" + "a".repeat(40) },
    { number: launchBlock, hash: log.blockHash, at }, receiptLogs), null);
  const v2 = fixtures.v2;
  const legacy = decodeLaunch(v2.log, { number: Number(v2.log.blockNumber), hash: v2.log.blockHash, at: v2.at }, v2.receiptLogs);
  assert.equal(legacy.protocol, "pons-v2");
  assert.ok(legacy.curve);
  assert.equal(legacy.pool, null);
  const swap = fixtures.tendies;
  assert.equal(decodeLaunch(swap.log, { number: Number(swap.log.blockNumber), hash: swap.log.blockHash, at: swap.at }), null);
});

test("recorded native ETH swap receipts preserve buy and sell direction without ranking ambiguous flows", () => {
  const { launch, data } = swapFixtures;
  const decoded = data.map(({ log, receipt, block }) => decodePoolSwap(log, receipt, block, launch));
  assert.deepEqual(decoded.map(item => item.exclusion), ["launch", null, "launch_submitter", null]);
  assert.equal(decoded[1].action.direction, "buy");
  assert.equal(decoded[1].action.quoteWei, "2323440000000000");
  assert.equal(decoded[3].action.direction, "sell");
  assert.equal(decoded[3].action.tokenDeltaRaw, "-1346347592529140927696634");
  assert.equal(decoded[3].action.quoteWei, "2277363611872586");

  const { log, receipt, block: head } = data.at(-1);
  assert.throws(() => decodePoolSwap(log, { ...receipt, blockHash: "0x" + "0".repeat(64) }, head, launch), /unverified_pool_swap/);
  const scan = { fromAt: launch.launchedAt, fromBlock: launch.block, observedAt: head.at + 2000,
    complete: true, logs: decoded };
  const routed = data[2];
  const ambiguous = decodePoolSwap(routed.log, { ...routed.receipt, from: data[1].receipt.from,
    logs: [...routed.receipt.logs, { ...routed.log, logIndex: "0xff" }],
  }, routed.block, launch);
  assert.equal(ambiguous.exclusion, "complex_route");
  const routedObservation = decodePoolSwap(routed.log, { ...routed.receipt, from: data[1].receipt.from,
    logs: [...routed.receipt.logs, { ...routed.log, logIndex: "0xff" }],
  }, routed.block, launch, { includeSignalExclusions: true });
  assert.equal(routedObservation.exclusion, "complex_route");
  assert.equal(routedObservation.action.direction, "sell");
  const report = summarizePoolActivity(head, [launch], { ...scan, logs: [decoded[0], decoded[1], ambiguous, decoded[3]] });
  assert.equal(report.rows[0].excluded, 2);
  assert.equal(report.rows[0].netWei, "46076388127414");
  assert.equal(report.rows[0].rank, null);
  assert.equal(report.rows[0].unrankedReason, "ambiguous_flow");
  const secondBuy = { ...decoded[1], action: { ...decoded[1].action, evidenceId: "fixture-second-buy" } };
  const simple = summarizePoolActivity(head, [launch], { ...scan, logs: [decoded[0], decoded[1], secondBuy, decoded[3]] });
  assert.equal(simple.rows[0].rank, 1);
  assert.equal(simple.rows[0].buys, 2);
  assert.equal(simple.rows[0].excluded, 1);
  const reduced = summarizePoolActivity(head, [launch], { ...scan, complete: false, reduced: true,
    logs: [decoded[0], decoded[1], secondBuy, decoded[3]] });
  assert.equal(reduced.reason, "coverage_budget");
  assert.equal(reduced.rows[0].rank, null);
  assert.equal(reduced.rows[0].unrankedReason, "incomplete_window");
});

test("the recent Alpha tape coalesces requests, deduplicates the overlap and drops orphaned observations", async () => {
  const { launch, data } = swapFixtures;
  const sell = data.at(-1);
  let head = sell.block.number - 1;
  let now = sell.block.at + 1000;
  let replacement = null;
  let failLogs = false;
  const requests = [];
  const first = data[0].block;
  const rpc = async entries => entries.map(({ method, params }) => {
    if (method === "eth_chainId") return "0x1237";
    if (method === "eth_getBlockByNumber") {
      const number = params[0] === "latest" ? head : Number(params[0]);
      const preceding = data.findLast(row => row.block.number <= number)?.block ?? first;
      const block = data.find(row => row.block.number === number)?.block ?? {
        number, at: preceding.at + Math.floor((number - preceding.number) / 10) * 1000, parentHash: first.hash,
        hash: "0x" + word(number),
      };
      return { number: blockTag(number), timestamp: blockTag(block.at / 1000), parentHash: block.parentHash,
        hash: replacement?.number === number ? replacement.hash : block.hash };
    }
    if (method === "eth_getLogs") {
      if (failLogs) throw new Error("rpc_unavailable");
      const [{ fromBlock, toBlock }] = params;
      requests.push(Number(fromBlock));
      const source = replacement ? data.slice(0, -1) : data;
      return [...source, source[1]].map(row => row.log).filter(log => Number(log.blockNumber) >= Number(fromBlock) &&
        Number(log.blockNumber) <= Number(toBlock));
    }
    return data.find(row => row.log.transactionHash === params[0])?.receipt;
  });
  const tape = new RobinhoodTape({ now: () => now, providers: [{ name: "Robinhood Chain RPC", rpc }] });
  const [sample, joined] = await Promise.all([tape.read(launch), tape.read(launch)]);
  assert.deepEqual(joined, sample);
  assert.equal(sample.totals.buys, 2);
  assert.equal(sample.totals.sells, 1);
  assert.equal(sample.totals.excluded, 0);
  assert.equal(sample.totals.signalExcluded, 2);
  assert.equal(sample.swaps[0].signalExclusion, "launch_submitter");
  assert.deepEqual(requests, [launch.block]);
  assert.deepEqual(await tape.read(launch), sample);
  assert.equal(requests.length, 1);

  now += 12_000;
  head = sell.block.number + 1;
  const next = await tape.read(launch);
  assert.equal(next.swaps.length, 4);
  assert.equal(next.swaps[0].direction, "sell");
  assert.equal(next.swaps[1].evidenceId, sample.swaps[0].evidenceId);
  assert.equal(next.coverage.throughBlock, head);
  assert.equal(next.totals.netWei, "1");
  assert(requests[1] > launch.block);

  now += 12_000;
  failLogs = true;
  const delayed = await tape.read(launch);
  assert.equal(delayed.state, "stale");
  assert.equal(delayed.coverage.observedAt, next.coverage.observedAt);
  assert.deepEqual(delayed.swaps, next.swaps);

  now += 17_000;
  replacement = { number: head, hash: "0x" + "f".repeat(64) };
  head += 300;
  const reorganized = await tape.read(launch);
  assert.equal(reorganized.state, "unavailable");
  assert.equal(reorganized.reason, "chain_reorganization");
  assert.equal(reorganized.swaps.length, 0);
  assert.equal(tape.cached(launch).coverage, null);
});

test("the Alpha tape reads through HTTP and MCP share the cache and a cold MCP read queues the refresh", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = durableState(db);
  const pending = [];
  state.waitUntil = promise => pending.push(promise);
  const collector = new AlphaCollector(state);
  const { launch, data } = swapFixtures;
  const { block } = data[0];
  db.prepare("INSERT INTO alpha_launches VALUES (?, ?, ?, ?, ?, NULL)").run(1, launch.block, launch.launchedAt, "{}", JSON.stringify(launch));
  let upstreamCalls = 0;
  const upstream = async entries => {
    upstreamCalls++;
    return entries.map(({ method }) => method === "eth_chainId" ? "0x1237" : method === "eth_getLogs" ? [] : {
      number: blockTag(block.number), timestamp: blockTag(block.at / 1000), hash: block.hash, parentHash: block.parentHash,
    });
  };
  collector.recentSwaps = new RobinhoodTape({ now: () => block.at + 1000, providers: [{ name: "Robinhood Chain RPC", rpc: upstream }] });
  const origin = "https://terminal.example";
  const env = { ALPHA_COLLECTOR: { getByName: () => ({ fetch: (input, options) => collector.fetch(new Request(input, options)) }) } };
  const client = new Client({ name: "alpha-tape-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
  }));
  t.after(() => client.close());
  const read = () => client.callTool({ name: "get_alpha_tape", arguments: { id: launch.id } });
  const cold = await read();
  assert.equal(cold.structuredContent.reason, "waiting_for_head");
  assert.equal(pending.length, 1);
  await pending[0];
  const requestCount = upstreamCalls;
  const browser = await (await worker.fetch(new Request(origin + "/api/alpha/tape?id=" + launch.id), env)).json();
  assert.equal(browser.state, "observed");
  assert.equal(browser.coverage.basis, "latest");
  assert.equal(browser.swaps.length, 0);
  assert.deepEqual((await read()).structuredContent, browser);
  assert.equal(upstreamCalls, requestCount);
});

test("the Alpha RPC adapter validates an unwrapped single-request response", async () => {
  const request = { method: "eth_chainId", params: [] };
  assert.deepEqual(await alphaRpc([request], async () => Response.json({ id: 0, result: "0x1237" })), ["0x1237"]);
  await assert.rejects(alphaRpc([request], async () => Response.json({ id: 1, result: "0x1237" })), /rpc_incomplete/);
  const failure = async () => Response.json({ id: 0, error: { code: -32000 } });
  const contractRead = { method: "eth_call", params: [], allowFailure: true };
  assert.deepEqual(await alphaRpc([contractRead], failure), [null]);
  await assert.rejects(alphaRpc([{ ...contractRead, allowFailure: false }], failure), /rpc_incomplete/);
});

test("token research separates opening, observed prices and FDV from circulating value and executable depth", () => {
  const launch = decodeLaunch(log, { number: launchBlock, hash: log.blockHash, at }, receiptLogs);
  const actual = swapFixtures.data.map(({ log, receipt, block }) => decodePoolSwap(log, receipt, block, swapFixtures.launch))
    .flatMap(item => item.action ? [item.action] : []);
  const now = actual.at(-1).at + 2000;
  const metadata = { decimals: 18, totalSupplyRaw: (1_000_000_000n * 10n ** 18n).toString(), blockAt: now,
    sourceUrl: launch.sourceUrl };
  const opening = tokenMarket(launch, { relatedLogs: receiptLogs }, metadata, [], now);
  assert.equal(opening.series.length, 1);
  assert.equal(opening.opening.kind, "opening_reference");
  assert.equal(opening.opening.evidenceId, launch.evidenceId);
  assert.equal(opening.latest, null);
  assert.equal(opening.estimatedFdv, null);
  const market = tokenMarket(swapFixtures.launch, { relatedLogs: [] }, metadata, actual, now);
  assert.equal(market.latest.kind, "swap_mark");
  assert.equal(market.latest.evidenceId, actual.at(-1).evidenceId);
  assert.equal(market.series.length, actual.length);
  assert.equal(market.estimatedFdv.basis, "reported_total_supply_times_pool_mark");
  assert.equal(market.marketCap, null);
  assert.equal(market.depth, null);
  const stale = tokenMarket(swapFixtures.launch, { relatedLogs: [] }, metadata, actual, now + marketMaxAge);
  assert.equal(stale.priceState, "stale");
  assert.equal(stale.latest.at, market.latest.at);
  assert.equal(stale.estimatedFdv, null);
  const unsupported = tokenMarket({ ...launch, quoteAddress: launch.contract }, { relatedLogs: [] }, metadata, actual, now);
  assert.equal(unsupported.reason, "pool_price_not_covered");
  assert.deepEqual(unsupported.series, []);
});

test("Alpha serves retained launches and replay through HTTP and MCP across duplicate logs, restart and reorg", async t => {
  const launchBlock = Number(fixtures.v3.log.blockNumber) + 1;
  const log = { ...fixtures.v3.log, blockNumber: blockTag(launchBlock) };
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = durableState(db);
  let collector = new AlphaCollector(state);
  const env = { ALPHA_COLLECTOR: { getByName: () => ({
    fetch: (input, options) => collector.fetch(new Request(input, options)),
  }) } };
  let now = at + 5000;
  let tip = launchBlock - 1;
  let wrongChain = false;
  let reorganized = false;
  let insufficientResponse = false;
  let primaryRateLimited = true;
  let fallbackCalls = 0;
  let primaryCalls = 0;
  let upstream = 0;
  const normalHash = n => "0x" + n.toString(16).padStart(64, "0");
  const hash = n => n === launchBlock ? (!reorganized ? log.blockHash : normalHash(n * 2)) : normalHash(n);
  const block = n => ({ number: blockTag(n), timestamp: blockTag(at / 1000 + Math.sign(n - launchBlock)),
    hash: hash(n), parentHash: hash(n - 1) });
  const logoCid = "bafkreigfxgxza4zvfrvwl37vfbgp3lfnxjb2yekvddqlqim67meghgvwgq";
  const profile = { imageUrl: `https://gateway.pinata.cloud/ipfs/${logoCid}`,
    links: [{ platform: "X", url: "https://x.com/fixturecoin" }] };
  const socialGetter = encodeAbiParameters(parseAbiParameters("string, string, string, string, string"),
    ["https://x.com/fixturecoin?tracking=1", "https://t.me.example.net/fixturecoin", "javascript:alert(1)", "https://127.0.0.1/path", ""]);
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    upstream++;
    if (new URL(url).hostname === "robinhood.rpc.pinax.network") fallbackCalls++;
    else {
      primaryCalls++;
      if (primaryRateLimited) return new Response(null, { status: 429 });
    }
    const batch = JSON.parse(options.body);
    return Response.json(batch.map(({ id, method, params }) => {
      let result;
      if (method === "eth_chainId") result = wrongChain ? "0x1" : "0x1237";
      if (method === "eth_getBlockByNumber") result = block(["finalized", "safe"].includes(params[0]) ? tip : Number(params[0]));
      if (method === "eth_call") {
        assert.equal(params[1], "safe");
        result = {
          "0x06fdde03": textResult("Fixture\u202E Coin"), "0x95d89b41": textResult("FC"),
          "0x313ce567": "0x" + word(18), "0x18160ddd": "0x" + word(1_000_000_000n * 10n ** 18n),
          [toFunctionSelector("logo()")]: textResult(`ipfs://${logoCid}`), [toFunctionSelector("socials()")]: socialGetter,
        }[params[0].data];
      }
      if (method === "eth_getLogs") {
        if (params[0].topics[0] === v4Swap) return { id, result: [] };
        assert.equal(params[0].address, ponsV3.emitter);
        if (insufficientResponse) return { id, error: { code: -32000 } };
        result = !reorganized && Number(params[0].fromBlock) <= launchBlock && Number(params[0].toBlock) >= launchBlock ? [log, log] : [];
      }
      if (method === "eth_getTransactionReceipt") result = {
        status: "0x1", blockHash: log.blockHash, transactionHash: log.transactionHash, logs: [...receiptLogs, log],
      };
      return { id, result };
    }));
  });
  const endpoint = "https://terminal.example";
  const api = async (path, query = "") => (await worker.fetch(new Request(endpoint + "/api/alpha/" + path + query), env)).json();
  const tokenId = "4663:0x33e2cc4a7db130b1c3e40c242a774d21e69cfd2f";
  const tokenQuery = "?" + new URLSearchParams({ id: tokenId });
  assert.equal((await api("launches")).reason, "pending_collection");
  assert.equal((await api("token", tokenQuery)).reason, "pending_collection");
  assert.equal(upstream, 0);
  await collector.collect();
  assert.equal((await api("launches")).coverage.throughBlock, tip);
  assert.ok(fallbackCalls > 0);
  primaryRateLimited = false;

  now += 60_000;
  tip++;
  wrongChain = true;
  const primaryCallsInCooldown = primaryCalls;
  await collector.collect();
  assert.equal(primaryCalls, primaryCallsInCooldown);
  assert.equal((await api("launches")).coverage.throughBlock, tip - 1);
  assert.equal((await api("launches")).reason, "wrong_chain");
  now += 60_000;
  wrongChain = false;
  insufficientResponse = true;
  const fallbacksBeforeIncompleteWindow = fallbackCalls;
  await collector.collect();
  assert.ok(fallbackCalls > fallbacksBeforeIncompleteWindow);
  assert.equal((await api("launches")).coverage.throughBlock, tip - 1);
  now += 60_000;
  insufficientResponse = false;
  await Promise.all([collector.collect(), collector.collect()]);
  const list = await api("launches");
  assert.equal(list.launches.length, 1);
  assert.equal(list.launches[0].launchedAt, at);
  assert.equal(list.launches[0].receivedAt, now);
  assert.equal(list.launches[0].identity.name, "Fixture Coin");
  assert.equal(list.revision, 1);
  assert.equal((await api("launches", "?since=" + (at + 1))).launches.length, 0);
  assert.equal((await api("launches", "?page=bad")).reason, "invalid_cursor");

  const client = new Client({ name: "alpha-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint + "/mcp"), {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
  }));
  t.after(() => client.close());
  const beforeReads = upstream;
  collector = new AlphaCollector(state);
  const catalog = await client.callTool({ name: "get_token_launches" });
  assert.equal(catalog.isError, undefined, JSON.stringify(catalog.content));
  assert.deepEqual(catalog.structuredContent, list);
  const activity = (await client.callTool({ name: "get_alpha_activity" })).structuredContent;
  assert.deepEqual(activity, await api("activity"));
  assert.equal(activity.rows[0].rank, null);
  assert.equal(activity.rows[0].unrankedReason, "fewer_than_two_buys");
  const token = await client.callTool({ name: "get_alpha_token", arguments: { id: tokenId } });
  assert.equal(token.isError, undefined, JSON.stringify(token.content));
  assert.deepEqual(token.structuredContent, await api("token", tokenQuery));
  assert.equal(token.structuredContent.metadata.symbol, "FC");
  assert.deepEqual(token.structuredContent.metadata.profile, profile);
  assert.equal(list.launches[0].identity.imageUrl, profile.imageUrl);
  assert.equal(token.structuredContent.metadata.finality, "safe");
  assert.equal(token.structuredContent.metadata.blockHash, log.blockHash);
  assert.equal(token.structuredContent.evidenceCursor, list.revision);
  assert.equal(token.structuredContent.market.opening.kind, "opening_reference");
  assert.equal(token.structuredContent.market.latest, null);
  assert.equal(token.structuredContent.profileReason, "project_description_unavailable");
  const invalid = await worker.fetch(new Request(endpoint + "/api/alpha/token?id=FC"), env);
  assert.equal(invalid.status, 400);
  const first = (await client.callTool({ name: "get_alpha_events", arguments: { after: 0 } })).structuredContent;
  assert.deepEqual(first, await api("events", "?after=0"));
  assert.equal(first.events[0].kind, "token.launched");
  assert.equal(upstream, beforeReads);

  now += 60_000;
  insufficientResponse = true;
  await collector.collect();
  const afterBackfillFailure = await api("launches");
  assert.equal(afterBackfillFailure.coverage.throughBlock, tip);
  assert.equal(afterBackfillFailure.coverage.fromBlock, list.coverage.fromBlock);
  assert.equal(afterBackfillFailure.reason, "limited_protocol_coverage");
  insufficientResponse = false;

  reorganized = true;
  now += 60_000;
  await collector.collect();
  assert.deepEqual((await api("launches")).launches, []);
  const corrected = (await client.callTool({ name: "get_alpha_token", arguments: { id: tokenId } })).structuredContent;
  assert.deepEqual(corrected, await api("token", tokenQuery));
  assert.equal(corrected.state, "unavailable");
  assert.equal(corrected.metadata, null);
  assert.equal((await api("activity")).rows.length, 0);
  const changes = await api("events", "?after=" + first.nextCursor);
  assert.equal(changes.events[0].kind, "signal.corrected");
  assert.equal(changes.events[0].evidence.originalCursor, first.nextCursor);
  assert.equal((await api("events", "?after=" + changes.nextCursor)).events.length, 0);
});

test("Pons and tracked markets share one bounded DEX slot and a restart-safe provider backoff", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = durableState(db);
  let collector = new AlphaCollector(state);
  collector.save({ ...collector.status(), head: { number: launchBlock, at: now, hash: log.blockHash } });
  const sample = decodeLaunch(log, { number: launchBlock, hash: log.blockHash, at }, receiptLogs);
  const insert = db.prepare("INSERT INTO alpha_launches VALUES (?, ?, ?, '{}', ?, NULL)");
  const launches = Array.from({ length: 725 }, (_, i) => {
    const contract = "0x" + String(i + 1).padStart(40, "0");
    const pool = { ...sample.pool, id: "0x" + String(i + 10).padStart(64, "0") };
    const launch = { ...sample, id: "4663:" + contract, contract, pool, launchedAt: now - i, receivedAt: now, backfill: false };
    const cursor = collector.event("launch.observed", sample.block, now, {});
    insert.run(cursor, sample.block, launch.launchedAt, JSON.stringify(launch));
    return launch;
  });
  const launch = launches[0];
  const pair = { chainId: "robinhood", pairAddress: launch.pool.id.toUpperCase(), baseToken: { address: launch.contract },
    quoteToken: { address: launch.quoteAddress }, marketCap: 100_000, fdv: 200_000,
    liquidity: { usd: 1_000 }, volume: { h24: 0 } };
  let limited = false;
  const [robinhoodMarket, ethereumMarket, ...solanaMarkets] = curatedMarkets;
  const requests = [];
  const fetcher = t.mock.method(globalThis, "fetch", async url => {
    const [network, ids] = new URL(url).pathname.split("/").slice(-2);
    requests.push(network);
    if (network === "ethereum") {
      assert.equal(ids, ethereumMarket.pool);
      if (limited) return new Response(null, { status: 429, headers: { "Retry-After": "7200" } });
      return Response.json({ pairs: [] });
    }
    if (network === "solana") {
      assert.deepEqual(ids.split(","), solanaMarkets.flatMap(row => row.researchVenue ?
        [row.pool, row.researchVenue.pool] : [row.pool]));
      return Response.json({ pairs: [] });
    }
    assert.equal(network, "robinhood");
    assert.deepEqual(ids.split(","), [robinhoodMarket.pool, ...launches.slice(0, 25).map(row => row.pool.id)]);
    return Response.json({ pairs: [
      { ...pair, chainId: "ethereum", marketCap: 1 },
      { ...pair, baseToken: pair.quoteToken, quoteToken: pair.baseToken, marketCap: 2 },
      { ...pair, quoteToken: { address: launches[1].contract }, marketCap: 3 },
      { ...pair, pairAddress: launches[25].pool.id, baseToken: { address: launches[25].contract }, marketCap: 4 },
      { ...pair, pairAddress: robinhoodMarket.pool, baseToken: { address: robinhoodMarket.token },
        quoteToken: { address: robinhoodMarket.quoteToken }, marketCap: 500_000 },
      pair,
    ] });
  });
  await Promise.all([collector.collectPoolSnapshots(), collector.collectPoolSnapshots()]);
  await collector.collectPoolSnapshots();
  assert.equal(fetcher.mock.callCount(), 1);
  assert.equal(collector.markets({ id: robinhoodMarket.id }).markets[0].snapshot.marketCapUsd, 500_000);
  const env = { ALPHA_COLLECTOR: { getByName: () => ({ fetch: (url, init) => collector.fetch(new Request(url, init)) }) } };
  const origin = "https://terminal.test";
  const read = async query => (await worker.fetch(new Request(origin + "/api/alpha/launches?" + query), env)).json();
  assert.equal((await read("limit=26")).launches[0].marketSnapshot, undefined);
  const result = await read("limit=26&includeMarketSnapshots=true");
  assert.equal(result.marketCoverage.state, "available");
  assert.equal(result.launches.filter(row => row.marketSnapshot).length, 1);
  const market = result.launches[0].marketSnapshot;
  assert.equal(market.marketCapUsd, 100_000);
  assert.equal(market.fdvUsd, 200_000);
  assert.equal(market.volume24hUsd, 0);
  assert.equal(market.change24hPercent, null);
  const client = new Client({ name: "alpha-launch-markets-test", version: "1" });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), {
    fetch: (request, init) => worker.fetch(new Request(request, init), env),
  }));
  const reply = await client.callTool({ name: "get_token_launches", arguments: { limit: 26, includeMarketSnapshots: true } });
  assert.equal(reply.isError, undefined, JSON.stringify(reply.content));
  assert.deepEqual(reply.structuredContent, result);
  assert.equal(fetcher.mock.callCount(), 1);
  now += 5 * 60_000;
  limited = true;
  await collector.collectPoolSnapshots();
  const retryAt = now + 2 * 60 * 60_000;
  collector = new AlphaCollector(state);
  for (let minute = 0; minute < 120; minute++) {
    await collector.collectPoolSnapshots();
    now += 60_000;
  }
  assert.equal(fetcher.mock.callCount(), 2);
  now -= 60_000;
  const delayed = await read("limit=1&includeMarketSnapshots=true");
  assert.deepEqual(delayed.launches[0].marketSnapshot, { ...market, state: "stale" });
  assert.deepEqual(delayed.marketCoverage, { state: "stale", retrievedAt: market.retrievedAt, reason: "rate_limited", retryAt });
  const delayedReply = await client.callTool({ name: "get_token_launches", arguments: { limit: 1, includeMarketSnapshots: true } });
  assert.deepEqual(delayedReply.structuredContent, delayed);
  assert.equal(collector.markets({ id: robinhoodMarket.id }).markets[0].snapshot.state, "stale");
  assert.equal(fetcher.mock.callCount(), 2);
  now = retryAt;
  limited = false;
  await collector.collectPoolSnapshots();
  now += 5 * 60_000;
  await collector.collectPoolSnapshots();
  now += 5 * 60_000;
  await collector.collectPoolSnapshots();
  assert.deepEqual(requests, ["robinhood", "ethereum", "ethereum", "solana", "robinhood"]);
  const recovered = await read("limit=1&includeMarketSnapshots=true");
  assert.deepEqual(recovered.marketCoverage, { state: "available", retrievedAt: now, reason: null });
});

test("a deployment inherits the previous Pons throttling window before probing DEX Screener", async t => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const state = durableState(db);
  const fetcher = t.mock.method(globalThis, "fetch", async () => assert.fail("the previous throttle still applies"));
  const collector = new AlphaCollector(state);
  const checkedAt = now - 10 * 60_000;
  db.prepare("INSERT INTO alpha_status VALUES ('launch-pool-snapshots', ?)").run(JSON.stringify({
    checkedAt, reason: "rate_limited", retryAt: checkedAt + 15 * 60_000, retrievedAt: null, snapshots: {},
  }));
  await collector.collectPoolSnapshots();
  const restarted = new AlphaCollector(state);
  await restarted.collectPoolSnapshots();
  assert.equal(fetcher.mock.callCount(), 0);
  assert.deepEqual(restarted.launches({ includeMarketSnapshots: true }).marketCoverage, {
    state: "unavailable", retrievedAt: null, reason: "rate_limited", retryAt: checkedAt + 60 * 60_000,
  });
});

test("wallet leaders refresh on a bounded schedule and preserve one snapshot across browser and MCP", async t => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const state = durableState(sqlite);
  const collector = new AlphaCollector(state);
  const address = "EqEdxrpkb2X85xzhMgbMSQeomzTo4La9N1KvJfvCRafk";
  let now = Date.UTC(2026, 11, 30, 0, 35);
  t.mock.method(Date, "now", () => now);
  const hour = 60 * 60_000;
  let polls = 0;
  const logs = t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "https://pumpdata.fun/wallets/top?followable=1&limit=12");
    assert.equal(init.redirect, "manual");
    polls++;
    if (polls === 1) {
      assert.equal(new AlphaCollector(state).walletLeadersRecord().retryAt, now + 55 * 60_000);
    }
    if (polls === 2) return new Response(null, { status: 429, headers: { "Retry-After": "10800" } });
    if (polls === 3) return new Response(null, { status: 302, headers: { Location: "https://elsewhere.example" } });
    if (polls === 4) return new Response(null, { status: 403 });
    if (polls === 5) return new Response(null, { status: 503 });
    if (polls === 6) return new Response(null, { status: 503 });
    return Response.json({ sort: "own", followable_only: true, total: 380, wallets: [
      { rank: 1, address, pnl_sol: 123.25, coins: 18, recent: { median_hold_s: 895 }, follower: { arbitrary: 1 } },
    ] });
  });
  const env = { ALPHA_COLLECTOR: { getByName: () => ({
    fetch: (url, init) => collector.fetch(new Request(url, init)),
  }) } };
  const origin = "https://terminal.example";
  const read = (path = "/api/alpha/wallet-leaders") => worker.fetch(new Request(origin + path), env);
  assert.equal((await (await read()).json()).state, "unavailable");
  assert.equal((await read("/api/alpha/wallet-leaders?window=30d")).status, 400);
  assert.equal(polls, 0);
  const collect = () => collector.fetch(new Request("https://alpha/collect-wallet-leaders", { method: "POST" }));
  await Promise.all([collect(), collect()]);
  assert.equal(polls, 1);
  const observed = await (await read()).json();
  assert.equal(observed.state, "observed");
  assert.equal(observed.window, "lifetime");
  assert.equal(observed.retrievedAt, now);
  assert.deepEqual(observed.rows, [{ rank: 1, address, netFlowSol: 123.25, coins: 18, recentMedianHoldSeconds: 895,
    sourceUrl: "https://pumpdata.fun/wallet/" + address }]);
  const lookup = sqlite.prepare("EXPLAIN QUERY PLAN SELECT payload FROM alpha_status WHERE key = 'wallet-leaders'").all();
  assert.match(lookup[0].detail, /SEARCH .* USING INDEX/);
  const client = new Client({ name: "wallet-leaderboard-fixture", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), {
    fetch: (input, init) => worker.fetch(new Request(input, init), env),
  }));
  t.after(() => client.close());
  const result = await client.callTool({ name: "get_alpha_wallet_leaders", arguments: {} });
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent, observed);
  assert.equal(polls, 1);
  now += hour / 2;
  await new AlphaCollector(state).refreshWalletLeaders();
  assert.equal(polls, 1);
  now += hour / 2;
  await collect();
  const stale = await (await read()).json();
  assert.equal(stale.state, "stale");
  assert.equal(stale.reason, "rate_limited");
  assert.equal(stale.retrievedAt, observed.retrievedAt);
  assert.deepEqual(stale.rows, observed.rows);
  const restarted = new AlphaCollector(state);
  const throttleAt = now;
  now += 2 * hour + hour / 2;
  await restarted.refreshWalletLeaders();
  assert.equal(polls, 2);
  assert.equal(restarted.walletLeadersRecord().retryAt, throttleAt + 3 * hour);

  now += hour / 2;
  await restarted.refreshWalletLeaders();
  assert.equal(polls, 3);
  assert.equal(restarted.walletLeadersRecord().reason, "unexpected_redirect");
  assert.equal(restarted.walletLeadersRecord().retryAt, now + 2 * hour);

  now += 2 * hour;
  await restarted.refreshWalletLeaders();
  assert.equal(polls, 4);
  assert.equal(restarted.walletLeadersRecord().reason, "source_denied");
  assert.equal(restarted.walletLeadersRecord().retryAt, now + 24 * hour);
  now += 23 * hour;
  await restarted.refreshWalletLeaders();
  assert.equal(polls, 4);

  now += hour;
  await restarted.refreshWalletLeaders();
  assert.equal(polls, 5);
  assert.equal(restarted.walletLeadersRecord().reason, "source_unavailable");
  assert.equal(restarted.walletLeadersRecord().retryAt, now + 8 * hour);
  now += 8 * hour;
  await restarted.refreshWalletLeaders();
  assert.equal(polls, 6);
  assert.equal(restarted.walletLeadersRecord().retryAt, now + 16 * hour);
  assert.equal(logs.mock.callCount(), 4);
  assert.deepEqual((await (await read()).json()).rows, observed.rows);

  now += 16 * hour;
  await restarted.refreshWalletLeaders();
  assert.equal(polls, 7);
  assert.equal(restarted.walletLeadersRecord().failures, 0);
  assert.equal(restarted.walletLeadersRecord().retryAt, now + 55 * 60_000);
  assert.equal((await (await read()).json()).state, "observed");
});
