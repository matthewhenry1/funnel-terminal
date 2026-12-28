import { z } from "zod";
import { fixtureTicker, stockTokenPair, stockTokenPairs, usdG } from "../market/venue-markets.js";

export const PAPER_STORE_KEY = "terminal-paper-trade-v1";
export const PAPER_CLOCK_START = Date.UTC(2026, 11, 28, 16, 0, 0);
export const PAPER_QUOTE_LIFETIME = 30_000;
export const PAPER_PAIR = Object.freeze({
  id: "4663:fixture:nvda-usdg",
  chainId: 4663,
  chain: "Robinhood Chain",
  issuer: "Robinhood",
  ticker: fixtureTicker,
  decimals: 8,
  symbol: fixtureTicker + " / USDG",
});
const tokenPairs = Object.values(stockTokenPairs);
export const PAPER_ASSETS = Object.freeze({
  ...Object.fromEntries(tokenPairs.map(pair => [pair.ticker, pair.decimals])),
  USDG: usdG.decimals, [PAPER_PAIR.ticker]: PAPER_PAIR.decimals, ETH: 18,
});

const units = z.string().regex(/^(0|[1-9]\d*)$/);
const asset = z.enum(Object.keys(PAPER_ASSETS));
const direction = z.enum(["buy", "sell"]);
const scenario = z.enum(["normal", "missing-exit", "outage"]);
export const paperRejectCode = z.enum([
  "invalid_pair", "invalid_direction", "invalid_amount", "quote_unavailable", "exit_unavailable", "service_unavailable",
  "quote_expired", "insufficient_balance", "quote_consumed", "quote_replaced",
  "idempotency_conflict",
]);
const timestamp = z.number().int().nonnegative();
const amountSchema = z.object({ units, asset });
const routeSchema = z.object({
  input: amountSchema,
  output: amountSchema,
  minimumOutput: amountSchema,
  fee: amountSchema,
  networkFee: amountSchema,
  networkEstimate: amountSchema,
  impactBps: z.number().int().nonnegative().nullable(),
  gasUnits: z.number().int().positive().optional(),
});
export const paperQuoteSchema = routeSchema.extend({
  id: z.string(),
  pairId: z.enum([PAPER_PAIR.id, ...tokenPairs.map(pair => pair.id)]),
  feePpm: z.number().int().positive().optional(),
  direction,
  source: z.enum(["synthetic", "robinhood_chain"]),
  venue: z.enum(["Simulated Robinhood Chain pool", "Uniswap v3"]),
  block: z.object({ number: timestamp, hash: z.string().regex(/^0x[0-9a-f]{64}$/),
    at: timestamp, pool: z.string().regex(/^0x[0-9a-f]{40}$/) }).optional(),
  observedAt: timestamp,
  expiresAt: timestamp,
  exit: routeSchema.extend({ observedAt: timestamp, expiresAt: timestamp }).nullable(),
  roundTripCost: z.object({ units: z.string().regex(/^-?(0|[1-9]\d*)$/), asset }).nullable(),
});
const emptyTokenBalances = Object.fromEntries(tokenPairs.map(pair => [pair.ticker, "0"]));
export const paperBalancesSchema = z.object({
  ...Object.fromEntries(tokenPairs.map(pair => [pair.ticker, units.default("0")])),
  USDG: units, [PAPER_PAIR.ticker]: units, ETH: units,
}).catchall(units);
export const paperReceiptSchema = z.object({
  id: z.string(),
  idempotencyKey: z.string().nullable(),
  quoteId: z.string().nullable(),
  recordedAt: timestamp,
  direction: direction.nullable(),
  stage: z.enum(["preview", "submission"]),
  state: z.enum(["filled", "rejected"]),
  reason: paperRejectCode.nullable(),
  quote: paperQuoteSchema.nullable(),
  balancesAfter: paperBalancesSchema.nullable(),
});
const ledgerSchema = z.object({
  now: timestamp,
  scenario,
  nextSequence: z.number().int().positive(),
  balances: paperBalancesSchema,
  activeQuote: paperQuoteSchema.nullable(),
  activity: z.array(paperReceiptSchema),
});

