const day = 86_400_000;
const firstDate = {
  BTC: "2010-07-18",
  ETH: "2015-08-08",
  SOL: "2020-04-10",
  HYPE: "2024-12-13",
};

export const cryptoArchiveSource = "Coin Metrics Community";
export const cryptoArchiveIds = Object.keys(firstDate);
export const cryptoArchiveLicense = {
  name: "CC BY-NC 4.0",
  url: "https://creativecommons.org/licenses/by-nc/4.0/",
};

export async function queryCryptoArchive(id, now) {
  const start = Date.parse(firstDate[id]);
  const url = new URL("https://community-api.coinmetrics.io/v4/timeseries/asset-metrics");
  const asset = id.toLowerCase();
  url.search = new URLSearchParams({
    assets: asset, metrics: "PriceUSD", frequency: "1d",
    start_time: firstDate[id], page_size: "10000",
  });
  const response = await fetch(url, { signal: AbortSignal.timeout(6500) });
  if (!response.ok) throw new Error("Coin Metrics archive HTTP " + response.status);
  const data = await response.json();
  if (!Array.isArray(data.data)) throw new Error("Invalid Coin Metrics archive");

  const byDate = new Map();
  for (const row of data.data) {
    const at = Date.parse(row.time);
    const value = Number(row.PriceUSD);
    if (row.asset === asset && Number.isFinite(at) && at % day === 0 && at >= start && at <= now &&
        Number.isFinite(value) && value > 0) byDate.set(at, { at, value });
  }
  const points = [...byDate.values()].sort((a, b) => a.at - b.at);
  const complete = points[0]?.at === start && now - points.at(-1).at <= 3 * day &&
    points.every((point, index) => index === 0 || point.at - points[index - 1].at === day) &&
    !data.next_page_url;
  return { points, complete };
}
