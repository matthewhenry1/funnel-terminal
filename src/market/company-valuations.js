// Dated issuer disclosures. A company valuation is not a per-share quote.
/** @type {Record<string, { name: string, url: string }[]>} */
const priceSources = {
  openai: [
    { name: "Nasdaq Private Market", url: "https://www.nasdaqprivatemarket.com/company/open-ai/" },
    { name: "Clarity pricing via Stock Analysis", url: "https://stockanalysis.com/private/openai/" },
  ],
  stripe: [
    { name: "Forge", url: "https://forgeglobal.com/stripe_stock/" },
  ],
};

const arkHoldingsUrl = "https://assets.ark-funds.com/fund-documents/funds-etf-csv/ARK_INNOVATION_ETF_ARKK_HOLDINGS.csv";

const openAiHolding = {
  companyId: "openai", shareClass: "Series C preferred", shares: 254_476, positionValueUsd: 252_456_045.85,
  asOf: "2026-12-24", source: "ARK Innovation ETF", sourceUrl: arkHoldingsUrl,
};
const stripeHolding = {
  companyId: "stripe", shareClass: "Common stock", shares: 19_900, positionValueUsd: 1_333_897,
  asOf: "2026-10-31", source: "Fidelity Series Blue Chip Growth Fund",
  sourceUrl: "https://www.sec.gov/Archives/edgar/data/754510/000003540226008426/QTLY_2611_20261031.htm",
};

const ventureFilings = {
  "2024-07-31": "000121390024086293/ea0212303-01_ncsr.htm",
  "2024-10-31": "000175272424296178/AIA0010_ARK10.31.2024.htm",
  "2025-01-31": "000121390025029197/ea0233699-01_ncsrs.htm",
  "2025-04-30": "000175272425155355/AIA0010ARK043025.htm",
  "2025-07-31": "000121390025097285/ea0254858-01_ncsr.htm",
  "2025-10-31": "000094040025014993/AIA0010ARK103125.htm",
  "2026-01-31": "000121390026041819/ea0279145-01_ncsrs.htm",
  "2026-04-30": "000094040026025087/AIA0010ARK043026.htm",
  "2026-07-31": "000121390026107607/ea0304362-01_ncsr.htm",
  "2026-10-31": "000094040026050951/AIA0010ARK113026.htm",
};

function ventureMarks(shareClass, shares, values, priceUnit = "share") {
  return Object.entries(values).map(([asOf, positionValueUsd]) => ({
    companyId: "openai", shareClass, shares, asOf, positionValueUsd, priceUnit,
    source: "ARK Venture Fund", sourceUrl: "https://www.sec.gov/Archives/edgar/data/1905088/" + ventureFilings[asOf],
  }));
}

const priorHoldings = [
  ...ventureMarks("OpenAI Global LLC units", 5_797, {
    "2024-07-31": 1_000_000, "2024-10-31": 1_516_669, "2025-01-31": 1_613_391,
    "2025-04-30": 2_516_710, "2025-07-31": 2_516_710, "2025-10-31": 2_492_652,
  }, "unit"),
  ...ventureMarks("Series A-2 preferred", 10_646, {
    "2026-01-31": 5_143_295, "2026-04-30": 7_321_148, "2026-07-31": 7_219_178, "2026-10-31": 10_432_373,
  }),
  ...ventureMarks("Series A-3 preferred", 16_294, {
    "2026-01-31": 7_871_957, "2026-04-30": 11_205_221, "2026-07-31": 11_049_154, "2026-10-31": 15_967_038,
  }),
  { ...openAiHolding, asOf: "2026-04-30", positionValueUsd: 174_999_812,
    sourceUrl: "https://www.sec.gov/Archives/edgar/data/1579982/000094040026025084/538546ARK043026.htm" },
  { ...openAiHolding, asOf: "2026-07-31", positionValueUsd: 172_563_178.42,
    sourceUrl: "https://www.sec.gov/Archives/edgar/data/1579982/000094040026037955/xslFormNPORT-P_X01/primary_doc.xml" },
  { ...openAiHolding, asOf: "2026-10-31", positionValueUsd: 249_369_583,
    sourceUrl: "https://www.sec.gov/Archives/edgar/data/1579982/000094040026050953/538546ARK113026.htm" },
  { ...stripeHolding, asOf: "2026-04-30", positionValueUsd: 1_253_700,
    sourceUrl: "https://www.sec.gov/Archives/edgar/data/754510/000003540226004168/QTLY_2611_20260430.htm" },
];

async function readOpenAiHolding() {
  const response = await fetch(arkHoldingsUrl, { signal: AbortSignal.timeout(2500) });
  if (!response.ok) return openAiHolding;
  const csv = await response.text();
  // This fund's file identifies the Series C row by its instrument identifier.
  const row = /^(\d{2})\/(\d{2})\/(\d{4}),ARKK,OPENAI GROUP PBC SERIES C,,PPOPENAIC,"([\d,]+)","\$([\d,.]+)",/im.exec(csv);
  if (!row) return openAiHolding;
  const [, month, day, year, sharesText, valueText] = row;
  const asOf = `${year}-${month}-${day}`;
  const at = Date.parse(asOf);
  const shares = Number(sharesText.replaceAll(",", ""));
  const positionValueUsd = Number(valueText.replaceAll(",", ""));
  if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== asOf ||
      asOf < openAiHolding.asOf || at > Date.now() || !Number.isSafeInteger(shares) || shares <= 0 ||
      !Number.isFinite(positionValueUsd) || positionValueUsd <= 0) return openAiHolding;
  return { ...openAiHolding, asOf, shares, positionValueUsd };
}