/** @typedef {z.infer<typeof asset>} Asset */
/** @typedef {z.infer<typeof direction>} Direction */
/** @typedef {z.infer<typeof scenario>} Scenario */
/** @typedef {z.infer<typeof paperRejectCode>} RejectCode */
/** @typedef {z.infer<typeof amountSchema>} PaperAmount */
/** @typedef {z.infer<typeof paperQuoteSchema>} PaperQuote */
/** @typedef {z.infer<typeof paperReceiptSchema>} PaperReceipt */
/** @typedef {z.infer<typeof ledgerSchema>} PaperLedger */

const cashScale = 1_000_000n;
const tokenScale = 10n ** BigInt(PAPER_PAIR.decimals);
const basis = 10_000n;
const feeBps = 25n;
const minimumOutputBps = 9950n;
const referencePrice = 142n * cashScale;
const networkFee = 25_000_000_000_000n;
const networkCashEquivalent = 80_000n;
const minimumInput = { USDG: 1_000_000n, [PAPER_PAIR.ticker]: 1_000n };

export const PAPER_ERRORS = Object.freeze({
  invalid_pair: "This pair is unavailable in the paper workspace.",
  invalid_direction: "Choose Buy or Sell.",
  invalid_amount: "Enter an amount of at least 1 USDG or 0.00001 NVDA with no more than the supported decimal places.",
  quote_unavailable: "No simulated route is available for this swap.",
  service_unavailable: "The simulated quote service is unavailable.",
  exit_unavailable: "No simulated exit route is available. A paper buy requires a fresh exit preview.",
  quote_expired: "This preview expired. Request a new preview.",
  insufficient_balance: "The simulated balance is too low for the input or network fee.",
  quote_consumed: "This preview already has a paper fill.",
  quote_replaced: "This preview is no longer active. Request a new preview.",
  idempotency_conflict: "This confirmation key was already used for a different preview.",
});

/** @returns {PaperLedger} */
export function createPaperLedger() {
  return {
    now: PAPER_CLOCK_START,
    scenario: "normal",
    nextSequence: 1,
    balances: { ...emptyTokenBalances, USDG: "1000000000", ETH: "50000000000000000" },
    activeQuote: null,
    activity: [],
  };
}

/** @param {string} value @param {Asset} assetId @param {number} [digits] */
export function parsePaperAmount(value, assetId, digits = PAPER_ASSETS[assetId]) {
  const trimmed = value.trim();
  const match = /^(?:(\d{1,15})(?:\.(\d*))?|\.(\d+))$/.exec(trimmed);
  if (!match) return null;
  const decimal = match[2] ?? match[3] ?? "";
  if (decimal.length > digits) return null;
  const parsed = BigInt((match[1] ?? "0") + decimal.padEnd(digits, "0"));
  return parsed > 0n ? parsed.toString() : null;
}

/** @param {string} value @param {Asset} assetId @param {number} [minimumDecimals] @param {number} [precision] */
export function formatPaperAmount(value, assetId, minimumDecimals = 0, precision = PAPER_ASSETS[assetId]) {
  if (value.startsWith("-")) return "-" + formatPaperAmount(value.slice(1), assetId, minimumDecimals, precision);
  const digits = value.padStart(precision + 1, "0");
  const whole = digits.slice(0, -precision);
  const fraction = digits.slice(-precision).replace(/0+$/, "").padEnd(minimumDecimals, "0");
  return fraction ? whole + "." + fraction : whole;
}

/** @param {Asset} assetId @param {bigint} value @returns {PaperAmount} */
function amount(assetId, value) {
  return { asset: assetId, units: value.toString() };
}

