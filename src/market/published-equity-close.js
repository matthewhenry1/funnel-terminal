// A dated, independently reported closing price. The licensed feed takes precedence.
export const publishedCloseSource = "Published market close";

export function cloudflarePublishedClose() {
  const observedAt = Date.UTC(2026, 11, 24, 18);
  const value = 396.92;
  return {
    id: "NET", state: /** @type {const} */ ("available"), source: publishedCloseSource,
    sourceUrl: "https://www.stocktitan.net/overview/NET/", unit: "USD", value,
    change: (value / 395.37 - 1) * 100, changeUnit: "%", comparison: "Reported regular-session close",
    points: [{ at: observedAt, value }],
    observation: { source: publishedCloseSource, observedAt, retrievedAt: null, freshness: "daily", isStale: true },
  };
}
