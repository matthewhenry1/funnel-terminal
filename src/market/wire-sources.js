import { easternTimestamp } from "./release-time.js";

const day = /^\d{4}-\d{2}-\d{2}$/;
const petroleumPage = "https://www.eia.gov/petroleum/supply/weekly/";
const eurostatFeed = new URL("https://ec.europa.eu/eurostat/news/euro-indicators");
const eurostatPortlet = "estatsearchportlet_WAR_estatsearchportlet_INSTANCE_OaTpFrwlabNK";
eurostatFeed.search = new URLSearchParams({
  p_p_id: eurostatPortlet, p_p_lifecycle: "2", p_p_state: "normal", p_p_mode: "view",
  p_p_resource_id: "atom", p_p_cacheability: "cacheLevelPage",
  [`_${eurostatPortlet}_pageNumber`]: "1", [`_${eurostatPortlet}_pageSize`]: "11",
  [`_${eurostatPortlet}_sort`]: "lastUpdateDate", [`_${eurostatPortlet}_collection`]: "CAT_PREREL",
}).toString();

function news(publisher, id, sourceUrl, title, sourceCategory, metadata) {
  return { id: publisher.id + ":" + id, source: publisher.name, sourceUrl, publishedAt: null, observedAt: null,
    title, summary: null, category: publisher.category, sourceCategory, instruments: [], ...metadata };
}

function parsePetroleum(body, publisher, now) {
  const { metadata, data } = JSON.parse(body);
  const series = data?.["U.S."];
  if (metadata?.release_name !== "Weekly Petroleum Status Report" || series?.sourcekey !== "WCESTUS1" ||
      series.units !== "thousand barrels" || !Array.isArray(series.time_series) || !day.test(metadata.release_date)) {
    throw new Error("Invalid petroleum release");
  }
  const reportTime = /^(\d{1,2}):(\d{2})\s+(am|pm)$/i.exec(metadata.release_time);
  if (!reportTime || Number(reportTime[1]) < 1 || Number(reportTime[1]) > 12 || Number(reportTime[2]) > 59) {
    throw new Error("Missing petroleum release time");
  }
  const hour = Number(reportTime[1]) % 12 + (reportTime[3].toLowerCase() === "pm" ? 12 : 0);
  const publishedAt = easternTimestamp(metadata.release_date, `${String(hour).padStart(2, "0")}:${reportTime[2]}:00`);
  const [latest, prior] = series.time_series.filter(row => day.test(row?.date ?? ""))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!Number.isFinite(publishedAt) || publishedAt > now || !latest || !prior || latest.date >= metadata.release_date ||
      Date.parse(latest.date) - Date.parse(prior.date) !== 7 * 86_400_000 ||
      [latest, prior].some(row => row.suppression_flag !== null || !Number.isFinite(row.value) || row.value < 0)) {
    throw new Error("Invalid petroleum observations");
  }
  const change = latest.value - prior.value;
  const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
  const verb = change === 0 ? "unchanged" : (change > 0 ? "rise" : "fall") + ` by ${amount.format(Math.abs(change) / 1_000)} million barrels`;
  return [news(publisher, metadata.release_date, petroleumPage, `U.S. commercial crude inventories ${verb}`, "Oil inventories", {
    publishedAt, referencePeriod: "Week ending " + latest.date, instruments: ["WTI", "BRENT"],
  })];
}

const treasuryTerms = { "2-Year": "US2Y", "3-Year": "US3Y", "5-Year": "US5Y", "10-Year": "US10Y", "30-Year": "US30Y" };
const treasuryResults = "https://www.treasurydirect.gov/auctions/announcements-data-results/announcement-results-press-releases/";

