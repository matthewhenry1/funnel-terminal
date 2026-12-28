import { z } from "zod";
import { filingIds } from "../market/company-news.js";

export { filingIds };
export const filingsUri = "market://filings";
const cursor = z.number().int().nonnegative();
const time = cursor.nullable();
const instrumentId = z.enum(filingIds);
const filters = {
  ids: z.array(z.string().trim().toUpperCase().pipe(instrumentId)).min(1).max(filingIds.length).optional(),
  limit: z.number().int().min(1).max(100).optional(),
};

export const filingReplayInput = z.strictObject({ ...filters, after: cursor.optional() });
export const filingSnapshotInput = z.strictObject({ ...filters, asOf: cursor.optional() });

export const filingPage = z.strictObject({
  state: z.enum(["ok", "cursor_expired", "cursor_ahead"]),
  earliestCursor: cursor, head: cursor, expiredThrough: time, nextCursor: cursor, hasMore: z.boolean(),
  coverage: z.array(z.strictObject({
    instrumentId, state: z.enum(["pending", "available", "unavailable"]),
    lastAttemptAt: time, lastSuccessAt: time, coverageFrom: time,
    gap: z.strictObject({ from: cursor, to: cursor }).nullable(),
  })),
  events: z.array(z.strictObject({
    cursor, id: z.string(), schemaVersion: z.literal(1), topic: z.literal("sec.filing"),
    source: z.literal("SEC EDGAR"), instrumentId, cik: z.string(), accession: z.string(),
    form: z.enum(["8-K", "8-K/A"]), publishedAt: cursor, receivedAt: cursor,
    itemCodes: z.array(z.string()), sourceUrl: z.url(), amendsAccession: z.string().nullable(),
  })),
});
