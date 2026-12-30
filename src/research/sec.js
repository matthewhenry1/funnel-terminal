import { parse } from "parse5";

const day = 86_400_000;
const accessionPattern = /^\d{10}-\d{2}-\d{6}$/;
const financialTags = {
  revenue: ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"],
  grossProfit: ["GrossProfit"],
  operatingIncome: ["OperatingIncomeLoss"],
  netIncome: ["NetIncomeLoss", "ProfitLoss"],
  operatingCashFlow: ["NetCashProvidedByUsedInOperatingActivities"],
  capitalExpenditure: ["PaymentsToAcquirePropertyPlantAndEquipment"],
  researchAndDevelopment: ["ResearchAndDevelopmentExpense"],
  cash: ["CashAndCashEquivalentsAtCarryingValue"],
  assets: ["Assets"],
  liabilities: ["Liabilities"],
  equity: ["StockholdersEquity"],
};

export function annualFinancials(cik, facts, retrievedAt) {
  if (Number(facts.cik) !== Number(cik)) throw new Error("Company Facts issuer mismatch");
  const sourceUrl = "https://data.sec.gov/api/xbrl/companyfacts/CIK" + cik + ".json";
  const observations = [];
  for (const [metric, tags] of Object.entries(financialTags)) {
    const periods = new Map();
    const instant = ["cash", "assets", "liabilities", "equity"].includes(metric);
    for (const tag of tags) {
      for (const fact of facts.facts?.["us-gaap"]?.[tag]?.units?.USD ?? []) {
        const end = Date.parse(fact.end);
        const start = instant || !fact.start ? null : Date.parse(fact.start);
        const duration = (end - start) / day;
        if (!["10-K", "10-K/A"].includes(fact.form) || !accessionPattern.test(fact.accn) ||
            !Number.isFinite(fact.val) || !Number.isFinite(end) || !/^\d{4}-\d{2}-\d{2}$/.test(fact.filed) ||
            !Number.isFinite(Date.parse(fact.filed)) || Date.parse(fact.filed) > retrievedAt ||
            (instant ? Boolean(fact.start) : !(start !== null && duration >= 330 && duration <= 400))) continue;
        const previous = periods.get(end);
        if (previous && fact.filed <= previous.filedOn) continue;
        periods.set(end, {
          metric, tag, value: fact.val, unit: "USD", periodStart: start, periodEnd: end,
          accession: fact.accn, filedOn: fact.filed, sourceUrl: archiveUrl(cik, fact.accn, fact.accn + "-index.htm"),
        });
      }
    }
    observations.push(...[...periods.values()].sort((a, b) => b.periodEnd - a.periodEnd).slice(0, 3));
  }
  return { source: "SEC Company Facts", sourceUrl, retrievedAt, observations };
}

