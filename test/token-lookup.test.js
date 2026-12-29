import assert from "node:assert/strict";
import test from "node:test";
import { handleTokenLookup } from "../src/onchain/token-lookup.js";

test("exact token lookup resolves mainnet identity independently of the swap catalog", async () => {
  const address = "0x" + "AB".repeat(20);
  const word = value => "0x" + value.toString(16).padStart(64, "0");
  const text = value => "0x" + Buffer.from(value).toString("hex").padEnd(64, "0");
  const request = new Request(`https://terminal.example/api/token-lookup?chain=eip155:1&address=${address}`);
  const response = await handleTokenLookup(request, async (url, init) => {
    assert.equal(url, "https://eth.api.pocket.network");
    const [chain, ...calls] = JSON.parse(init.body);
    assert.equal(chain.method, "eth_chainId");
    assert.equal(calls.length, 4);
    assert.ok(calls.every(call => call.method === "eth_call" && call.params[0].to === address.toLowerCase()));
    const values = ["0x1", text("Example Coin"), text("EXAMPLE"), word(6), word(1000)];
    return Response.json(values.map((result, id) => ({ id, result })));
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.incomplete, false);
  assert.equal(result.tokens[0].symbol, "EXAMPLE");
  assert.equal(result.tokens[0].address, address.toLowerCase());
  assert.equal(result.tokens[0].decimals, 6);
  const bad = await handleTokenLookup(new Request("https://terminal.example/api/token-lookup?address=example"), () => {
    throw new Error("A text query must not trigger an RPC call");
  });
  assert.equal(bad.status, 400);
});
