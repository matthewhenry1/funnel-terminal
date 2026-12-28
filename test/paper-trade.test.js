import assert from "node:assert/strict";
import test from "node:test";
import {
  advancePaperClock, createPaperLedger, createPaperStore, discardPaperQuote, formatPaperAmount,
  PAPER_PAIR, PAPER_STORE_KEY, parsePaperAmount, quoteSwap, setPaperScenario, submitPaperSwap,
} from "../src/trade/paper.js";

const buy = { pairId: PAPER_PAIR.id, direction: "buy", inputUnits: parsePaperAmount("100", "USDG") };
const confirm = quote => ({ quoteId: quote.id, idempotencyKey: "confirm:" + quote.id });

function paperStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

test("100 USDG paper buy and exact sale use one replayable ledger across reloads", () => {
  const storage = paperStorage();
  let store = createPaperStore(storage);
  const entry = store.transact(state => quoteSwap(state, buy));
  assert.equal(entry.quote.source, "synthetic");
  assert.equal(entry.quote.exit.input.units, entry.quote.output.units);
  assert.equal(entry.quote.exit.expiresAt, entry.quote.expiresAt);
  assert.equal(entry.quote.roundTripCost.units, "1086769");
  const bought = store.transact(state => submitPaperSwap(state, confirm(entry.quote)));
  assert.equal(bought.receipt.state, "filled");
  assert.equal(bought.ledger.balances.USDG, "900000000");
  assert.equal(bought.ledger.balances.NVDA, entry.quote.output.units);

  store = createPaperStore(storage);
  const sale = store.transact(state => quoteSwap(state, {
    pairId: PAPER_PAIR.id, direction: "sell", inputUnits: state.balances.NVDA,
  }));
  const sold = store.transact(state => submitPaperSwap(state, confirm(sale.quote)));
  assert.equal(sold.ledger.balances.NVDA, "0");
  assert.equal(sold.ledger.balances.USDG, "999073231");
  assert.equal(sold.ledger.balances.ETH, "49950000000000000");
  assert.equal(sold.receipt.quote.output.units, entry.quote.exit.output.units);
  assert.deepEqual(createPaperStore(storage).read().activity, [bought.receipt, sold.receipt]);
});

test("a consumed quote, identical retry and conflicting key cannot create another fill", () => {
  const { ledger, quote } = quoteSwap(createPaperLedger(), buy);
  const result = submitPaperSwap(ledger, confirm(quote));
  const replay = submitPaperSwap(result.ledger, confirm(quote));
  assert.equal(replay.receipt, result.receipt);
  assert.equal(replay.ledger, result.ledger);
  const duplicate = submitPaperSwap(result.ledger, { ...confirm(quote), idempotencyKey: "fresh-key" });
  assert.equal(duplicate.error, "quote_consumed");
  assert.equal(duplicate.ledger.activity.filter(row => row.state === "filled").length, 1);
  assert.deepEqual(duplicate.ledger.balances, result.ledger.balances);
  const conflict = submitPaperSwap(duplicate.ledger, { ...confirm(quote), quoteId: "other-quote" });
  assert.equal(conflict.error, "idempotency_conflict");
  assert.equal(conflict.ledger, duplicate.ledger);
});

test("expiry, missing exit, unavailable service and edited input preserve balances", () => {
  const start = createPaperLedger();
  const preview = quoteSwap(start, buy);
  const expired = submitPaperSwap(advancePaperClock(preview.ledger), confirm(preview.quote));
  assert.equal(expired.error, "quote_expired");
  const invalidated = discardPaperQuote(preview.ledger, preview.quote.id);
  assert.equal(submitPaperSwap(invalidated, confirm(preview.quote)).error, "quote_replaced");
  for (const [scenario, reason] of [["missing-exit", "exit_unavailable"], ["outage", "service_unavailable"]]) {
    const result = quoteSwap(setPaperScenario(start, scenario), buy);
    assert.equal(result.error, reason);
    assert.equal(result.quote, null);
    assert.equal(result.ledger.activeQuote, null);
    assert.equal(result.receipt.state, "rejected");
    assert.deepEqual(result.ledger.balances, start.balances);
  }
  assert.deepEqual(expired.ledger.balances, start.balances);
});

test("insufficient simulated funds retain a rejected attempt without a fill", () => {
  const preview = quoteSwap(createPaperLedger(), { ...buy, inputUnits: parsePaperAmount("1001", "USDG") });
  const attempted = submitPaperSwap(preview.ledger, confirm(preview.quote));
  assert.equal(attempted.error, "insufficient_balance");
  assert.equal(attempted.receipt.stage, "submission");
  assert.deepEqual(attempted.ledger.balances, preview.ledger.balances);
});

test("paper amounts preserve base-unit precision and storage write failure cannot persist a fill", () => {
  assert.equal(parsePaperAmount(".12345678", "NVDA"), "12345678");
  assert.equal(parsePaperAmount("1.0000001", "USDG"), null);
  assert.equal(parsePaperAmount("1e2", "USDG"), null);
  assert.equal(formatPaperAmount("100", "NVDA"), "0.000001");
  const storage = paperStorage();
  const store = createPaperStore(storage);
  const preview = store.transact(state => quoteSwap(state, buy));
  const before = storage.getItem(PAPER_STORE_KEY);
  assert.throws(() => createPaperStore({ ...storage, setItem() { throw new Error("storage full"); } })
    .transact(state => submitPaperSwap(state, confirm(preview.quote))), /storage full/);
  assert.equal(storage.getItem(PAPER_STORE_KEY), before);
});
