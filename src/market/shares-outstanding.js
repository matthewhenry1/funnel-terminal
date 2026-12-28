const secHeaders = {
  Accept: "application/json",
  "User-Agent": "Funnel Terminal research (+https://terminal.matthewhenry.dev)",
};
const secSource = "SEC EDGAR";

// Dated issuer disclosures provide coverage while the scheduled filings refresh warms up.
// ANT uses the fully exercised option count in the prospectus, confirmed in its closing 8-K.
const filings = {
  AAPL: [320193, "2026-10-23", 14532182000, "0000320193-26-000026", "aapl-20260926.htm"],
  AMZN: [1018724, "2026-10-21", 10813138306, "0001018724-26-000040", "amzn-20260930.htm"],
  ANT: [2130357, "2026-11-20", 13366642276, "0001628280-26-074944", "anthropicpbc-424b4.htm", ["A", "N"]],
  GOOGL: [1652044, "2026-10-21", 12294000000, "0001652044-26-000084", "goog-20260930.htm", ["A", "B", "C"]],
  META: [1326801, "2026-10-16", 2556241253, "0001628280-26-066773", "meta-20260930.htm", ["A", "B"]],
  MSFT: [789019, "2026-10-22", 7426194552, "0001193125-26-436133", "msft-20260930.htm"],
  NET: [1477333, "2026-10-22", 358392255, "0001477333-26-000061", "cloud-20260930.htm", ["A", "B"]],
  NVDA: [1045810, "2026-12-07", 24000000000, "0001045810-26-000101", "nvda-20261025.htm"],
  SPCX: [1181412, "2026-10-15", 13581063709, "0001628280-26-066880", "spcx-20260930.htm", ["A", "B"]],
  TSLA: [1318605, "2026-10-15", 3952757946, "0001628280-26-066775", "tsla-20260930.htm"],
  SPY: [884394, "2026-09-30", 1070432116, "0001193125-26-480231", "d149828dn30d.htm"],
  QQQ: [1067839, "2026-09-30", 676450000, "0001193125-26-488043", "8df522241e0b31c.htm"],
};

const fundLabels = {
  SPY: /^units outstanding\s*\(unlimited units authorized\)$/i,
  QQQ: /^shares outstanding,\s*end of (?:year|period)$/i,
};

