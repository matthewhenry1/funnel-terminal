import assert from "node:assert/strict";
import test from "node:test";
import { stockTokenPair, usdG } from "../src/market/venue-markets.js";
import { tendiesFallbackRpcUrl, tendiesRpcUrl } from "../src/market/tendies.js";
import { loadStockTokenQuote, quoteStockToken } from "../src/trade/robinhood-stock-token.js";
import { createPaperLedger, reviewChainSwap, submitPaperSwap } from "../src/trade/paper.js";

const word = value => BigInt(value).toString(16).padStart(64, "0");
const uint = value => "0x" + word(value);
const output = value => "0x" + [value, 1n, 0n, 110_000n].map(word).join("");
const hash = "0x" + "ab".repeat(32);
const buy = { direction: "buy", inputUnits: "100000000" };
const tokenUnits = 646_117_707_790_169_814n;

function rpcAt(ticker, number, result, exit) {
  const pair = stockTokenPair(ticker);
  return async requests => {
    assert.ok(requests.every(({ method }) => ["eth_chainId", "eth_getBlockByNumber", "eth_call"].includes(method)));
    return requests.map(({ method, params }) => {
      if (method === "eth_chainId") return "0x1237";
      if (method === "eth_getBlockByNumber") return { number: "0x" + number.toString(16), hash,
        parentHash: "0x" + "cd".repeat(32), timestamp: "0x" + Math.floor(Date.now() / 1000).toString(16) };
      assert.deepEqual(params[1], { blockHash: hash, requireCanonical: true });
      const [{ data }] = params;
      if (data.startsWith("0x1698ee82")) {
        assert.ok(data.includes(word(pair.address)));
        assert.ok(data.endsWith(word(pair.feePpm)));
        return uint(pair.pool);
      }
      if (data === "0x313ce567") return uint(params[0].to === usdG.address ? usdG.decimals : pair.decimals);
      assert.ok(data.startsWith("0xc6a5026a"));
      assert.ok(data.includes(word(pair.address)));
      if (requests.length > 1) return output(result);
      if (exit === null) throw new Error("Exit quote reverted");
      return output(exit);
    });
  };
}

for (const ticker of ["ANT", "NVDA", "AMZN"]) test(ticker + " shares the paper quote and ledger lifecycle", async () => {
  const entry = await quoteStockToken(ticker, buy, rpcAt(ticker, 100, tokenUnits, 99_895_967n));
  assert.equal(entry.feePpm, stockTokenPair(ticker).feePpm);
  assert.equal(entry.exit.input.units, tokenUnits.toString());
  assert.equal(entry.roundTripCost.units, "104033");
  const review = reviewChainSwap(createPaperLedger(), entry, { ...buy, ticker }, entry.observedAt);
  const confirm = (quote, now) => ({ quoteId: quote.id, idempotencyKey: "confirm:" + quote.id, now });
  const expired = submitPaperSwap(review.ledger, confirm(review.quote, entry.expiresAt));
  assert.equal(expired.error, "quote_expired");
  assert.equal(expired.ledger.balances[ticker], "0");
  const bought = submitPaperSwap(review.ledger, confirm(review.quote, entry.observedAt));
  assert.equal(bought.ledger.balances[ticker], tokenUnits.toString());

  const sell = { ticker, direction: "sell", inputUnits: bought.ledger.balances[ticker] };
  const sale = await quoteStockToken(ticker, { direction: sell.direction, inputUnits: sell.inputUnits }, rpcAt(ticker, 101, 99_890_000n, null));
  const sellReview = reviewChainSwap(bought.ledger, sale, sell, sale.observedAt);
  const sold = submitPaperSwap(sellReview.ledger, confirm(sellReview.quote, sale.observedAt));
  assert.equal(sold.receipt.quote.block.number, 101);
  assert.equal(sold.ledger.balances[ticker], "0");
  assert.equal(sold.ledger.balances.USDG, "999890000");
  assert.equal(sold.ledger.balances.ETH, bought.ledger.balances.ETH);
  assert.equal(submitPaperSwap(sold.ledger, confirm(sellReview.quote, sale.observedAt)).ledger, sold.ledger);
});

test("a missing onchain exit rejects paper entry", async () => {
  await assert.rejects(quoteStockToken("ANT", buy, rpcAt("ANT", 100, tokenUnits, null)), /exit_unavailable/);
  const result = reviewChainSwap(createPaperLedger(), null, { ...buy, ticker: "ANT" }, Date.now(), "exit_unavailable");
  assert.equal(result.error, "exit_unavailable");
  assert.equal(result.ledger.activeQuote, null);
  assert.equal(result.ledger.balances.ANT, "0");
});


test("a failed primary RPC restarts the quote at a canonical backup block", async (t) => {
  const endpoints = [];
  const fallback = rpcAt("MSFT", 101, tokenUnits, 99_895_967n);
  t.mock.method(globalThis, "fetch", async (endpoint, options) => {
    endpoints.push(endpoint);
    if (endpoint === tendiesRpcUrl) return new Response(null, { status: 503 });
    assert.equal(endpoint, tendiesFallbackRpcUrl);
    const requests = JSON.parse(options.body);
    const results = await fallback(requests);
    return Response.json(requests.map(({ id }, index) => ({ id, result: results[index] })));
  });
  const quote = await loadStockTokenQuote("MSFT", buy);
  assert.equal(quote.block.number, 101);
  assert.equal(quote.exit.input.units, quote.output.units);
  assert.deepEqual(endpoints, [tendiesRpcUrl, ...Array(3).fill(tendiesFallbackRpcUrl)]);
});
