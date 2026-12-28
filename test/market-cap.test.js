import assert from "node:assert/strict";
import test from "node:test";
import { marketCapForQuote } from "../src/market/market-cap.js";
import { readCommonShares, readFundShares } from "../src/market/shares-outstanding.js";

const now = Date.parse("2026-12-28T21:00:00Z");
const asOf = Date.parse("2026-12-07");
const sourceUrl = "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000101/nvda-20261025.htm";

test("capitalization uses dated issuer shares and the USD quote", () => {
  const quote = { id: "NVDA", state: "available", unit: "USD", value: 140,
    observation: { observedAt: now }, source: "Alpaca SIP (delayed)" };
  assert.deepEqual(marketCapForQuote(quote, {}, now), {
    valueUsd: 3_360_000_000_000, observedAt: now, basis: "shares", source: "SEC EDGAR",
    sourceUrl, units: 24_000_000_000, unitsObservedAt: asOf, priceSource: quote.source,
  });
  assert.equal(marketCapForQuote({ ...quote, id: "US10Y" }, {}, now), null);
  assert.equal(marketCapForQuote({ ...quote, unit: "USDC" }, {}, now), null);
  assert.equal(marketCapForQuote({ ...quote, observation: { observedAt: asOf - 1 } }, {}, now), null);
});

test("reported capitalization retains its own date and expires independently of the quote", () => {
  const day = 86_400_000;
  const observation = { valueUsd: 975_000_000_000, basis: "reported", source: "Coin Metrics Community",
    sourceUrl: "https://coverage.coinmetrics.io/asset-metrics/CapMrktCurUSD", observedAt: now - day };
  const quote = { id: "BTC" };
  assert.deepEqual(marketCapForQuote(quote, { BTC: observation }, now), observation);
  assert.equal(marketCapForQuote(quote, { BTC: observation }, now + 4 * day), null);
});

test("the filing parser sums distinct classes on one date and rejects a partial cover disclosure", () => {
  const cover = (id, cls, date, units) =>
    `<context id="${id}"><entity><identifier scheme="http://www.sec.gov/CIK">0001652044</identifier>
    <segment><xbrldi:explicitMember dimension="us-gaap:StatementClassOfStockAxis">us-gaap:CommonClass${cls}Member</xbrldi:explicitMember></segment>
    </entity><period><instant>${date}</instant></period></context>
    <dei:EntityCommonStockSharesOutstanding contextRef="${id}" unitRef="shares">${units}</dei:EntityCommonStockSharesOutstanding>`;
  const firstDay = cover("a", "A", "2026-12-03", 100) + cover("b", "B", "2026-12-03", 40) + cover("c", "C", "2026-12-03", 60);
  assert.deepEqual(readCommonShares(firstDay, 1652044, now, ["A", "B", "C"]), {
    observedAt: Date.parse("2026-12-03"), units: 200,
  });
  const partial = firstDay + cover("d", "A", "2026-12-05", 95);
  assert.equal(readCommonShares(partial, 1652044, now, ["A", "B", "C"]), null);
});

test("ETF reports use the current-period share count from the outstanding-shares row", () => {
  const row = "<tr><td>Shares outstanding, end of year</td><td>&nbsp;</td><td>676,450,000</td><td>641,650,000</td></tr>";
  assert.deepEqual(readFundShares(row, "QQQ", asOf), { observedAt: asOf, units: 676450000 });
  assert.equal(readFundShares(row, "SPY", asOf), null);
});