/** @param {Direction} side @param {bigint} input */
function simulateRoute(side, input) {
  const buying = side === "buy";
  const inputAsset = buying ? "USDG" : PAPER_PAIR.ticker;
  const outputAsset = buying ? PAPER_PAIR.ticker : "USDG";
  const notional = buying ? input : input * referencePrice / tokenScale;
  const sizeImpactBps = notional / (10n * cashScale);
  const impactBps = 12n + (sizeImpactBps > 250n ? 250n : sizeImpactBps);
  const fee = input * feeBps / basis;
  const netAfterImpact = (input - fee) * (basis - impactBps) / basis;
  const output = buying ? netAfterImpact * tokenScale / referencePrice : netAfterImpact * referencePrice / tokenScale;
  return {
    input: amount(inputAsset, input),
    output: amount(outputAsset, output),
    minimumOutput: amount(outputAsset, output * minimumOutputBps / basis),
    fee: amount(inputAsset, fee),
    networkFee: amount("ETH", networkFee),
    networkEstimate: amount("USDG", networkCashEquivalent),
    impactBps: Number(impactBps),
  };
}

/** @param {PaperLedger} ledger @param {Omit<PaperReceipt, "id" | "recordedAt">} entry */
function appendReceipt(ledger, entry) {
  const receipt = { ...entry, id: "paper-intent-" + ledger.nextSequence, recordedAt: ledger.now };
  return { ledger: { ...ledger, nextSequence: ledger.nextSequence + 1, activity: [...ledger.activity, receipt] }, receipt };
}

/** @param {PaperLedger} ledger @param {{ pairId: string, direction: Direction, inputUnits: string | null }} request */
export function quoteSwap(ledger, request) {
  const side = direction.safeParse(request.direction);
  const input = request.inputUnits && units.safeParse(request.inputUnits).success ? BigInt(request.inputUnits) : 0n;
  const minimum = request.direction === "buy" ? minimumInput.USDG : minimumInput[PAPER_PAIR.ticker];
  /** @type {RejectCode | null} */
  const reason = request.pairId !== PAPER_PAIR.id ? "invalid_pair"
    : !side.success ? "invalid_direction"
    : input < minimum ? "invalid_amount"
    : ledger.scenario === "outage" ? "service_unavailable"
    : ledger.scenario === "missing-exit" ? request.direction === "buy" ? "exit_unavailable" : "quote_unavailable"
    : null;
  if (reason) {
    const rejected = appendReceipt({ ...ledger, activeQuote: null }, {
      idempotencyKey: null, quoteId: null, direction: side.success ? side.data : null, stage: "preview",
      state: "rejected", reason, quote: null, balancesAfter: null,
    });
    return { ...rejected, quote: null, error: reason };
  }

  const route = simulateRoute(request.direction, input);
  const observation = { observedAt: ledger.now, expiresAt: ledger.now + PAPER_QUOTE_LIFETIME };
  const expectedToken = BigInt(route.output.units);
  const exit = request.direction === "buy" ? { ...simulateRoute("sell", expectedToken), ...observation } : null;
  /** @type {PaperQuote} */
  const quote = {
    ...route, ...observation, pairId: PAPER_PAIR.id, direction: request.direction, id: "paper-quote-" + ledger.nextSequence,
    source: "synthetic", venue: "Simulated Robinhood Chain pool", exit,
    roundTripCost: exit ? amount("USDG", input - BigInt(exit.output.units) + 2n * networkCashEquivalent) : null,
  };
  return { ledger: { ...ledger, activeQuote: quote, nextSequence: ledger.nextSequence + 1 }, quote, receipt: null, error: null };
}

/** @param {PaperLedger} ledger @param {unknown} snapshot @param {{ ticker: string, direction: Direction, inputUnits: string | null }} request
 * @param {number} now @param {RejectCode} [failure] */
export function reviewChainSwap(ledger, snapshot, request, now, failure = "service_unavailable") {
  const parsed = paperQuoteSchema.safeParse({ .../** @type {object} */ (snapshot), id: "paper-quote-" + ledger.nextSequence });
  const quote = parsed.success ? parsed.data : null;
  const buying = request.direction === "buy";
  const pair = stockTokenPair(request.ticker);
  const inputAsset = buying ? "USDG" : request.ticker;
  const outputAsset = buying ? request.ticker : "USDG";
  const next = { ...ledger, now, activeQuote: null };
  if (!pair || !quote || quote.source !== "robinhood_chain" || quote.pairId !== pair.id || quote.block?.pool !== pair.pool ||
      quote.direction !== request.direction || quote.input.units !== request.inputUnits || quote.input.asset !== inputAsset ||
      quote.output.asset !== outputAsset || quote.minimumOutput.asset !== outputAsset ||
      quote.networkFee.units !== "0" || quote.expiresAt <= now || (buying && !quote.exit)) {
    return { ...appendReceipt(next, { idempotencyKey: null, quoteId: null, direction: request.direction,
      stage: "preview", state: "rejected", reason: failure, quote: null, balancesAfter: null }), quote: null, error: failure };
  }
  return { ledger: { ...next, activeQuote: quote, nextSequence: next.nextSequence + 1 }, quote, error: null };
}

