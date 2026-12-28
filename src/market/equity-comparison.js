export const sessionCloseComparison = "Regular-session closes";
export const intradayComparison = "Intraday vs prior close";
export const equityChangeUnavailable = "Regular-session change unavailable";

// Reference quotes can supply prices and historical observations. Session
// returns have a separate contract shared by the watchlist and MCP.
export function withSessionComparison(quote) {
  if (quote.state !== "available" || quote.comparison === sessionCloseComparison) return quote;
  const referenceChange = Number.isFinite(quote.change) ? {
    value: quote.change, comparison: quote.comparison, window: quote.comparisonWindow ?? null,
  } : undefined;
  return {
    ...quote, change: null, changeUnit: "%", comparison: sessionCloseComparison, comparisonWindow: null,
    ...(referenceChange && { referenceChange }),
  };
}
