export const sessionStart = Date.UTC(2026, 11, 21, 15);
export const minute = 60_000;
export const finalCursor = 3;
export const source = "Synthetic market session";

const instruments = [
  ["SPX", "S&P 500", "macro", "pts", 6812.45, 6800],
  ["NDX", "Nasdaq-100", "macro", "pts", 25136.18, 25012],
  ["DJI", "Dow Jones", "macro", "pts", 48018.22, 48110],
  ["XAU", "Gold · spot", "macro", "USD/oz", 4356.60, 4327],
  ["WTI", "WTI crude", "macro", "USD/bbl", 58.42, 57.31],
  ["US10Y", "US Treasury 10Y", "macro", "%", 4.18, 4.15],
  ["DXY", "US Dollar Index", "macro", "pts", 98.47, 98.69],
  ["VIX", "Volatility Index", "macro", "pts", 16.38, 15.90],
  ["NVDA", "NVIDIA", "equity", "USD", 182.64, 179.16],
  ["AAPL", "Apple", "equity", "USD", 271.84, 272.16],
  ["MSFT", "Microsoft", "equity", "USD", 482.31, 478.80],
  ["AMZN", "Amazon", "equity", "USD", 229.33, 230.48],
  ["GOOGL", "Alphabet", "equity", "USD", 306.18, 304.55],
  ["META", "Meta Platforms", "equity", "USD", 657.29, 653.47],
  ["TSLA", "Tesla", "equity", "USD", null, 451.32],
  ["BTC", "Bitcoin", "crypto", "USD", 89412.6, 88162.3],
  ["ETH", "Ethereum", "crypto", "USD", 3057.32, 3090],
  ["SOL", "Solana", "crypto", "USD", 128.72, 125.82],
  ["HYPE", "Hyperliquid", "crypto", "USD", 25.14, 24.82],
].map(([id, name, group, unit, value, baseline]) => ({ id: String(id), name: String(name),
  group: String(group), unit: String(unit), value: typeof value === "number" ? value : null,
  baseline: Number(baseline) }));

const news = [
  { id: "wire-1", at: -17, category: "Crypto", title: "Bitcoin trades above $89,000 in early US hours", instruments: ["BTC", "ETH"] },
  { id: "wire-2", at: -8, category: "Markets", title: "Chipmakers lead early gains as NVIDIA advances", instruments: ["NVDA", "NDX"] },
  { id: "wire-3", at: -2, category: "Geopolitics", title: "Shipping operators weigh rerouting after new Red Sea advisory", instruments: ["WTI", "XAU"] },
  { id: "wire-4", at: 2, category: "Markets", title: "US stocks extend gains as the S&P 500 clears 6,830", instruments: ["SPX", "NVDA"] },
];

const launches = [
  { id: "chain-log-001", symbol: "HBR", name: "Harbor", at: -14, liquidity: 187400 },
  { id: "chain-log-002", symbol: "RLY", name: "Relay", at: -5, liquidity: 96400 },
  { id: "chain-log-003", symbol: "ORBT", name: "Orbit", at: 3, liquidity: 42800 },
];

const tendiesContract = "0x45242320DBB855EeA8Fd36804C6487E10E97FCF9";
const trackedTokens = [{
  id: "robinhood-chain:" + tendiesContract.toLowerCase(),
  chain: "Robinhood Chain",
  name: "Tendies",
  contract: tendiesContract,
  source: "Blockscout",
  sourceUrl: "https://robinhoodchain.blockscout.com/token/" + tendiesContract,
}];

function metadata(observedAt, freshness = "live", isStale = false) {
  return { source, observedAt, freshness, isStale };
}

export function queryOverview(cursor = 0) {
  if (!Number.isInteger(cursor) || cursor < 0 || cursor > finalCursor) {
    throw new RangeError("cursor must be an integer from 0 through 3");
  }

  const asOf = sessionStart + cursor * minute;
  return {
    cursor, asOf, simulated: true, source, trackedTokens,
    quotes: instruments.map((instrument, index) => {
      const { id, value: initial, baseline } = instrument;
      const changed = cursor >= 1 && (id === "SPX" || id === "NVDA");
      const value = changed ? (id === "SPX" ? 6833.87 : 185.10) : initial;
      const observation = value === null ? null : metadata(
        id === "US10Y" ? sessionStart - 1440 * minute :
          sessionStart + (changed ? 1 : id === "HYPE" ? -55 : id === "NVDA" ? -15 : 0) * minute,
        id === "US10Y" ? "daily" : id === "NVDA" && !changed ? "delayed" : "live",
        id === "HYPE",
      );
      const change = value === null ? null : id === "US10Y"
        ? Math.round((value - baseline) * 100) : (value / baseline - 1) * 100;
      const points = value === null ? [] : id === "US10Y"
        ? [{ at: sessionStart - 2880 * minute, value: baseline }, { at: observation.observedAt, value }]
        : Array.from({ length: 31 }, (_, step) => {
          const progress = step / 30;
          const wave = Math.sin(step * 0.68 + index) * 0.0017 + Math.sin(step * 1.51) * 0.00065;
          return { at: sessionStart + (step - 30 - (id === "NVDA" ? 15 : id === "HYPE" ? 55 : 0)) * minute,
            value: step === 30 ? (initial ?? value) : baseline + (initial - baseline) * progress + baseline * wave };
        });
      if (changed) points.push({ at: observation.observedAt, value });
      return { ...instrument, value, change, changeUnit: id === "US10Y" ? "bp" : "%",
        comparison: id === "US10Y" ? "Previous daily observation" : "Previous session reference",
        observation, points };
    }),
    news: news.filter(({ at }) => at <= cursor).toReversed().map(({ at, ...item }) => {
      const publishedAt = sessionStart + at * minute;
      return { ...item, publishedAt, ...metadata(publishedAt) };
    }),
    launches: launches.filter(({ at }) => at <= cursor).toReversed().map(({ at, ...item }) => ({
      ...item, chain: "Robinhood Chain", ...metadata(sessionStart + at * minute),
    })),
  };
}
