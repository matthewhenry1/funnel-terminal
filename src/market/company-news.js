import { instruments } from "./instruments.js";

export const filingCiks = Object.freeze({
  AAPL: "0000320193", AMZN: "0001018724", ANT: "0002130357", GOOGL: "0001652044",
  META: "0001326801", MSFT: "0000789019", NET: "0001477333", NVDA: "0001045810", TSLA: "0001318605",
});
const publisher = { id: "sec", name: "SEC EDGAR" };
export const filingIds = Object.keys(filingCiks);
const currentReportSubjects = {
  "1.01": "Material agreement", "1.02": "Material agreement termination",
  "2.01": "Acquisition or disposition", "2.02": "Operating results",
  "2.03": "Financial obligation", "2.04": "Financial obligation trigger",
  "2.05": "Exit or disposal costs", "2.06": "Material impairment",
  "3.01": "Listing status", "4.02": "Financial statements withdrawn",
  "5.02": "Leadership or compensation", "8.01": "Other events",
};

export function hasCompanyNews(id) {
  return Object.hasOwn(filingCiks, id);
}

async function loadSubmissions(id, fetcher) {
  const cik = filingCiks[id];
  const response = await fetcher(`https://data.sec.gov/submissions/CIK${cik}.json`, {
    headers: {
      Accept: "application/json",
      "User-Agent": "Funnel Terminal research (+https://terminal.matthewhenry.dev)",
    },
    signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) throw new Error("SEC submissions unavailable");
  const record = await response.json();
  if (record.cik !== cik || !record.tickers?.includes(id)) throw new Error("SEC issuer mismatch");
  return record.filings.recent;
}

function filingUrl(cik, accession) {
  return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replaceAll("-", "")}/${accession}-index.htm`;
}

function reportItems(recent, index) {
  return typeof recent.items?.[index] === "string" ? recent.items[index].split(",").map(item => item.trim())
    .filter(item => /^\d\.\d{2}$/.test(item)) : [];
}

function reportHeadline({ id, form, itemCodes }) {
  const company = instruments.find(item => item.id === id)?.name ?? id;
  const subjects = itemCodes.map(code => currentReportSubjects[code]).filter(Boolean);
  const headline = `${company} files Form ${form}`;
  return subjects.length ? `${headline} · ${subjects.join(", ")}` : headline;
}

export function filingWire(snapshot, { materialOnly = false } = {}) {
  const times = snapshot.coverage.map(checkpoint => checkpoint.lastSuccessAt).filter(Number.isFinite);
  const state = snapshot.coverage.every(checkpoint => checkpoint.state === "available") ? "available" : "unavailable";
  const retrievedAt = times.length ? Math.max(...times) : null;
  const items = snapshot.events.filter(event => !materialOnly ||
    event.itemCodes.some(code => code !== "8.01" && Object.hasOwn(currentReportSubjects, code)))
    .map(event => ({
      id: event.id, source: publisher.name, sourceUrl: event.sourceUrl, publishedAt: event.publishedAt,
      observedAt: null, retrievedAt: event.receivedAt, title: reportHeadline({ ...event, id: event.instrumentId }),
      summary: null, category: "Filings", sourceCategory: event.form,
      sourceCategories: [event.form, ...event.itemCodes], instruments: [event.instrumentId],
    })).sort((a, b) => b.publishedAt - a.publishedAt || a.id.localeCompare(b.id));
  return { source: publisher.name, state: items.length && state === "unavailable" ? "partial" : state, retrievedAt,
    sources: [{ ...publisher, state, ...(state === "unavailable" && retrievedAt != null && { retainedAt: retrievedAt }) }], items };
}

export async function loadFilingEvents(id, fetcher = fetch, now = Date.now) {
  const recent = await loadSubmissions(id, fetcher);
  const receivedAt = now();
  const { form, accessionNumber, acceptanceDateTime } = recent;
  if (![form, accessionNumber, acceptanceDateTime].every(Array.isArray) ||
      !form.length || form.length !== accessionNumber.length || form.length !== acceptanceDateTime.length) {
    throw new Error("Invalid SEC submissions window");
  }
  let earliestPublishedAt = receivedAt;
  const filings = [];
  for (const [index, type] of form.entries()) {
    const accepted = acceptanceDateTime[index];
    const publishedAt = /Z$/.test(accepted ?? "") ? Date.parse(accepted) : NaN;
    if (Number.isFinite(publishedAt)) earliestPublishedAt = Math.min(earliestPublishedAt, publishedAt);
    if (!["8-K", "8-K/A"].includes(type)) continue;
    const accession = accessionNumber[index];
    if (!/^\d{10}-\d{2}-\d{6}$/.test(accession ?? "") ||
        !Number.isFinite(publishedAt) || publishedAt > receivedAt) {
      throw new Error("Invalid SEC current report");
    }
    filings.push({
      id: "sec:" + accession, schemaVersion: 1, topic: "sec.filing", source: publisher.name,
      instrumentId: id, cik: filingCiks[id], accession, form: type, publishedAt, receivedAt,
      itemCodes: reportItems(recent, index),
      sourceUrl: filingUrl(filingCiks[id], accession), amendsAccession: null,
    });
  }
  return { receivedAt, earliestPublishedAt, filings };
}

export async function queryCompanyNews(id) {
  const retrievedAt = Date.now();
  const wire = { source: publisher.name, retrievedAt, sources: [], items: [], state: "available" };
  if (!hasCompanyNews(id)) return wire;
  const cik = filingCiks[id];
  try {
    const recent = await loadSubmissions(id, fetch);
    wire.items = recent.form.flatMap((form, index) => {
      const accession = recent.accessionNumber[index];
      const accepted = recent.acceptanceDateTime[index];
      const publishedAt = /Z$/.test(accepted ?? "") ? Date.parse(accepted) : NaN;
      if (!["8-K", "8-K/A"].includes(form) || !/^\d{10}-\d{2}-\d{6}$/.test(accession ?? "") ||
          !Number.isFinite(publishedAt) || publishedAt > retrievedAt) return [];
      return [{
        id: "sec:" + accession, source: publisher.name,
        sourceUrl: filingUrl(cik, accession),
        publishedAt, observedAt: null, title: reportHeadline({ id, form, itemCodes: reportItems(recent, index) }), summary: null,
        category: "Filings", sourceCategory: form, instruments: [id],
      }];
    }).sort((a, b) => b.publishedAt - a.publishedAt || a.id.localeCompare(b.id)).slice(0, 30);
  } catch {
    wire.state = "unavailable";
  }
  wire.sources = [{ ...publisher, state: wire.state }];
  return wire;
}
