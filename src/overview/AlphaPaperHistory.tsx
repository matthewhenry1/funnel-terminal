import { Fragment, useState } from "react";
import type { z } from "zod";
import type { alphaPaperHistory } from "../mcp/contracts.js";
import { PaperQuoteOutcomes, TokenGlyph, age, short, stamp } from "./AlphaActivity.js";
import "./alpha-paper-history.css";

type History = z.infer<typeof alphaPaperHistory>;
type Row = History["rows"][number];
const horizons = [[5, "5 min"], [15, "15 min"], [60, "1 hour"], [360, "6 hours"], [1440, "24 hours"]] as const;
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2, signDisplay: "exceptZero" });
const entryStates = {
  pending: "Awaiting quote", provisional: "Provisional", finalized: "Quoted",
  missed: "Missed capture", orphaned: "Reorganized", unavailable: "Unavailable",
};
const exitStates: Record<Row["exits"][number]["status"], string> = {
  pending: "Awaiting quote", provisional: "Provisional", missed: "Missed capture",
  unavailable: "Unavailable", illiquid: "Insufficient liquidity", entry_missing: "No entry",
  orphaned: "Reorganized", corrected: "Corrected", quoted: "Quoted",
};
const sampleLabels = {
  not_sampled: "No sample", outside_sample_retention: "Outside quote retention", corrected: "Corrected",
};
const signalLabels: Record<Row["signal"], string> = {
  accelerating_buy_flow: "Volume acceleration", new_buy_flow: "Buying after a quiet window",
  early_buy_flow: "Launch-window buying", net_buying: "Net buying",
};

function entryLabel(row: Row) {
  if (row.sampleState !== "sampled") return sampleLabels[row.sampleState];
  const entry = row.outcome?.observations[0];
  if (!entry) return "Unavailable";
  if (entry.reason === "entry_exit_insufficient_liquidity") return "Skipped · insufficient liquidity";
  if (entry.reason === "entry_exit_quote_unavailable") return "Skipped · exit quote unavailable";
  return entryStates[entry.state];
}

function stampTime(value: number) {
  return <time dateTime={new Date(value).toISOString()}>{stamp.format(value)}</time>;
}

export function AlphaPaperHistory({ data, error, loading, refresh, previous, next }: {
  data: History | null; error: boolean; loading: boolean; refresh: () => void; previous?: () => void; next?: () => void;
}) {
  const [horizon, setHorizon] = useState(60);
  const [expanded, setExpanded] = useState<number | null>(null);
  const rows = data?.rows ?? [];
  const now = Date.now();
  const results = rows.map(row => row.exits.find(exit => exit.minutes === horizon));
  const measured = results.filter(result => result?.profitable != null);
  const wins = measured.filter(result => result?.profitable).length;

  return <section className="alpha-paper-history" aria-labelledby="alpha-paper-history-title">
    <div className="alpha-paper-head">
      <h2 id="alpha-paper-history-title" tabIndex={-1}>Signal paper history</h2>
      <select className="glass-control" aria-label="Paper exit horizon" value={horizon}
        onChange={event => setHorizon(Number(event.currentTarget.value))}>
        {horizons.map(([value, label]) => <option key={value} value={value}>{label} exit</option>)}
      </select>
      <button type="button" className="glass-control" onClick={refresh} disabled={loading}>Refresh</button>
    </div>
    <p className="muted">Simulated 0.01 ETH entry targeted 60s after publication. Returns include pool fees and quoted price impact. Transaction gas and additional slippage are excluded.</p>
    <p role="status" className="muted">
      {error || data?.state === "unavailable" ? "Paper history unavailable." :
        loading && !data ? "Checking retained publications…" : !rows.length ? "No retained signal publications." :
        `${rows.length} ${rows.length === 1 ? "publication" : "publications"} on this page · ${measured.length} measured ${measured.length === 1 ? "exit" : "exits"} · ${wins} profitable`}
    </p>
    {rows.length > 0 && <table aria-label="Paper outcomes by signal publication">
      <thead><tr><th scope="col">Signal</th><th scope="col">Entry</th><th scope="col">Quote profit?</th></tr></thead>
      <tbody>{rows.map((row, index) => {
        const result = results[index];
        const symbol = row.identity.symbol || row.identity.name || short(row.id.split(":")[1]);
        const isExpanded = expanded === row.cursor;
        const evidenceId = `alpha-paper-evidence-${row.cursor}`;
        const entry = row.outcome?.observations[0];
        return <Fragment key={row.cursor}>
          <tr>
            <th scope="row"><a className="alpha-token-link" href={`/alpha/${row.id}`}>
              <TokenGlyph identity={row.identity} contract={row.id.split(":")[1]} imageUrl={row.identity.imageUrl}/>
              <span className="alpha-token-text"><strong>{symbol}</strong>
                <small title={signalLabels[row.signal]}>#{row.cursor} · <time dateTime={new Date(row.publishedAt).toISOString()}
                  title={stamp.format(row.publishedAt)}>{age(row.publishedAt, now)} ago</time></small>
              </span>
            </a></th>
            <td>{entryLabel(row)}
              {entry?.blockAt != null && <small>+{Math.round((entry.blockAt - row.publishedAt) / 1000)}s</small>}</td>
            <td>{result?.status === "quoted" && result.returnPercent !== null ?
              <strong className={result.profitable ? "up" : result.returnPercent < 0 ? "down" : undefined}>
                {result.profitable ? "Yes" : "No"} · {percent.format(result.returnPercent / 100)}</strong> :
              row.sampleState !== "sampled" ? sampleLabels[row.sampleState] :
              result ? exitStates[result.status] : "Unavailable"}
              <button type="button" aria-expanded={isExpanded} aria-controls={isExpanded ? evidenceId : undefined}
              aria-label={`Evidence for ${symbol}, publication ${row.cursor}`} onClick={() => setExpanded(isExpanded ? null : row.cursor)}>
              {isExpanded ? "Hide evidence" : "Evidence"}
            </button></td>
          </tr>
          {isExpanded && <tr><td colSpan={3} className="alpha-paper-evidence" id={evidenceId}>
            <dl>
              <div><dt>Pool</dt><dd><code>{row.poolId}</code></dd></div>
              <div><dt>Rule</dt><dd>{signalLabels[row.signal]}</dd></div>
              <div><dt>Evidence window ended</dt><dd>{stampTime(row.windowThroughAt)}</dd></div>
              <div><dt>Signal published</dt><dd>{stampTime(row.publishedAt)}</dd></div>
              {row.correctedAt !== null && <div><dt>Corrected</dt><dd>{stampTime(row.correctedAt)}</dd></div>}
              <div><dt>Entry</dt><dd>{entryLabel(row)}</dd></div>
            </dl>
            {row.outcome && <PaperQuoteOutcomes outcome={row.outcome} expanded/>}
          </td></tr>}
        </Fragment>;
      })}</tbody>
    </table>}
    {(previous || next) && <nav className="alpha-paper-pages" aria-label="Paper history pages">
      <button type="button" className="glass-control" disabled={!previous || loading} onClick={previous}>Newer</button>
      <button type="button" className="glass-control" disabled={!next || loading} onClick={next}>Older</button>
    </nav>}
  </section>;
}
