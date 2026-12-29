import { skipToken, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

type ChartNetwork = "eth" | "robinhood" | "solana";

async function indexedPool(network: ChartNetwork, pool: string, token: string, signal: AbortSignal) {
  const id = network + "_" + pool.toLowerCase();
  const response = await fetch("https://api.geckoterminal.com/api/v2/networks/" + network +
    "/pools/" + encodeURIComponent(pool), { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error("Chart coverage check unavailable");
  const { data } = await response.json();
  return data?.id === id && data?.relationships?.base_token?.data?.id === network + "_" + token.toLowerCase();
}

export function AlphaPriceHistory({ network, pool, symbol, dark, verifyToken, retained }: {
  network: ChartNetwork; pool: string; symbol: string; dark: boolean; verifyToken?: string; retained?: ReactNode;
}) {
  const coverage = useQuery({
    queryKey: ["alpha-chart-coverage", network, pool, verifyToken],
    queryFn: verifyToken ? ({ signal }) => indexedPool(network, pool, verifyToken, signal) : skipToken,
    staleTime: 5 * 60_000,
  });
  const chartUrl = `https://www.geckoterminal.com/${network}/pools/${encodeURIComponent(pool)}`;
  const chartFrame = chartUrl + "?embed=1&info=0&swaps=1&chart_type=price&resolution=15m&" +
    (dark ? "light_chart=0&bg_color=0b0c0e" : "light_chart=1&bg_color=ffffff");
  const supported = !verifyToken || coverage.data === true;

  return <>
    <div className="alpha-history-head">
      <h3>Price history</h3>
      {supported && <a href={chartUrl} target="_blank" rel="noreferrer">GeckoTerminal ↗</a>}
    </div>
    {supported ? <>
      <iframe className="alpha-history-frame" title={symbol + " live chart and transactions from GeckoTerminal"}
        src={chartFrame} referrerPolicy="no-referrer" allowFullScreen/>
      {retained && <details className="alpha-proof alpha-history-evidence">
        <summary>Finalized swap marks</summary>
        {retained}
      </details>}
    </> : coverage.isPending ? <p className="alpha-empty-chart alpha-history-loading" role="status">Checking live chart coverage…</p> : <>
      <p className="alpha-empty-chart" role="status">{coverage.isError
        ? "Couldn’t check GeckoTerminal coverage." : "GeckoTerminal has no chart for this pool and token."}</p>
      {retained}
    </>}
  </>;
}
