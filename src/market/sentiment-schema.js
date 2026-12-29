import { z } from "zod";

const epoch = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const fields = {
  state: z.enum(["available", "stale", "unavailable"]), reason: z.string().nullable(),
  value: count.max(100).nullable(), observedAt: epoch.nullable(), retrievedAt: epoch.nullable(),
};
const reference = z.strictObject({ name: z.string(), url: z.url() });
const window = { from: epoch, to: epoch };
const momentum = z.strictObject({
  ...fields, method: z.string(), window: z.strictObject(window).nullable(),
  baseline: z.strictObject({ ...window, samples: count }).nullable(),
  components: z.array(z.strictObject({ id: z.string(), changePct: z.number() })),
  breadth: z.strictObject({ positive: count, total: count }).nullable(), changePct: z.number().nullable(),
  universe: z.array(z.string()), windowLength: count, windowUnit: z.enum(["utc_days", "regular_sessions"]),
  source: reference.extend({ license: reference.optional() }),
});

export const marketSentimentSchema = z.strictObject({
  schemaVersion: z.literal(1),
  crypto: z.strictObject({ ...fields, method: z.literal("crypto_sentiment_v1"),
    window: z.strictObject(window).nullable(), weights: z.strictObject({ momentum: z.number(), bitcoinIndex: z.number() }), momentum }),
  usEquities: momentum,
  bitcoinIndex: z.strictObject({ ...fields, classification: z.string().nullable(), source: reference, scope: z.literal("BTC") }),
  references: z.array(reference),
});
