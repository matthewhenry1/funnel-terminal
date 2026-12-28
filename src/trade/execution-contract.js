import { z } from "zod";
import { stockTokenPairs } from "../market/venue-markets.js";
import { paperBalancesSchema, paperQuoteSchema, paperReceiptSchema, paperRejectCode } from "./paper.js";

const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const time = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const pair = {
  ticker: z.enum(Object.keys(stockTokenPairs)),
  mode: z.enum(["fixture", "observed"]),
};
const evidence = z.strictObject({
  runId: identifier, eventId: identifier, cursor: time, decisionId: identifier,
  strategyVersion: identifier, evidenceAt: time,
});
const error = z.union([paperRejectCode, z.enum([
  "not_found", "invalid_request", "unauthorized", "executor_unavailable",
])]).nullable();
const result = { simulated: z.literal(true), error };
const receipt = paperReceiptSchema.extend({
  ...pair, pairId: z.string(),
  evidence: evidence.nullable(),
});

export const executionOperations = Object.freeze({
  quote_swap: {
    description: "Capture an exact-input paper quote. Observed quotes use Robinhood Chain; fixture quotes are deterministic. Both produce simulated fills only. Use a stable request ID per attempt.",
    input: z.strictObject({ ...pair, requestId: identifier, direction: z.enum(["buy", "sell"]),
      inputUnits: z.string().regex(/^[1-9]\d{0,20}$/), evidence: evidence.optional() }),
    output: z.strictObject({ ...result, quote: paperQuoteSchema.nullable(), receipt: receipt.nullable(), evidence: evidence.nullable() }),
    readOnly: false,
  },
  submit_paper_swap: {
    description: "Confirm a paper quote once. Repeat the same idempotency key after an uncertain response to recover the recorded outcome.",
    input: z.strictObject({ quoteId: identifier, idempotencyKey: identifier }),
    output: z.strictObject({ ...result, receipt: receipt.nullable() }),
    readOnly: false,
  },
  get_positions: {
    description: "Read the simulated balances and the latest 50 attempts for the specified pair and quote mode.",
    input: z.strictObject(pair),
    output: z.strictObject({ ...result, balances: paperBalancesSchema.nullable(), activity: z.array(receipt) }),
    readOnly: true,
  },
  get_trade_status: {
    description: "Read one paper receipt by intent ID, including its exact quote and caller-supplied evidence reference.",
    input: z.strictObject({ intentId: identifier }),
    output: z.strictObject({ ...result, receipt: receipt.nullable() }),
    readOnly: true,
  },
});

/** @typedef {z.infer<typeof receipt>} ExecutionReceipt */
/** @typedef {z.infer<typeof executionOperations.quote_swap.output>} ExecutionQuoteResult */
/** @typedef {z.infer<typeof executionOperations.submit_paper_swap.output>} ExecutionSubmitResult */
/** @typedef {z.infer<typeof executionOperations.get_positions.output>} ExecutionPositions */

export function paperResult(operation, error, fields) {
  const defaults = operation === "quote_swap" ? { quote: null, receipt: null, evidence: null }
    : operation === "get_positions" ? { balances: null, activity: [] }
    : { receipt: null };
  return { simulated: true, error, ...defaults, ...fields };
}
