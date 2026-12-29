import { readSheet } from "read-excel-file/universal-single-thread";

const workbook = "https://www.newyorkfed.org/medialibrary/interactives/sce/sce/downloads/data/frbny-sce-data.xlsx";
const source = { name: "New York Fed", url: "https://www.newyorkfed.org/microeconomics/sce" };
const maxBytes = 2 * 1024 * 1024;
const maxAge = 62 * 86_400_000;

function unavailable(reason) {
  return { state: "unavailable", reason, value: null, observedAt: null, retrievedAt: null, publishedAt: null,
    attribution: null, unit: "percent", source };
}

export function stockOutlookReading(reading, now = Date.now()) {
  if (!reading) return unavailable("pending_collection");
  if (reading.state !== "available" || now - reading.observedAt <= maxAge) return reading;
  return { ...reading, state: "stale", reason: "previous_observation" };
}

export function readStockOutlookRows(rows, now) {
  const [credits, title, , headings] = rows;
  const attribution = credits?.[0];
  if (typeof attribution !== "string" || !attribution.includes("Survey of Consumer Expectations") ||
      !attribution.includes("FRBNY disclaims") || title?.[0] !== "Expectations of higher stock prices" ||
      headings?.[1] !== "Mean probability that U.S. stock prices will be higher one year from now") return null;

  let latest = null;
  for (const [period, value] of rows.slice(4)) {
    const match = /^(20\d{2})(0[1-9]|1[0-2])$/.exec(String(period));
    if (!match || typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) continue;
    const observedAt = Date.UTC(Number(match[1]), Number(match[2]) - 1);
    if (Date.UTC(Number(match[1]), Number(match[2])) <= now && (!latest || observedAt > latest.observedAt)) {
      latest = { value, observedAt, attribution };
    }
  }
  return latest;
}

export async function collectStockOutlook(previous, { now = Date.now(), fetcher = fetch } = {}) {
  const fallback = reason => previous?.value != null
    ? { ...previous, state: "stale", reason }
    : unavailable(reason);
  try {
    const headers = { Accept: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    if (previous?.publishedAt != null) headers["If-Modified-Since"] = new Date(previous.publishedAt).toUTCString();
    const response = await fetcher(workbook, { headers, signal: AbortSignal.timeout(7500) });
    if (response.status === 304 && headers["If-Modified-Since"]) {
      return stockOutlookReading({ ...previous, state: "available", reason: null }, now);
    }
    if (!response.ok) return fallback(response.status === 429 ? "rate_limited" : "source_unavailable");
    if (!response.body || Number(response.headers.get("Content-Length")) > maxBytes) {
      await response.body?.cancel();
      return fallback("invalid_workbook");
    }
    const reader = response.body.getReader();
    let bytes = 0;
    const bounded = new ReadableStream({
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) return controller.close();
        bytes += value.byteLength;
        if (bytes > maxBytes) {
          controller.error(new Error("Survey workbook exceeded the size limit"));
          await reader.cancel();
        } else controller.enqueue(value);
      },
    });
    const rows = await readSheet(await new Response(bounded).arrayBuffer(), "Stock Prices");
    const reading = readStockOutlookRows(rows, now);
    if (!reading || reading.observedAt < previous?.observedAt) return fallback("invalid_observation");
    const modifiedAt = Date.parse(response.headers.get("Last-Modified"));
    const publishedAt = modifiedAt >= reading.observedAt && modifiedAt <= now ? modifiedAt : null;
    return stockOutlookReading({ ...reading, publishedAt, retrievedAt: now, source, unit: "percent",
      state: "available", reason: null }, now);
  } catch {
    return fallback("source_unavailable");
  }
}