function parseAuctions(body, publisher, now, feed) {
  const rows = JSON.parse(body);
  const announced = new URL(feed).pathname.endsWith("/announced");
  if (!Array.isArray(rows)) throw new Error("Invalid Treasury auctions payload");
  return rows.flatMap(row => {
    const term = row.originalSecurityTerm || row.securityTerm;
    const instrument = Object.hasOwn(treasuryTerms, term) ? treasuryTerms[term] : null;
    const date = (announced ? row.announcementDate : row.competitiveAuctionCloseDate)?.slice(0, 10);
    if (!instrument || row.tips === "Yes" || row.floatingRate === "Yes" || !/^[A-Z0-9]{9}$/.test(row.cusip) ||
        !day.test(date ?? "") || Date.parse(date) > now || Date.parse(date) < now - 45 * 86_400_000) return [];
    const yieldRate = /^\d+\.\d{3}$/.test(row.highYield) ? row.highYield : null;
    if (!announced && !yieldRate) return [];
    const title = announced ? `U.S. Treasury announces ${term.toLowerCase()} auction` :
      `U.S. ${term.toLowerCase()} Treasury auction clears at ${yieldRate}%`;
    const path = (announced ? row.announcementPDF : row.auctionResultsPDF) ?? "";
    const pdf = URL.parse(path, treasuryResults);
    const sourceUrl = pdf?.origin === publisher.origin && /^\/instit\/annceresult\/press\/preanre\/\d{4}\//.test(pdf.pathname)
      ? pdf.href : treasuryResults;
    return [news(publisher, `${announced ? "announcement" : "result"}:${date}:${row.cusip}`,
      sourceUrl, title, announced ? "Auction announcement" : "Auction result", { publishedOn: date, instruments: [instrument] })];
  });
}

function registerFeed(agencies) {
  const url = new URL("https://www.federalregister.gov/api/v1/documents.json");
  url.searchParams.set("per_page", "25");
  url.searchParams.set("order", "newest");
  for (const field of ["title", "type", "document_number", "html_url", "publication_date", "effective_on"]) url.searchParams.append("fields[]", field);
  for (const agency of agencies) url.searchParams.append("conditions[agencies][]", agency);
  return url.href;
}

function parseFederalRegister(body, publisher, now) {
  const { results } = JSON.parse(body);
  if (!Array.isArray(results)) throw new Error("Invalid Federal Register documents payload");
  return results.flatMap(record => {
    const link = URL.parse(record.html_url ?? "");
    if (link?.origin !== publisher.origin || link.username || link.password ||
        !/^\/documents\/\d{4}\/\d{2}\/\d{2}\/[a-z0-9-]+\//i.test(link.pathname) ||
        !/^[A-Z]*\d{4}-\d{5}$/i.test(record.document_number ?? "") || !day.test(record.publication_date ?? "") ||
        Date.parse(record.publication_date) > now ||
        typeof record.title !== "string" || !/\b(?:export|imports?|tariffs?|sanctions?|critical minerals|entity list)\b/i.test(record.title)) return [];
    const effective = Array.isArray(record.effective_on) ? record.effective_on[0] : record.effective_on;
    return [news(publisher, record.document_number, link.href, record.title.trim(), record.type ?? "Document", {
      publishedOn: record.publication_date, ...(day.test(effective ?? "") && { effectiveOn: effective }),
    })];
  });
}

