import { z } from "zod";

const epoch = z.number().int().nonnegative();
const source = z.strictObject({ name: z.string(), url: z.url() });
const reading = {
  state: z.enum(["available", "stale", "unavailable"]), reason: z.string().nullable(),
  observedAt: epoch.nullable(), retrievedAt: epoch.nullable(), source,
};
const fearGreed = z.strictObject({
  ...reading, value: z.number().min(0).max(100).nullable(), classification: z.string().nullable(),
});

export const marketSentimentSchema = z.strictObject({
  schemaVersion: z.literal(2),
  bitcoin: fearGreed,
  coinMarketCap: fearGreed,
  usFinancialStress: z.strictObject({ ...reading, value: z.number().nullable(),
    publishedAt: epoch.nullable(), unit: z.literal("index_points") }),
  references: z.array(source),
});
