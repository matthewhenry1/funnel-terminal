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

export function queryCompanyValuations(companyId) {
  return {
    valuations: issuerValuations.filter(item => !companyId || item.companyId === companyId)
      .map(item => ({ ...item, pricingSources: priceSources[item.companyId] ?? [] })),
  };
}