function parseRefunding(body, publisher) {
  const sections = body.split(/<h3\b[^>]*>/i).slice(1);
  for (const section of sections) {
    const heading = section.split(/<\/h3>/i, 1)[0].replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ");
    const label = /^\s*DOCUMENTS RELEASED.*?(?:Monday|Tuesday|Wednesday|Thursday|Friday),?\s+([A-Za-z]+\s+\d{1,2},?\s+\d{4})/i.exec(heading);
    const link = /href=["']?((?:https:\/\/home\.treasury\.gov)?\/news\/press-releases\/[a-z0-9-]+)["']?[^>]*>\s*(?:<[^>]+>\s*)*(?:Policy Statement:|Quarterly Refunding Statement)/i.exec(section);
    const date = label ? Date.parse(label[1] + " UTC") : NaN;
    if (!link || !Number.isFinite(date)) continue;
    const url = new URL(link[1], publisher.origin);
    return [news(publisher, url.pathname.split("/").at(-1), url.href, "U.S. Treasury quarterly refunding statement",
      "Quarterly refunding", { publishedOn: new Date(date).toISOString().slice(0, 10), instruments: ["US10Y"] })];
  }
  throw new Error("Missing Treasury refunding release");
}

export const additionalPublishers = [
  {
    id: "ecb", name: "European Central Bank", origin: "https://www.ecb.europa.eu",
    feeds: ["https://www.ecb.europa.eu/rss/press.html"], category: "Markets", limit: 6, headlinesOnly: true,
    path: /^\/press\/(?:pr\/date|press_conference\/monetary-policy-statement)\/\d{4}\/html\/ecb\.(?:mp|pr|is)[\w~]+\.en\.html$/,
    normalizeLink: link => { link.pathname = link.pathname.replace(/^\/{2,}/, "/"); },
    rights: entry => /\b(?:monetary policy|interest rates?|policy rates?|asset purchases?|inflation projections)\b/i
      .test(entry.title) ? undefined : null,
  },
  {
    id: "eurostat", name: "Eurostat", origin: "https://ec.europa.eu", feeds: [eurostatFeed.href],
    category: "Markets", limit: 6, interval: 10, atom: true, useUpdated: true, headlinesOnly: true,
    path: /^\/eurostat\/product$/, queryKey: "code", queryPattern: /^\d-\d{8}-[a-z]{2}$/i,
    rights: entry => /\b(?:inflation|GDP|gross domestic product|employment|unemployment|industrial production)\b/i
      .test(entry.title) ? undefined : null,
  },
  {
    id: "treasury", name: "U.S. Treasury", origin: "https://www.treasurydirect.gov", category: "Markets",
    feeds: ["auctioned?format=json&type=Note&days=45", "auctioned?format=json&type=Bond&days=45",
      "announced?format=json&type=Note&days=15", "announced?format=json&type=Bond&days=15"]
      .map(path => "https://treasurydirect.gov/TA_WS/securities/" + path),
    interval: 20, limit: 8, parse: parseAuctions,
  },
  {
    id: "refunding", name: "U.S. Treasury", origin: "https://home.treasury.gov", category: "Markets",
    feeds: ["https://home.treasury.gov/policy-issues/financing-the-government/quarterly-refunding/most-recent-quarterly-refunding-documents"],
    interval: 60, limit: 1, parse: parseRefunding,
  },
  {
    id: "eia-stocks", name: "U.S. Energy Information Administration", origin: "https://www.eia.gov",
    feeds: ["https://ir.eia.gov/wpsr/psw00.json"], category: "Markets", interval: 10, limit: 1, parse: parsePetroleum,
  },
  {
    id: "doj", name: "DOJ Antitrust Division", origin: "https://www.justice.gov",
    feeds: ["https://www.justice.gov/news/rss?type%5B0%5D=press_release&field_component=376&search_api_language=en&show_public_archived=0&require_all=0"],
    path: /^\/(?:opa|atr)\/pr\/[a-z0-9-]+$/, category: "Markets", headlinesOnly: true, limit: 5, interval: 10,
  },
  {
    id: "ftc", name: "Federal Trade Commission", origin: "https://www.ftc.gov",
    feeds: ["https://www.ftc.gov/feeds/press-release-competition.xml"],
    path: /^\/news-events\/news\/press-releases\/\d{4}\/\d{2}\/[a-z0-9-]+$/, category: "Markets", headlinesOnly: true, limit: 5, interval: 10,
  },
  {
    id: "register", name: "Federal Register", origin: "https://www.federalregister.gov", category: "Geopolitics",
    feeds: [registerFeed(["industry-and-security-bureau", "trade-representative-office-of-united-states", "foreign-assets-control-office"])],
    interval: 20, limit: 8, parse: parseFederalRegister,
  },
  {
    id: "rfe", name: "Radio Free Europe/Radio Liberty", origin: "https://www.rferl.org", category: "Geopolitics",
    feeds: ["https://www.rferl.org/api/zbqiml-vomx-tpeqkmy", "https://www.rferl.org/api/zkvtmvl-vomx-tpejqgmt",
      "https://www.rferl.org/api/zrqtmol-vomx-tpeoukmo"],
    path: /^\/a\/[a-z0-9-]+\/\d+\.html$/i, interval: 15, limit: 6, headlinesOnly: true, verifyOwnership: true,
    rights: (entry, link) => URL.parse(entry.guid ?? "")?.href === link.href &&
      !entry.hasSourceUrl && !entry.source ? { itemId: link.pathname.split("/").at(-1).replace(/\.html$/, "") } : null,
  },
  {
    id: "arxiv", name: "arXiv", origin: "https://arxiv.org", category: "Tech",
    feeds: ["https://rss.arxiv.org/rss/cs.AI"], path: /^\/abs\/\d{4}\.\d{4,5}(?:v\d+)?$/,
    interval: 60, limit: 3, maxBytes: 1024 * 1024, headlinesOnly: true,
    rights: entry => entry.author ? { metadata: { author: entry.author.trim(),
      license: { name: "CC0 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/" },
      attributionNote: "Preprint metadata" } } : null,
  },
];