/** @param {PaperLedger} ledger @param {string} quoteId */
export function discardPaperQuote(ledger, quoteId) {
  return ledger.activeQuote?.id === quoteId ? { ...ledger, activeQuote: null } : ledger;
}

/** @param {PaperLedger} ledger @param {Scenario} nextScenario */
export function setPaperScenario(ledger, nextScenario) {
  return { ...ledger, scenario: nextScenario, activeQuote: null };
}

/** @param {PaperLedger} ledger */
export function advancePaperClock(ledger) {
  return { ...ledger, now: ledger.now + 60_000 };
}

/** @param {PaperLedger} ledger @param {{ quoteId: string, idempotencyKey: string, now?: number }} request */
export function submitPaperSwap(ledger, { quoteId, idempotencyKey, now }) {
  const attempt = ledger.activity.find(receipt => receipt.idempotencyKey === idempotencyKey);
  if (attempt) {
    if (attempt.quoteId !== quoteId) return { ledger, receipt: null, error: "idempotency_conflict" };
    return { ledger, receipt: attempt, error: attempt.reason };
  }
  const quote = ledger.activeQuote?.id === quoteId ? ledger.activeQuote : null;
  if (quote?.source === "robinhood_chain") ledger = { ...ledger, now: now ?? Date.now() };
  /** @type {RejectCode | null} */
  let reason = null;
  if (ledger.activity.some(receipt => receipt.state === "filled" && receipt.quoteId === quoteId)) reason = "quote_consumed";
  else if (!quote) reason = "quote_replaced";
  else if (ledger.now >= quote.expiresAt) reason = "quote_expired";
  else if (quote.direction === "buy" && (!quote.exit || ledger.now >= quote.exit.expiresAt)) reason = "exit_unavailable";
  else if (BigInt(ledger.balances[quote.input.asset] ?? "0") < BigInt(quote.input.units) ||
           BigInt(ledger.balances.ETH) < BigInt(quote.networkFee.units)) reason = "insufficient_balance";

  if (!quote || reason) {
    const result = appendReceipt(ledger, {
      idempotencyKey, quoteId, direction: quote?.direction ?? null, stage: "submission",
      state: "rejected", reason, quote, balancesAfter: null,
    });
    return { ...result, error: reason };
  }

  const balances = { ...ledger.balances };
  balances[quote.input.asset] = (BigInt(balances[quote.input.asset] ?? "0") - BigInt(quote.input.units)).toString();
  balances[quote.output.asset] = (BigInt(balances[quote.output.asset] ?? "0") + BigInt(quote.output.units)).toString();
  balances.ETH = (BigInt(balances.ETH) - BigInt(quote.networkFee.units)).toString();
  return { ...appendReceipt({ ...ledger, balances, activeQuote: null }, {
    idempotencyKey, quoteId, direction: quote.direction, stage: "submission",
    state: "filled", reason: null, quote, balancesAfter: balances,
  }), error: null };
}

/** @param {Pick<Storage, "getItem" | "setItem">} storage @param {string} [key] */
export function createPaperStore(storage, key = PAPER_STORE_KEY) {
  function read() {
    const json = storage.getItem(key);
    return json === null ? createPaperLedger() : ledgerSchema.parse(JSON.parse(json));
  }
  return {
    read,
    /**
     * @template {{ ledger: PaperLedger }} Result
     * @param {(ledger: PaperLedger) => Result} change
     */
    transact(change) {
      const current = read();
      const next = change(current);
      if (next.ledger !== current) storage.setItem(key, JSON.stringify(next.ledger));
      return next;
    },
  };
}
