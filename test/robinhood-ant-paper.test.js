import assert from "node:assert/strict";
import test from "node:test";
import { antPool, quoteRobinhoodAnt } from "../src/trade/robinhood-ant.js";
import { createPaperLedger, reviewChainSwap, submitPaperSwap } from "../src/trade/paper.js";

const word = value => BigInt(value).toString(16).padStart(64, "0");
const uint = value => "0x" + word(value);
const output = value => "0x" + [value, 1n, 0n, 110_000n].map(word).join("");
const hash = "0x" + "ab".repeat(32);
const buy = { direction: "buy", inputUnits: "100000000" };
const tokenUnits = 646_117_707_790_169_814n;

function rpcAt(number, result, exit) {
  return async requests => {
    assert.ok(requests.every(({ method }) => ["eth_chainId", "eth_getBlockByNumber", "eth_call"].includes(method)));
    return requests.map(({ method, params }) => {
      if (method === "eth_chainId") return "0x1237";
      if (method === "eth_getBlockByNumber") return { number: "0x" + number.toString(16), hash,
        parentHash: "0x" + "cd".repeat(32), timestamp: "0x" + Math.floor(Date.now() / 1000).toString(16) };
      assert.deepEqual(params[1], { blockHash: hash, requireCanonical: true });
      const [{ data }] = params;
      if (data.startsWith("0x1698ee82")) return uint(antPool);
      if (data === "0x313ce567") return uint(params[0].to.startsWith("0xbbb6") ? 18 : 6);
      assert.ok(data.startsWith("0xc6a5026a"));
      if (requests.length > 1) return output(result);
      if (exit === null) throw new Error("Exit quote reverted");
      return output(exit);
    });
  };
}

test("paper round trip accepts read-only canonical quotes and rejects expired or replayed fills", async () => {
  const entry = await quoteRobinhoodAnt(buy, rpcAt(100, tokenUnits, 99_895_967n));
  assert.equal(entry.exit.input.units, tokenUnits.toString());
  assert.equal(entry.roundTripCost.units, "104033");
  const review = reviewChainSwap(createPaperLedger(), entry, buy, entry.observedAt);
  const confirm = (quote, now) => ({ quoteId: quote.id, idempotencyKey: "confirm:" + quote.id, now });
  const expired = submitPaperSwap(review.ledger, confirm(review.quote, entry.expiresAt));
  assert.equal(expired.error, "quote_expired");
  assert.equal(expired.ledger.balances.ANT, "0");
  const bought = submitPaperSwap(review.ledger, confirm(review.quote, entry.observedAt));
  assert.equal(bought.ledger.balances.ANT, tokenUnits.toString());

  const sell = { direction: "sell", inputUnits: bought.ledger.balances.ANT };
  const sale = await quoteRobinhoodAnt(sell, rpcAt(101, 99_890_000n, null));
  const sellReview = reviewChainSwap(bought.ledger, sale, sell, sale.observedAt);
  const sold = submitPaperSwap(sellReview.ledger, confirm(sellReview.quote, sale.observedAt));
  assert.equal(sold.receipt.quote.block.number, 101);
  assert.equal(sold.ledger.balances.ANT, "0");
  assert.equal(sold.ledger.balances.USDG, "999890000");
  assert.equal(sold.ledger.balances.ETH, bought.ledger.balances.ETH);
  assert.equal(submitPaperSwap(sold.ledger, confirm(sellReview.quote, sale.observedAt)).ledger, sold.ledger);
});

test("a missing onchain exit rejects paper entry", async () => {
  await assert.rejects(quoteRobinhoodAnt(buy, rpcAt(100, tokenUnits, null)), /exit_unavailable/);
  const result = reviewChainSwap(createPaperLedger(), null, buy, Date.now(), "exit_unavailable");
  assert.equal(result.error, "exit_unavailable");
  assert.equal(result.ledger.activeQuote, null);
  assert.equal(result.ledger.balances.ANT, "0");
});
