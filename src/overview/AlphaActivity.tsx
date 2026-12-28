import { useEffect, useState } from "react";

type Swap = {
  evidenceId: string; direction: "buy" | "sell"; at: number; quoteWei: string; sourceUrl: string;
};

type Flow = {
  token: string; contract: string; netWei: string; buyWei: string; sellWei: string;
  rank: number | null; unrankedReason: string | null; buys: number; sells: number; excluded: number; swaps: Swap[];
};

type Activity = {
  status: "observed" | "stale" | "unavailable"; reason: string | null;
  throughAt: number | null; fromAt: number | null; complete: boolean; rows: Flow[];
};

const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const shortTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const short = (id: string) => id.slice(0, 8) + "…" + id.slice(-4);

function eth(value: string, signed = false) {
  const raw = BigInt(value);
  const magnitude = raw < 0n ? -raw : raw;
  const sign = raw < 0n ? "−" : signed && raw > 0n ? "+" : "";
  const scaled = magnitude / 10n ** 13n;
  if (!scaled && magnitude) return sign + "<0.00001";
  const whole = scaled / 100_000n;
  const fraction = (scaled % 100_000n).toString().padStart(5, "0").replace(/0+$/, "");
  return sign + whole.toLocaleString() + (fraction ? "." + fraction : "");
}

const unranked: Record<string, string> = {
  incomplete_window: "The full window is unavailable for this pool.",
  fewer_than_two_buys: "Fewer than two covered buy transactions.",
  no_positive_flow: "Covered buys did not exceed covered sells.",
  ambiguous_flow: "Complex or unsupported swaps prevent a reliable rank.",
  stale_window: "Ranking paused. This is the last retained window.",
};

export function AlphaActivity() {
  const [activity, setActivity] = useState<Activity | null>(null);
  const [error, setError] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch("/api/alpha/activity", {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        });
        if (!response.ok) throw new Error("Activity request failed");
        const report: Activity = await response.json();
        if (controller.signal.aborted) return;
        setActivity(report);
        setError(false);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 60_000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  const rows = activity?.rows ?? [];
  const selected = rows.find(row => row.token === selectedId) ?? rows[0];
  const stale = error || activity?.status === "stale";
  const coverage = activity?.fromAt != null && activity.throughAt != null
    ? `${time.format(activity.fromAt)} to ${shortTime.format(activity.throughAt)}`
    : null;

  function inspect(row: Flow) {
    setSelectedId(row.token);
    if (window.matchMedia("(max-width: 760px)").matches) {
      requestAnimationFrame(() => document.getElementById("alpha-flow-evidence")?.focus());
    }
  }

  return <div className="alpha-columns alpha-flow">
    <section className="alpha-launches" aria-labelledby="alpha-activity-heading">
      <div className="section-head">
        <h2 id="alpha-activity-heading">Pool activity</h2><span className="alpha-scope">Robinhood Chain · Pons v3</span>
      </div>
      {rows.length > 0 && <table>
        <thead><tr><th scope="col">Contract</th><th scope="col">Net ETH</th><th scope="col">Buys / sells</th><th scope="col">Rank</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.token} className={row.token === selected?.token ? "selected" : ""}>
          <th scope="row"><button type="button" className="alpha-row-action" aria-pressed={row.token === selected?.token}
            aria-label={`Inspect ${row.contract}`} onClick={() => inspect(row)}>{short(row.contract)}</button></th>
          <td>{eth(row.netWei, true)}</td>
          <td>{row.buys} / {row.sells}</td>
          <td>{stale || row.rank == null ? "—" : row.rank}</td>
        </tr>)}</tbody>
      </table>}
      <p className="alpha-coverage" role="status">
        {coverage ? `${coverage} · ${stale ? "Last known activity" : activity?.complete ? "Finalized activity" : "Partial window"}` :
          error ? "Couldn’t refresh pool activity." :
            activity?.reason === "activity_log_budget" ? "The scan exceeded its log budget. This window is unavailable." :
            !activity ? "Loading pool activity…" : "Waiting for a complete collection pass on covered pools."}
      </p>
    </section>
    {selected && <aside className="alpha-detail" aria-labelledby="alpha-flow-evidence">
      <div className="section-head">
        <h2 id="alpha-flow-evidence" tabIndex={-1}>Swap evidence</h2>
        <span className="alpha-scope">ETH pool flow</span>
      </div>
      <dl>
        <div><dt>Token contract</dt><dd><code>{selected.contract}</code></dd></div>
        <div><dt>Net buy-side flow</dt><dd>{eth(selected.netWei, true)} ETH</dd></div>
        <div><dt>Covered buys / sells</dt><dd>{eth(selected.buyWei)} / {eth(selected.sellWei)} ETH</dd></div>
        <div><dt>Excluded swaps</dt><dd>{selected.excluded}</dd></div>
      </dl>
      <p className="alpha-flow-note">
        {stale ? unranked.stale_window :
          selected.unrankedReason ? unranked[selected.unrankedReason] :
            "Ranked by positive net ETH across at least two covered buy transactions."}
        {" "}Wallet attribution and exit depth are unverified.
      </p>
      {selected.swaps.length > 0 && <ul className="alpha-swap-list" aria-label="Recent covered swaps">
        {selected.swaps.map(swap => <li key={swap.evidenceId}>
          <span>{swap.direction === "buy" ? "Buy" : "Sell"}</span>
          <span>{eth(swap.quoteWei)} ETH</span>
          <a href={swap.sourceUrl} target="_blank" rel="noreferrer"
            aria-label={`View ${swap.direction} transaction at ${time.format(swap.at)}`}>{shortTime.format(swap.at)} ↗</a>
        </li>)}
      </ul>}
    </aside>}
  </div>;
}
