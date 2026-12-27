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

const priorHoldings = [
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

export function queryCompanyValuations(companyId, openAi = openAiHolding) {
  const marks = [...priorHoldings, openAiHolding, openAi, stripeHolding]
    .filter(holding => !companyId || holding.companyId === companyId)
    .map(holding => ({
      ...holding, basis: "fund_fair_value",
      sharePriceUsd: Math.round(holding.positionValueUsd / holding.shares * 100) / 100,
    }));
  const history = [...new Map(marks.map(mark => [mark.companyId + ":" + mark.asOf, mark])).values()]
    .sort((a, b) => a.asOf.localeCompare(b.asOf));
  return {
    valuations: issuerValuations.filter(item => !companyId || item.companyId === companyId)
      .map(item => ({ ...item, pricingSources: priceSources[item.companyId] ?? [] })),
    sharePrices: ["openai", "stripe"].flatMap(id => history.findLast(mark => mark.companyId === id) ?? []),
    sharePriceHistory: history,
  };
}

export async function queryFreshCompanyValuations(companyId) {
  if (companyId && companyId !== "openai") return queryCompanyValuations(companyId);
  return queryCompanyValuations(companyId, await readOpenAiHolding().catch(() => openAiHolding));
}