function documentUrl(cik, accession, document) {
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replaceAll("-", "")}/${document}`;
}

export const filedShares = Object.fromEntries(Object.entries(filings).map(([id, [cik, day, units, accession, document]]) =>
  [id, { basis: "shares", units, observedAt: Date.parse(day), accession, source: secSource,
    sourceUrl: documentUrl(cik, accession, document) }]));

export function readCommonShares(xml, cik, filedAt, shareClasses = []) {
  const entityId = String(cik).padStart(10, "0");
  const contexts = new Map();
  for (const [, id, context] of xml.matchAll(/<context\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/context>/g)) {
    if (!context.includes(">" + entityId + "</identifier>")) continue;
    const date = Date.parse(/<instant>(\d{4}-\d{2}-\d{2})<\/instant>/.exec(context)?.[1]);
    if (!(date > 0 && date <= filedAt)) continue;
    const hasDimensions = /<(?:\w+:)?(?:segment|scenario)\b/.test(context);
    const shareClass = /<xbrldi:explicitMember\s+dimension="us-gaap:StatementClassOfStockAxis">[\w-]+:[\w]*Class([A-Z])Member<\/xbrldi:explicitMember>/.exec(context)?.[1];
    if (shareClasses.length ? !shareClass : hasDimensions) continue;
    contexts.set(id, { date, shareClass: shareClass ?? "common" });
  }

  const byDate = new Map();
  for (const [, attributes, value] of xml.matchAll(/<dei:EntityCommonStockSharesOutstanding\b([^>]*)>(\d+)<\/dei:EntityCommonStockSharesOutstanding>/g)) {
    const context = contexts.get(/\bcontextRef="([^"]+)"/.exec(attributes)?.[1]);
    const units = Number(value);
    if (!context || !/\bunitRef="shares"/.test(attributes) || !Number.isSafeInteger(units) || units <= 0) continue;
    const classes = byDate.get(context.date) ?? new Map();
    const prior = classes.get(context.shareClass);
    classes.set(context.shareClass, prior !== undefined && prior !== units ? null : units);
    byDate.set(context.date, classes);
  }
  const observedAt = Math.max(...byDate.keys());
  const classes = byDate.get(observedAt);
  if (!classes || shareClasses.some(member => !classes.has(member)) || [...classes.values()].some(units => !units)) return null;
  return { observedAt, units: [...classes.values()].reduce((total, units) => total + units, 0) };
}

export function readFundShares(html, id, observedAt) {
  const label = fundLabels[id];
  if (!label || !Number.isFinite(observedAt)) return null;
  for (const [row] of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(([, cell]) =>
      cell.replace(/<[^>]*>/g, "").replace(/(?:&nbsp;|&#160;|\s)+/gi, " ").trim()).filter(Boolean);
    if (!label.test(cells[0] ?? "") || !/^\d{1,3}(?:,\d{3})+$/.test(cells[1] ?? "")) continue;
    const units = Number(cells[1].replaceAll(",", ""));
    if (Number.isSafeInteger(units) && units > 0) return { observedAt, units };
  }
  return null;
}

async function loadLatestShares(id, prior, now) {
  const [cik, , , , , classes] = filings[id];
  const cikText = String(cik).padStart(10, "0");
  const submissions = await fetch(`https://data.sec.gov/submissions/CIK${cikText}.json`, {
    headers: secHeaders, signal: AbortSignal.timeout(6500),
  });
  if (!submissions.ok) return prior;
  const issuer = await submissions.json();
  const fund = Object.hasOwn(fundLabels, id);
  if (String(issuer.cik).padStart(10, "0") !== cikText || (!fund && !issuer.tickers?.includes(id))) return prior;
  const recent = issuer.filings.recent;
  const forms = id === "SPY" ? ["N-30D"] : fund ? ["N-CSR", "N-CSRS"] : ["10-K", "10-Q", "10-K/A", "10-Q/A"];
  const index = recent.form.findIndex((form, i) => forms.includes(form) && Date.parse(recent.filingDate[i]) <= now);
  if (index < 0) return prior;
  const accession = recent.accessionNumber[index];
  const document = recent.primaryDocument[index];
  const filedAt = Date.parse(recent.filingDate[index]);
  if (accession === prior.accession || filedAt < prior.observedAt || !/^\d{10}-\d{2}-\d{6}$/.test(accession) ||
      !/^[a-z0-9._-]+\.htm$/i.test(document)) return prior;

  const sourceUrl = documentUrl(cik, accession, document);
  const response = await fetch(fund ? sourceUrl : sourceUrl.replace(/\.htm$/, "_htm.xml"), {
    headers: { "User-Agent": secHeaders["User-Agent"] }, signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) return prior;
  const text = await response.text();
  const next = fund ? readFundShares(text, id, Date.parse(recent.reportDate[index])) : readCommonShares(text, cik, filedAt, classes);
  return next && next.observedAt >= prior.observedAt ? { ...next, basis: "shares", accession, source: secSource, sourceUrl } : prior;
}

export async function queryFiledShares(previous, now) {
  const result = {};
  const ids = Object.keys(filings);
  for (let i = 0; i < ids.length; i += 3) {
    const entries = await Promise.all(ids.slice(i, i + 3).map(async id => {
      const prior = previous[id]?.observedAt >= filedShares[id].observedAt ? previous[id] : filedShares[id];
      return [id, await loadLatestShares(id, prior, now).catch(() => prior)];
    }));
    Object.assign(result, Object.fromEntries(entries));
  }
  return result;
}
