import assert from "node:assert/strict";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker, { MarketCollector } from "../src/index.js";

const epoch = Date.UTC(2026, 11, 28, 18, 35);
const hour = 3_600_000;

test("experimental ANT serves the same distinct perpetual in the browser and MCP", async t => {
  t.mock.method(Date, "now", () => epoch);
  const upstream = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://api.hyperliquid.xyz/info");
    const request = JSON.parse(init.body);
    switch (request.type) {
      case "metaAndAssetCtxs":
        assert.equal(request.dex, "xyz");
        return Response.json([{ universe: [{ name: "xyz:NVDA" }, { name: "xyz:ANT" }] },
          [{ markPx: "120" }, { markPx: "154.45", oraclePx: "154.50", funding: "0" }]]);
      case "l2Book":
        assert.equal(request.coin, "xyz:ANT");
        return Response.json({ coin: "xyz:ANT", time: epoch - 100, levels: [[{ px: "154.41" }], [{ px: "154.42" }]] });
      case "candleSnapshot": {
        assert.equal(request.req.coin, "xyz:ANT");
        assert.equal(request.req.interval, "1h");
        const end = Math.floor(epoch / hour) * hour;
        const bar = { s: "xyz:ANT", i: "1h", o: "154", h: "155", l: "153", c: "154.5", v: "100", n: 8 };
        return Response.json([{ ...bar, t: end - hour }, { ...bar, t: end }]);
      }
      default: throw new Error("Unexpected Hyperliquid request");
    }
  });
  const data = new Map();
  const pending = [];
  const env = { HYPERLIQUID_SPOT_DATA: "1" };
  const collector = new MarketCollector({ storage: { get: async key => data.get(key), put: async (key, value) => data.set(key, value) },
    waitUntil: promise => pending.push(promise) }, env);
  env.MARKET_COLLECTOR = { getByName: name => {
    assert.equal(name, "hyperliquid:xyz:ANT:1W");
    return { fetch: url => collector.fetch(new Request(url)) };
  } };
  const origin = "http://terminal.example";
  const handle = (url, init) => worker.fetch(new Request(new URL(url, origin), init), env);
  const snapshot = await (await handle("/api/hyperliquid/ant")).json();
  assert.equal(snapshot.market, "xyz:ANT");
  assert.equal(snapshot.kind, "perpetual");
  assert.equal(snapshot.unit, "USD");
  assert.equal(snapshot.settlementAsset, "USDC");
  assert.equal(snapshot.quote.mark, 154.45);
  assert.equal(snapshot.quote.fundingRate, 0);
  assert.equal(snapshot.book.ask, 154.42);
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
  assert.equal(upstream.mock.callCount(), 3);
});
