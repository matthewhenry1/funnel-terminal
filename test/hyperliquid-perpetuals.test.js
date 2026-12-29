import assert from "node:assert/strict";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker, { MarketCollector } from "../src/index.js";
import { applyBookDiff, unpackBookDiff } from "../src/market/hyperliquid-book.js";
import { deflateRawSync } from "node:zlib";

const epoch = Date.UTC(2026, 11, 28, 18, 35);
const hour = 3_600_000;

test("the same perpetual adapter serves distinct ANT, NVDA and BTC markets in the browser and MCP", async t => {
  t.mock.method(Date, "now", () => epoch);
  const upstream = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://api.hyperliquid.xyz/info");
    const request = JSON.parse(init.body);
    switch (request.type) {
      case "metaAndAssetCtxs":
        if (request.dex === "") return Response.json([{ universe: [{ name: "BTC" }] }, [{ markPx: "49002" }]]);
        assert.equal(request.dex, "xyz");
        return Response.json([{ universe: [{ name: "xyz:NVDA" }, { name: "xyz:ANT" }] },
          [{ markPx: "120" }, { markPx: "154.45", oraclePx: "154.50", funding: "0" }]]);
      case "l2Book":
        assert.ok(["xyz:ANT", "xyz:NVDA", "BTC"].includes(request.coin));
        return Response.json({ coin: request.coin, time: epoch - 100, levels: [[{ px: "154.41", sz: "2.1" }, { px: "154.39", sz: "0.25" }], [{ px: "154.42", sz: "3" }]] });
      case "candleSnapshot": {
        assert.ok(["xyz:ANT", "xyz:NVDA", "BTC"].includes(request.req.coin));
        assert.equal(request.req.interval, "1h");
        const end = Math.floor(epoch / hour) * hour;
        const bar = { s: request.req.coin, i: "1h", o: "154", h: "155", l: "153", c: "154.5", v: "100", n: 8 };
        return Response.json([{ ...bar, t: end - hour }, { ...bar, t: end }]);
      }
      default: throw new Error("Unexpected Hyperliquid request");
    }
  });
  const collectors = new Map();
  const pending = [];
  const env = { HYPERLIQUID_SPOT_DATA: "1" };
  env.MARKET_COLLECTOR = { getByName: name => {
    assert.ok(["hyperliquid:xyz:ANT:1W", "hyperliquid:xyz:NVDA:1W", "hyperliquid:BTC:1W"].includes(name));
    if (!collectors.has(name)) {
      const data = new Map();
      collectors.set(name, new MarketCollector({
        storage: { get: async key => data.get(key), put: async (key, value) => data.set(key, value) },
        waitUntil: promise => pending.push(promise),
      }, env));
    }
    return { fetch: url => collectors.get(name).fetch(new Request(url)) };
  } };
  const origin = "http://terminal.example";
  const handle = (url, init) => worker.fetch(new Request(new URL(url, origin), init), env);
  const snapshot = await (await handle("/api/hyperliquid/perpetual?id=ANT")).json();
  assert.equal(snapshot.market, "xyz:ANT");
  assert.equal(snapshot.kind, "perpetual");
  assert.equal(snapshot.unit, "USD");
  assert.equal(snapshot.settlementAsset, "USDC");
  assert.equal(snapshot.quote.mark, 154.45);
  assert.equal(snapshot.quote.fundingRate, 0);
  assert.equal(snapshot.book.ask, 154.42);
  assert.deepEqual(snapshot.book.bids, [{ price: 154.41, size: 2.1 }, { price: 154.39, size: 0.25 }]);
  assert.deepEqual(snapshot.book.asks, [{ price: 154.42, size: 3 }]);
  assert.equal(snapshot.candles.length, 1);
  assert.equal(snapshot.candles[0].close, 154.5);
  assert.equal(snapshot.coverage.missingBars, 167);
  assert.equal(snapshot.state, "partial");
  assert.equal((await handle("/api/hyperliquid/ant?range=ALL")).status, 400);
  assert.equal((await worker.fetch(new Request(origin + "/api/hyperliquid/ant"))).status, 404);

  const client = new Client({ name: "ant-parity-test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { fetch: handle }));
  t.after(() => client.close());
  const { contents } = await client.readResource({ uri: "market://hyperliquid/perpetuals/xyz:ANT" });
  assert.deepEqual(JSON.parse(contents[0].text), snapshot);
  const { contents: cold } = await client.readResource({ uri: "market://hyperliquid/perpetuals/xyz:NVDA" });
  assert.equal(JSON.parse(cold[0].text).emptyReason, "pending_collection");
  assert.equal(upstream.mock.callCount(), 3);
  const nvidia = await (await handle("/api/hyperliquid/perpetual?id=NVDA")).json();
  assert.equal(nvidia.market, "xyz:NVDA");
  assert.equal(nvidia.quote.mark, 120);
  const { contents: stored } = await client.readResource({ uri: "market://hyperliquid/perpetuals/xyz:NVDA" });
  assert.deepEqual(JSON.parse(stored[0].text), nvidia);
  assert.equal(upstream.mock.callCount(), 6);
  const bitcoin = await (await handle("/api/hyperliquid/perpetual?id=BTC")).json();
  assert.equal(bitcoin.market, "BTC");
  assert.equal(bitcoin.quote.mark, 49002);
  assert.equal(bitcoin.source, "Hyperliquid · BTC perpetual");
  const { contents: btcStored } = await client.readResource({ uri: "market://hyperliquid/perpetuals/BTC" });
  assert.deepEqual(JSON.parse(btcStored[0].text), bitcoin);
  assert.equal(upstream.mock.callCount(), 9);
});


test("compressed book diffs apply indexed removals to the previous sorted sides", async () => {
  const prior = { observedAt: epoch - 500,
    bids: [{ price: 100, size: 2 }, { price: 99, size: 1 }],
    asks: [{ price: 101, size: 4 }, { price: 102, size: 1 }] };
  const diff = { c: "BTC", t: epoch, r: [[0], [1]], l: [[{ p: "98", s: "3" }], [{ p: "101", s: "2" }]] };
  const compressed = deflateRawSync(JSON.stringify(diff)).toString("base64");
  const decoded = await unpackBookDiff(compressed);
  const next = applyBookDiff(prior, decoded, "BTC", epoch);
  assert.deepEqual(next.bids, [{ price: 99, size: 1 }, { price: 98, size: 3 }]);
  assert.deepEqual(next.asks, [{ price: 101, size: 2 }]);
  assert.equal(applyBookDiff(next, decoded, "BTC", epoch), null);
  assert.equal(applyBookDiff(prior, { ...decoded, r: [[2], []] }, "BTC", epoch), null);
  assert.equal(applyBookDiff(prior, decoded, "xyz:ANT", epoch), null);
});
