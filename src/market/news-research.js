export const wireTopics = {
  investing: {
    name: "Investing",
    search: 'investing OR "stock market" OR equities OR "Treasury yields"',
    headline: /\b(?:investing|equity markets?|equities|stock markets?|treasury yields?|bond yields?|market futures|earnings|dividends?|stock buybacks?|S&P 500|Nasdaq)\b/i,
  },
  ai: {
    name: "AI & chips",
    search: '"artificial intelligence" OR semiconductors OR "AI chips" OR "large language models"',
    headline: /\b(?:AI|artificial intelligence|semiconductors?|chipmakers?|GPUs?|language models?|LLMs?|inference|OpenAI|Anthropic|NVIDIA)\b/i,
  },
  launches: {
    name: "Chain launches",
    search: '("mainnet" OR "testnet" OR "layer 2" OR "rollup") ("launch" OR "goes live" OR "announces")',
    headline: /\b(?:mainnet|testnet|layer[- ](?:1|2|one|two)|rollups?|OP Stack|superchain|chain launch)\b/i,
  },
  geopolitics: {
    name: "Geopolitics",
    search: 'sanctions OR diplomacy OR tariffs OR ceasefire OR "trade policy"',
    headline: /\b(?:sanctions?|diplomacy|tariffs?|ceasefire|trade policy|trade talks|export controls|invasion|military|peace talks)\b/i,
  },
};

export const channelTopics = { markets: "investing", tech: "ai", world: "geopolitics", crypto: "launches" };
export const channelSearches = {
  markets: 'markets OR stocks OR "Federal Reserve" OR "Treasury yields"',
  tech: 'technology OR "artificial intelligence" OR semiconductors OR software',
  world: 'geopolitics OR diplomacy OR sanctions OR trade OR elections',
  crypto: 'crypto OR blockchain OR stablecoin OR mainnet OR testnet',
};

const companies = {
  AAPL: { search: '"Apple Inc." OR AAPL OR iPhone', match: /\b(?:Apple Inc\.?|AAPL|iPhone|iPad|macOS)\b|\bApple\b.*\b(?:earnings|App Store|shares|MacBook|antitrust)\b/i },
  AMZN: { search: 'Amazon OR AMZN OR "Amazon Web Services"', match: /\b(?:Amazon\.com|AMZN|Amazon Web Services|AWS)\b|\bAmazon\b.*\b(?:shares|Prime|earnings|warehouse|cloud|retail|workers)\b/i },
  ANT: { search: 'Anthropic OR "Anthropic Claude"', match: /\bAnthropic\b/i },
  GOOGL: { search: '"Alphabet Inc." OR GOOGL OR Google', match: /\b(?:Alphabet Inc\.?|GOOGL|Google)\b/i },
  META: { search: '"Meta Platforms" OR "Meta stock" OR Facebook OR Instagram', match: /\b(?:Meta Platforms|Facebook|Instagram|WhatsApp)\b|\bMeta\b.*\b(?:shares|earnings|antitrust|Llama|Threads|Zuckerberg)\b/i },
  MSFT: { search: 'Microsoft OR MSFT OR "Microsoft Azure"', match: /\b(?:Microsoft|MSFT)\b/i },
  NET: { search: '"Cloudflare" OR "Cloudflare NET"', match: /\bCloudflare\b/i },
  NVDA: { search: 'NVIDIA OR NVDA', match: /\b(?:NVIDIA|NVDA)\b/i },
  SPCX: { search: 'SpaceX OR SPCX', match: /\b(?:SpaceX|SPCX)\b/i },
  TSLA: { search: 'Tesla OR TSLA', match: /\bTSLA\b|\bTesla\b(?!\s+(?:coil|road|unit))/i },
  openai: { search: 'OpenAI OR ChatGPT', match: /\b(?:OpenAI|ChatGPT)\b/i },
  stripe: { search: '"Stripe payments" OR "Stripe fintech"', match: /\bStripe\b.*\b(?:payments?|fintech|valuation|funding|startup|tender)\b/i },
};

export function matchesTopic(item, topic) {
  return !topic || (Object.hasOwn(wireTopics, topic) && wireTopics[topic].headline.test(
    [item.title, item.sourceCategory, ...(item.sourceCategories ?? [])].join(" ")));
}

export function headlineMentions(title, company) {
  return Object.hasOwn(companies, company) && companies[company].match.test(title);
}

export function companySearch(id) {
  return Object.hasOwn(companies, id) ? companies[id].search : null;
}

export function researchLinks(query) {
  return [
    { name: "Google News", site: "" },
    { name: "Reuters", site: "reuters.com" },
    { name: "AP", site: "apnews.com" },
  ].map(({ name, site }) => {
    const url = new URL("https://news.google.com/search");
    url.search = new URLSearchParams({
      q: site ? `(${query}) site:${site}` : query, hl: "en-US", gl: "US", ceid: "US:en",
    }).toString();
    return { name, url: url.href };
  });
}
