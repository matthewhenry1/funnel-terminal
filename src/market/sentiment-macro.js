const download = "https://www.financialresearch.gov/financial-stress-index/data/fsi.csv";
const source = { name: "Office of Financial Research", url: "https://www.financialresearch.gov/financial-stress-index/regions/" };
const maxBytes = 1024 * 1024;
const maxObservationAge = 7 * 86_400_000;

function unavailable(reason) {
  return { state: "unavailable", reason, value: null, unit: "index_points", observedAt: null,
    publishedAt: null, retrievedAt: null, source };
}

async function readCsv(response) {
  if (!response.body || Number(response.headers.get("Content-Length")) > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function withFreshness(reading, now) {
  const stale = now - reading.observedAt > maxObservationAge;
  return { ...reading, state: stale ? "stale" : "available", reason: stale ? "observation_delayed" : null };
}

async function queryUsFinancialStress(now, fetcher, previous) {
  const headers = { Accept: "text/csv" };
  if (previous?.value != null && Number.isSafeInteger(previous.publishedAt)) {
    headers["If-Modified-Since"] = new Date(previous.publishedAt).toUTCString();
  }
  const response = await fetcher(download, {
    headers, redirect: "manual", signal: AbortSignal.timeout(6500),
  });
  if (response.status === 304 && headers["If-Modified-Since"]) return withFreshness(previous, now);
  if (!response.ok) return unavailable(response.status === 429 ? "rate_limited" : "source_unavailable");
  const csv = (await readCsv(response))?.trimEnd();
  if (!csv?.includes("\n")) return unavailable("invalid_observation");

  const headings = csv.slice(0, csv.indexOf("\n")).trimEnd().split(",");
  const fields = csv.slice(csv.lastIndexOf("\n") + 1).split(",");
  const date = fields[headings.indexOf("Date")];
  const publishedValue = fields[headings.indexOf("United States")];
  const observedAt = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date) : NaN;
  const value = /^-?\d+(?:\.\d+)?$/.test(publishedValue) ? Number(publishedValue) : NaN;
  if (!headings.includes("OFR FSI") || headings.length !== fields.length || !Number.isFinite(value) ||
      !Number.isSafeInteger(observedAt) || observedAt > now || new Date(observedAt).toISOString().slice(0, 10) !== date) {
    return unavailable("invalid_observation");
  }
  const modifiedAt = Date.parse(response.headers.get("Last-Modified"));
  const publishedAt = modifiedAt >= observedAt && modifiedAt <= now ? modifiedAt : null;
  return withFreshness({ value, unit: "index_points", observedAt, publishedAt, retrievedAt: now, source }, now);
}

export async function collectUsFinancialStress(previous, { now = Date.now(), fetcher = fetch } = {}) {
  const latest = await queryUsFinancialStress(now, fetcher, previous).catch(() => unavailable("source_unavailable"));
  if (previous?.value != null && (latest.value == null || latest.observedAt < previous.observedAt)) {
    return { ...previous, state: "stale", reason: latest.reason ?? "older_observation" };
  }
  return latest;
}