const issuerValuations = [
  {
    id: "anthropic-series-h-2026-05-28",
    companyId: "anthropic",
    company: "Anthropic",
    symbol: "ANT",
    publishedOn: "2026-05-28",
    basis: "funding_post_money",
    valuationUsd: 965_000_000_000,
    sharePriceUsd: null,
    sourceUrl: "https://www.anthropic.com/news/series-h",
  },
  {
    id: "openai-funding-2026-03-31",
    companyId: "openai",
    company: "OpenAI",
    publishedOn: "2026-03-31",
    basis: "funding_post_money",
    valuationUsd: 852_000_000_000,
    sharePriceUsd: null,
    sourceUrl: "https://openai.com/index/accelerating-the-next-phase-ai/",
  },
  {
    id: "stripe-tender-2026-02-24",
    companyId: "stripe",
    company: "Stripe",
    publishedOn: "2026-02-24",
    basis: "employee_tender_implied",
    valuationUsd: 159_000_000_000,
    sharePriceUsd: null,
    sourceUrl: "https://stripe.com/newsroom/news/stripe-2025-update",
  },
];

/** @type {[companyId: string, publishedOn: string, valuationUsd: number, basis: string, source: string, sourceUrl: string][]} */
const historicalValuations = [
  ["openai", "2024-02-17", 86e9, "reported_secondary", "Bloomberg", "https://news.bloomberglaw.com/antitrust/openai-deal-lets-employees-sell-shares-at-86-billion-valuation"],
  ["openai", "2024-10-02", 157e9, "funding_post_money", "OpenAI", "https://openai.com/index/scale-the-benefits-of-ai/"],
  ["openai", "2025-03-31", 300e9, "funding_post_money", "OpenAI", "https://openai.com/index/march-funding-updates/"],
  ["openai", "2025-10-02", 500e9, "reported_secondary", "Reuters", "https://www.marketscreener.com/news/openai-hits-500-billion-valuation-after-share-sale-source-says-ce7d5bded98bf725"],
  ["openai", "2026-11-06", 1.25e12, "reported_funding", "Reuters citing Bloomberg", "https://www.investing.com/news/stock-market-news/openai-secures-11-billion-funding-at-125-trillion-valuation-bloomberg-news-reports-5009182"],
  ["stripe", "2021-03-14", 95e9, "funding", "Stripe", "https://stripe.com/newsroom/news/stripe-series-h"],
  ["stripe", "2023-03-15", 50e9, "funding", "Stripe", "https://stripe.com/newsroom/news/stripe-series-i-employee-liquidity"],
  ["stripe", "2024-02-28", 65e9, "employee_tender_implied", "Stripe", "https://stripe.com/newsroom/news/employee-liquidity-feb-2024"],
  ["stripe", "2025-02-27", 91.5e9, "employee_tender_implied", "Law360 citing Stripe", "https://www.law360.com/fintech/articles/2303708/stripe-says-it-s-valued-at-91-5b-through-tender-offer"],
];

export function queryCompanyValuationHistory(companyId) {
  const disclosures = issuerValuations.map(({ id, companyId, publishedOn, basis, valuationUsd, company, sourceUrl }) =>
    ({ id, companyId, publishedOn, basis, valuationUsd, source: company, sourceUrl }));
  return [...disclosures, ...historicalValuations.map(([companyId, publishedOn, valuationUsd, basis, source, sourceUrl]) =>
    ({ id: `${companyId}-${publishedOn}`, companyId, publishedOn, valuationUsd, basis, source, sourceUrl }))]
    .filter(item => !companyId || item.companyId === companyId)
    .sort((a, b) => a.publishedOn.localeCompare(b.publishedOn));
}

export function queryCompanyValuations(companyId, openAi = openAiHolding) {
  const marks = [...priorHoldings, openAiHolding, openAi, stripeHolding]
    .filter(holding => !companyId || holding.companyId === companyId)
    .map(holding => ({
      ...holding, basis: "fund_fair_value",
      sharePriceUsd: Math.round(holding.positionValueUsd / holding.shares * 100) / 100,
    }));
  const history = [...new Map(marks.map(mark =>
    [JSON.stringify([mark.companyId, mark.shareClass, mark.source, mark.asOf]), mark])).values()]
    .sort((a, b) => a.asOf.localeCompare(b.asOf));
  return {
    valuations: issuerValuations.filter(item => !companyId || item.companyId === companyId)
      .map(item => ({ ...item, pricingSources: priceSources[item.companyId] ?? [] })),
    valuationHistory: queryCompanyValuationHistory(companyId),
    sharePrices: [openAiHolding, stripeHolding].flatMap(holding => history.findLast(mark =>
      mark.companyId === holding.companyId && mark.shareClass === holding.shareClass && mark.source === holding.source) ?? []),
    sharePriceHistory: history,
  };
}

export async function queryFreshCompanyValuations(companyId) {
  if (companyId && companyId !== "openai") return queryCompanyValuations(companyId);
  return queryCompanyValuations(companyId, await readOpenAiHolding().catch(() => openAiHolding));
}
