import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";

function request(path, method = "GET") {
  return worker.fetch(new Request("https://example.test" + path, { method }));
}

test("health reports Worker availability independently of feeds", async () => {
  assert.deepEqual(await request("/health").json(), { status: "ok" });
  assert.match(await request("/").text(), /disconnected/);
  assert.equal(request("/health", "HEAD").body, null);
});

test("unknown routes and writes are rejected", () => {
  assert.equal(request("/unknown").status, 404);
  assert.equal(request("/", "POST").status, 405);
});
