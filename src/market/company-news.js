import { instruments } from "./instruments.js";

const ciks = {
  AAPL: "0000320193", AMZN: "0001018724", ANT: "0002130357", GOOGL: "0001652044",
  META: "0001326801", MSFT: "0000789019", NET: "0001477333", NVDA: "0001045810", TSLA: "0001318605",
};
const publisher = { id: "sec", name: "SEC EDGAR" };

export function hasCompanyNews(id) {
  return Object.hasOwn(ciks, id);
}

export async function queryCompanyNews(id) {
  const retrievedAt = Date.now();
  const wire = { source: publisher.name, retrievedAt, sources: [], items: [], state: "available" };
  if (!hasCompanyNews(id)) return wire;
  const cik = ciks[id];
  try {
    const response = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Funnel Terminal research (+https://terminal.matthewhenry.dev)",
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) throw new Error("SEC submissions unavailable");
    const record = await response.json();
    if (record.cik !== cik || !record.tickers?.includes(id)) throw new Error("SEC issuer mismatch");
    const recent = record.filings.recent;
    const company = instruments.find(item => item.id === id).name;
    wire.items = recent.form.flatMap((form, index) => {
      const accession = recent.accessionNumber[index];
      const accepted = recent.acceptanceDateTime[index];
      const publishedAt = /Z$/.test(accepted ?? "") ? Date.parse(accepted) : NaN;
      if (!["8-K", "8-K/A"].includes(form) || !/^\d{10}-\d{2}-\d{6}$/.test(accession ?? "") ||
          !Number.isFinite(publishedAt) || publishedAt > retrievedAt) return [];
      return [{
        id: "sec:" + accession, source: publisher.name,
        sourceUrl: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replaceAll("-", "")}/${accession}-index.htm`,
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
