import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";

import { queryOverview } from "../src/overview/fixtures.js";

function request(path, method = "GET") {
  return worker.fetch(new Request("https://example.test" + path, { method }), {
    ASSETS: { fetch: (request) => new Response(request.method === "HEAD" ? null : "<title>Market Overview</title>") },
  });
}

test("health reports Worker availability independently of feeds", async () => {
  assert.deepEqual(await request("/health").json(), { status: "ok" });
  assert.equal(request("/health", "HEAD").body, null);
});

test("unknown routes and writes are rejected", () => {
  assert.equal(request("/unknown").status, 404);
  assert.equal(request("/", "POST").status, 405);
});

test("root serves the Overview asset", async () => {
  assert.match(await request("/").text(), /Market Overview/);
  assert.equal(request("/", "HEAD").body, null);
});

test("Overview snapshots match the shared query through deterministic replay", async () => {
  const snapshots = [];
  for (let cursor = 0; cursor <= 3; cursor++) {
    const snapshot = await request("/api/overview?cursor=" + cursor).json();
    assert.deepEqual(snapshot, queryOverview(cursor));
    snapshots.push(snapshot);
  }
  const spx = (cursor) => snapshots[cursor].quotes.find(({ id }) => id === "SPX");
  assert.ok(spx(1).value > spx(0).value);
  assert.ok(spx(1).points.every(({ at }, index, points) => index === 0 || at > points[index - 1].at));
  assert.equal(snapshots[2].news[0].id, "wire-4");
  assert.equal(snapshots[3].launches[0].symbol, "ORBT");
  const [tendies] = snapshots[0].trackedTokens;
  assert.equal(tendies.name, "Tendies");
  assert.equal(tendies.chain, "Robinhood Chain");
  assert.equal(new URL(tendies.sourceUrl).pathname, "/token/" + tendies.contract);
  assert.deepEqual(snapshots[3].trackedTokens, [tendies]);
  assert.equal(snapshots[0].quotes.find(({ id }) => id === "TSLA").value, null);
  assert.equal(request("/api/overview?cursor=4", "HEAD").status, 400);
});