export function archiveUrl(cik, accession, file) {
  if (!/^\d{10}$/.test(cik) || !accessionPattern.test(accession) || !/^[\w.-]+\.html?$/i.test(file)) {
    throw new Error("Invalid SEC archive locator");
  }
  return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replaceAll("-", "")}/${file}`;
}

export function selectFilings(issuer, submissions) {
  if (Number(submissions.cik) !== Number(issuer.cik) || !submissions.tickers?.includes(issuer.instrumentId)) {
    throw new Error("SEC submissions issuer mismatch");
  }
  const recent = submissions.filings.recent;
  const reports = recent.form.map((form, index) => ({
    form, accession: recent.accessionNumber[index], publishedAt: Date.parse(recent.acceptanceDateTime[index]),
    reportDate: recent.reportDate[index], items: recent.items?.[index]?.split(/,\s*/) ?? [],
    file: recent.primaryDocument[index],
  })).sort((a, b) => b.publishedAt - a.publishedAt);
  const annual = reports.find(report => report.form === "10-K");
  const registration = annual ? null : reports.find(report => report.form === "S-1");
  const baseline = annual ?? registration;
  const quarter = reports.find(report => report.form === "10-Q" && (!annual || report.reportDate > annual.reportDate));
  const amendmentFor = original => original && reports.find(report => report.form === original.form + "/A" &&
    report.reportDate === original.reportDate && report.publishedAt >= original.publishedAt);
  const material = reports.find(report => report.form === "8-K" && report.publishedAt > (baseline?.publishedAt ?? quarter?.publishedAt ?? 0) &&
    report.items.some(item => ["1.01", "1.02", "2.01"].includes(item)));
  if (!baseline && !quarter && !material) throw new Error("No supported issuer disclosure in the SEC submissions window");
  return [baseline, amendmentFor(baseline), quarter, amendmentFor(quarter), material].filter(Boolean)
    .map(({ form, accession, file, publishedAt }) => {
      if (!Number.isFinite(publishedAt)) throw new Error("Filing publication time is missing");
      return { form, accession, publishedAt, url: archiveUrl(issuer.cik, accession, file),
        publisher: submissions.name, role: "issuer" };
    });
}

const hiddenTags = new Set(["script", "style", "noscript", "ix:hidden", "ix:header", "head"]);
const blocks = new Set(["div", "p", "li", "br", "tr", "section", "h1", "h2", "h3", "h4"]);
const itemHeading = /^item\s+([1-9][a-z]?(?:\.\d\d)?)[.\s:–-]/i;
const passageLimit = 18;
const passageSize = 3000;
const researchTerms = [
  /\b(?:sole[- ]source|single[- ]source|limited sources?|supplier concentration)\b/i,
  /\b(?:contract manufacturers?|foundr(?:y|ies)|outsourced manufacturing)\b/i,
  /\b(?:raw materials?|critical minerals?|rare earths?|commodity prices?)\b/i,
  /\b(?:purchase commitments?|long-term supply agreements?|minimum purchases?)\b/i,
  /\b(?:customer concentration|customers? accounted for|largest customer)\b/i,
  /\b(?:export controls?|capital expenditures?|capacity expansion)\b/i,
];

export function filingPassages(html, { counterpartyTerm, form } = {}) {
  const lines = [];
  let line = "";
  function flush() {
    const value = line.replace(/\s+/g, " ").trim();
    if (value) lines.push(value);
    line = "";
  }
  function walk(node) {
    if (hiddenTags.has(node.tagName) || node.attrs?.some(({ name, value }) =>
      name === "hidden" || (name === "style" && /display\s*:\s*none/i.test(value)))) return;
    if (node.nodeName === "#text") line += node.value;
    if (blocks.has(node.tagName)) flush();
    if (node.tagName === "td" || node.tagName === "th") line += " ";
    for (const child of node.childNodes ?? []) walk(child);
    if (blocks.has(node.tagName)) flush();
  }
  walk(parse(html));
  flush();

  const sections = new Map();
  let section = "Filing";
  for (const value of lines) {
    const item = (value + " ").match(itemHeading)?.[1];
    if (item) section = "Item " + item.toUpperCase();
    if (!sections.has(section)) sections.set(section, []);
    if (!item || value.length > 120) sections.get(section).push(value);
  }

  // Interleave Item sections so lengthy financial notes cannot crowd out business and risk.
  const preferred = ["Item 1", "Item 1A", "Item 7", "Item 8", "Item 2", "Item 7A", "Item 1.01", "Item 1.02", "Item 2.01"];
  const ordered = preferred.map(item => [item, sections.get(item) ?? []]);
  const selected = counterpartyTerm || form === "8-K" || !ordered.some(([, parts]) => parts.join(" ").length > 800)
    ? [...sections] : ordered;
  const groups = selected.map(([label, parts]) => {
    const relevant = counterpartyTerm ? parts.filter(value => value.toLowerCase().includes(counterpartyTerm)) : parts;
    const text = relevant.join(" ");
    const passages = [];
    for (let offset = 0; offset < text.length;) {
      let end = Math.min(offset + passageSize, text.length);
      if (end < text.length) {
        const boundary = text.lastIndexOf(" ", end);
        if (boundary > offset + passageSize / 2) end = boundary;
      }
      passages.push({ section: label, text: text.slice(offset, end).trim() });
      offset = end;
    }
    return passages;
  });
  const candidates = [];
  const rowCount = Math.max(0, ...groups.map(group => group.length));
  for (let index = 0; index < rowCount; index++) {
    for (const group of groups) {
      if (group[index]) candidates.push(group[index]);
    }
  }
  const selectedPassages = new Set(candidates.slice(0, passageLimit - researchTerms.length));
  if (!counterpartyTerm) {
    // Reserve room for concrete dependencies that can sit deep inside a long Item.
    for (const pattern of researchTerms) {
      if ([...selectedPassages].some(passage => pattern.test(passage.text))) continue;
      const match = candidates.find(passage => pattern.test(passage.text));
      if (match) selectedPassages.add(match);
    }
  }
  for (const passage of candidates) {
    if (selectedPassages.size >= passageLimit) break;
    selectedPassages.add(passage);
  }
  const passages = [...selectedPassages].map((passage, index) => ({ id: String(index + 1), ...passage }));
  return { passages, sampled: candidates.length > passageLimit };
}
