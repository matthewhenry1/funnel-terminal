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
  schemaVersion: z.literal(3),
  bitcoin: fearGreed,
  coinMarketCap: fearGreed,
  usStockOutlook: z.strictObject({ ...reading, value: z.number().min(0).max(100).nullable(),
    publishedAt: epoch.nullable(), attribution: z.string().nullable(), unit: z.literal("percent") }),
  usFinancialStress: z.strictObject({ ...reading, value: z.number().nullable(),
    publishedAt: epoch.nullable(), unit: z.literal("index_points") }),
  references: z.array(source),
});
