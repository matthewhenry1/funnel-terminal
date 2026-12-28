export const tendies = {
  id: "TENDIES",
  name: "Tendies",
  group: "crypto",
  unit: "USD",
  chain: "Robinhood Chain",
  contract: "0x45242320DBB855EeA8Fd36804C6487E10E97FCF9",
};

const treasury = [
  ["US3M", "US Treasury 3M", "%"], ["US2Y", "US Treasury 2Y", "%"], ["US3Y", "US Treasury 3Y", "%"],
  ["US5Y", "US Treasury 5Y", "%"], ["US10Y", "US Treasury 10Y", "%"], ["US30Y", "US Treasury 30Y", "%"],
  ["US10Y2Y", "US Treasury 10Y − 2Y", "bp"], ["US10Y3M", "US Treasury 10Y − 3M", "bp"],
];
export const treasuryIds = treasury.map(([id]) => id);
export const dailyMacroIds = [...treasuryIds, "WTI", "BRENT"];
export const ribbonIds = ["SPY", "QQQ", "XAU", "WTI", "US10Y"];

export const liveSources = {
  SPY: "Chainlink equity reference",
  QQQ: "Chainlink equity reference",
  ...Object.fromEntries(treasuryIds.map(id => [id, "U.S. Treasury"])),
  WTI: "U.S. Energy Information Administration via FRED",
  BRENT: "U.S. Energy Information Administration via FRED",
  BTC: "Chainlink · HyperEVM",
  ETH: "Chainlink · HyperEVM",
  SOL: "Chainlink · HyperEVM",
  HYPE: "Chainlink · HyperEVM",
  TENDIES: "Uniswap v3 · Robinhood Chain",
  XAU: "Chainlink spot gold reference",
  AAPL: "Chainlink equity reference",
  AMZN: "Chainlink equity reference",
  GOOGL: "Chainlink equity reference",
  META: "Chainlink equity reference",
  MSFT: "Chainlink equity reference",
  NVDA: "Chainlink equity reference",
  TSLA: "Chainlink equity reference",
  ANT: "Chainlink equity reference",
  NET: "Published market close",
};

export const instruments = [
  { id: "SPX", name: "S&P 500", group: "macro", unit: "pts" },
  { id: "NDX", name: "Nasdaq-100", group: "macro", unit: "pts" },
  { id: "SPY", name: "S&P 500 ETF", group: "macro", unit: "USD", tracksBenchmark: "SPX" },
  { id: "QQQ", name: "Nasdaq-100 ETF", group: "macro", unit: "USD", tracksBenchmark: "NDX" },
  { id: "DJI", name: "Dow Jones", group: "macro", unit: "pts" },
  { id: "XAU", name: "Gold · spot", group: "macro", unit: "USD/oz" },
  { id: "WTI", name: "WTI crude", group: "macro", unit: "USD/bbl" },
  { id: "BRENT", name: "Brent crude", group: "macro", unit: "USD/bbl" },
  ...treasury.map(([id, name, unit]) => ({ id, name, group: "macro", unit })),
  { id: "DXY", name: "US Dollar Index", group: "macro", unit: "pts" },
  { id: "VIX", name: "Volatility Index", group: "macro", unit: "pts" },
  { id: "NVDA", name: "NVIDIA", group: "equity", unit: "USD" },
  { id: "AAPL", name: "Apple", group: "equity", unit: "USD" },
  { id: "MSFT", name: "Microsoft", group: "equity", unit: "USD" },
  { id: "AMZN", name: "Amazon", group: "equity", unit: "USD" },
  { id: "GOOGL", name: "Alphabet", group: "equity", unit: "USD" },
  { id: "META", name: "Meta Platforms", group: "equity", unit: "USD" },
  { id: "TSLA", name: "Tesla", group: "equity", unit: "USD" },
  { id: "ANT", name: "Anthropic", group: "equity", unit: "USD" },
  { id: "NET", name: "Cloudflare", group: "equity", unit: "USD" },
  { id: "SPCX", name: "SpaceX", group: "equity", unit: "USD" },
  { id: "BTC", name: "Bitcoin", group: "crypto", unit: "USD" },
  { id: "ETH", name: "Ethereum", group: "crypto", unit: "USD" },
  { id: "SOL", name: "Solana", group: "crypto", unit: "USD" },
  { id: "HYPE", name: "Hyperliquid", group: "crypto", unit: "USD" },
];
