/**
 * @template {{ id: string, state?: string, reason?: string, change?: number | null,
 *   changeUnit?: string | null, comparison?: string | null,
 *   comparisonWindow?: { from: number, to: number } | null, points: { at: number }[],
 *   observation?: { observedAt?: number | null, isStale: boolean } | null }} Quote
 * @param {Quote[]} quotes
 * @param {number} limit
 */
export function rankMovers(quotes, limit) {
  /** @type {Map<string, { comparison: string, changeUnit: string, from: number, to: number, quotes: Quote[] }>} */
  const groups = new Map();
  const excluded = [];
  for (const quote of quotes) {
    const from = quote.comparisonWindow?.from ?? quote.points.at(-2)?.at;
    const to = quote.comparisonWindow?.to ?? quote.observation?.observedAt;
    if (quote.state !== "available" || !quote.observation || quote.observation.isStale ||
        !Number.isFinite(quote.change) || !Number.isFinite(from) || !Number.isFinite(to) ||
        from >= to || !quote.comparison || !quote.changeUnit) {
      excluded.push({ id: quote.id, reason: quote.state !== "available" ? quote.reason :
        quote.observation?.isStale ? "stale_observation" : "comparison_window_unavailable" });
      continue;
    }
    const key = [quote.comparison, quote.changeUnit, from, to].join("|");
    if (!groups.has(key)) groups.set(key, { comparison: quote.comparison, changeUnit: quote.changeUnit, from, to, quotes: [] });
    groups.get(key).quotes.push(quote);
  }
  const windows = [...groups.values()].sort((a, b) => b.to - a.to || b.from - a.from);
  return { excluded, groups: windows.flatMap(({ quotes: comparable, ...window }) => {
    if (comparable.length < 2) {
      excluded.push({ id: comparable[0].id, reason: "no_comparable_peer" });
      return [];
    }
    const gainers = comparable.filter(quote => quote.change > 0).sort((a, b) => b.change - a.change || a.id.localeCompare(b.id)).slice(0, limit);
    const losers = comparable.filter(quote => quote.change < 0).sort((a, b) => a.change - b.change || a.id.localeCompare(b.id)).slice(0, limit);
    return [{ ...window, gainers, losers }];
  }) };
}
