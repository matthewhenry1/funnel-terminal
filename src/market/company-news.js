import { instruments } from "./instruments.js";

const ciks = {
  AAPL: "0000320193", AMZN: "0001018724", ANT: "0002130357", GOOGL: "0001652044",
  META: "0001326801", MSFT: "0000789019", NET: "0001477333", NVDA: "0001045810", TSLA: "0001318605",
};
const publisher = { id: "sec", name: "SEC EDGAR" };

export function hasCompanyNews(id) {
  return Object.hasOwn(ciks, id);
}

async function loadSubmissions(id, fetcher) {
  const cik = ciks[id];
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
    const items = typeof recent.items?.[index] === "string" ? recent.items[index].split(",").map(code => code.trim()) : [];
    filings.push({
      id: "sec:" + accession, schemaVersion: 1, topic: "sec.filing", source: publisher.name,
      instrumentId: id, cik: ciks[id], accession, form: type, publishedAt, receivedAt,
      itemCodes: items.filter(code => /^\d\.\d{2}$/.test(code)),
      sourceUrl: filingUrl(ciks[id], accession), amendsAccession: null,
    });
  }
  return { receivedAt, earliestPublishedAt, filings };
}

export async function queryCompanyNews(id) {
  const retrievedAt = Date.now();
  const wire = { source: publisher.name, retrievedAt, sources: [], items: [], state: "available" };
  if (!hasCompanyNews(id)) return wire;
  const cik = ciks[id];
  try {
    const recent = await loadSubmissions(id, fetch);
    const company = instruments.find(item => item.id === id).name;
    wire.items = recent.form.flatMap((form, index) => {
      const accession = recent.accessionNumber[index];
      const accepted = recent.acceptanceDateTime[index];
      const publishedAt = /Z$/.test(accepted ?? "") ? Date.parse(accepted) : NaN;
      if (!["8-K", "8-K/A"].includes(form) || !/^\d{10}-\d{2}-\d{6}$/.test(accession ?? "") ||
          !Number.isFinite(publishedAt) || publishedAt > retrievedAt) return [];
      return [{
        id: "sec:" + accession, source: publisher.name,
        sourceUrl: filingUrl(cik, accession),
        publishedAt, observedAt: null, title: `${company} files Form ${form}`, summary: null,
        category: "Filings", sourceCategory: form, instruments: [id],
      }];
    }).sort((a, b) => b.publishedAt - a.publishedAt || a.id.localeCompare(b.id)).slice(0, 30);
  } catch {
    wire.state = "unavailable";
  }
  wire.sources = [{ ...publisher, state: wire.state }];
  return wire;
}
