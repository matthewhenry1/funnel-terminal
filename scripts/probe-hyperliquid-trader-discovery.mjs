// Run offline from the Worker. Prints a bounded proposed cohort for operator review.
const url = "https://stats-data.hyperliquid.xyz/Mainnet/leaderboard";
const maxBytes = 64 * 1024 * 1024;
const response = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: "error" });
if (!response.ok || !response.body) throw new Error("Hyperliquid discovery feed unavailable");
const reader = response.body.getReader();
const decoder = new TextDecoder();
let raw = "";
let bytes = 0;
try {
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) throw new Error("Discovery feed exceeded the offline size limit");
    raw += decoder.decode(value, { stream: true });
  }
} finally {
  await reader.cancel();
}
const { leaderboardRows } = JSON.parse(raw + decoder.decode());
const eligible = leaderboardRows.flatMap(row => {
  const month = row.windowPerformances?.find(([window]) => window === "month")?.[1];
  if (!/^0x[0-9a-f]{40}$/.test(row.ethAddress) || !Number.isFinite(Number(month?.pnl)) ||
      Number(month.pnl) <= 0 || !(Number(month.vlm) > 0)) return [];
  return [{ address: row.ethAddress, leaderboardMonthPnl: month.pnl, leaderboardMonthVolume: month.vlm }];
});
const cohort = [...new Map(eligible.sort((a, b) => Number(b.leaderboardMonthPnl) - Number(a.leaderboardMonthPnl))
  .map(row => [row.address, row])).values()].slice(0, 20);
const modified = Date.parse(response.headers.get("Last-Modified") ?? "");
console.log(JSON.stringify({ sourceUrl: url, observedAt: Number.isFinite(modified) ? modified : null,
  retrievedAt: Date.now(), bytes, methodology: "Positive monthly leaderboard PnL and reported trading volume",
  entries: leaderboardRows.length, cohort }, null, 2));
