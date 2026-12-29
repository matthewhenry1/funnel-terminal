import { useState } from "react";
import type { z } from "zod";
import type { launches } from "../mcp/contracts.js";
import type { alphaDiscoveryOutput } from "../onchain/alpha-discovery.js";
import { age, short, stamp, TokenGlyph } from "./AlphaActivity.js";
import "./alpha-discovery.css";

type Discovery = z.infer<typeof alphaDiscoveryOutput>;
const usd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });
const change = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero", maximumFractionDigits: 2 });
const modes = [["trending", "Trending · 1h"], ["recent", "New pools"]] as const;

export function AlphaDiscovery({ data, error, mode, onMode }: {
  data: Discovery | null; error: boolean; mode: Discovery["mode"]; onMode: (mode: Discovery["mode"]) => void;
}) {
  const [memes, setMemes] = useState(false);
  const memeFilter = mode === "trending" && memes;
  const tokens = (data?.tokens ?? []).filter(token => !memeFilter || token.meme);
  const now = Date.now();
  const retrievedAt = data?.retrievedAt ?? null;
  const delayed = data?.state === "stale" || (error && retrievedAt !== null);
  const pending = !error && (!data || data.reason === "pending_collection");
  const status = pending ? "Checking Jupiter…" : delayed ? "Delayed" :
    data?.reason === "rate_limited" ? "Jupiter rate limited" :
    error || data?.state === "unavailable" ? "Feed unavailable" : null;

  return <section className="alpha-discovery" aria-labelledby="alpha-discovery-title">
    <header className="alpha-discovery-header">
      <h2 id="alpha-discovery-title">Solana discovery</h2>
      <div className="alpha-discovery-controls">
        <div className="alpha-views" role="group" aria-label="Discovery feed">
          {modes.map(([value, label]) => <button key={value} type="button" aria-pressed={mode === value}
            onClick={() => onMode(value)}>{label}</button>)}
        </div>
        {mode === "trending" && <label className="alpha-discovery-memes"><input type="checkbox" checked={memes}
          onChange={event => setMemes(event.currentTarget.checked)}/> Memes only</label>}
      </div>
      <div className="alpha-discovery-source">
        {status && <span role="status">{status}</span>}
        {retrievedAt !== null && <time dateTime={new Date(retrievedAt).toISOString()} title={stamp.format(retrievedAt)}>
          Checked {age(retrievedAt, now)} ago</time>}
        <a href={data?.source.url ?? "https://jup.ag/pulse"} target="_blank" rel="noreferrer">Jupiter ↗</a>
      </div>
    </header>
    {tokens.length ? <table aria-label={mode === "trending" ? "Jupiter trending Solana tokens" : "Jupiter recent Solana pools"}>
      <thead><tr><th scope="col">Token</th><th scope="col">1h change</th><th scope="col">1h volume</th>
        <th scope="col" className="alpha-discovery-wide">Liquidity</th><th scope="col" className="alpha-discovery-wide">First pool</th></tr></thead>
      <tbody>{tokens.map(token => <tr key={token.mint}>
        <th scope="row">
          <a href={`https://jup.ag/tokens/${token.mint}`} target="_blank" rel="noreferrer" title={token.mint}>
            <TokenGlyph identity={{ symbol: token.symbol, name: token.name }} contract={token.mint} imageUrl={token.icon}/>
            <span><strong>{token.symbol}</strong><small>{token.name}</small></span>
          </a>
        </th>
        <td className={token.change1hPercent == null || token.change1hPercent === 0 ? "" : token.change1hPercent > 0 ? "up" : "down"}>
          {token.change1hPercent === null ? "—" : change.format(token.change1hPercent) + "%"}</td>
        <td>{token.volume1hUsd === null ? "—" : usd.format(token.volume1hUsd)}</td>
        <td className="alpha-discovery-wide">{token.liquidityUsd === null ? "—" : usd.format(token.liquidityUsd)}</td>
        <td className="alpha-discovery-wide">{token.firstPoolAt === null ? "—" :
          <time dateTime={new Date(token.firstPoolAt).toISOString()} title={stamp.format(token.firstPoolAt)}>{age(token.firstPoolAt, now)} ago</time>}</td>
      </tr>)}</tbody>
    </table> : !status && <p className="alpha-empty" role="status">
      {memeFilter ? "Jupiter hasn’t tagged any tokens in this list as memes." : "Jupiter returned an empty list."}</p>}
  </section>;
}

type Launches = z.infer<typeof launches>;

export function AlphaLaunchDiscovery({ data, error }: { data: Launches | null; error: boolean }) {
  const now = Date.now();
  const through = data?.coverage?.throughAt ?? null;
  const entries = data?.launches ?? [];
  const symbolCounts = new Map<string, number>();
  for (const launch of entries) {
    const symbol = launch.identity?.symbol;
    if (symbol) symbolCounts.set(symbol, (symbolCounts.get(symbol) ?? 0) + 1);
  }
  const status = error || data?.state === "unavailable" ? "Launch feed unavailable" :
    !data ? "Checking Robinhood Chain…" : through !== null && now - through > 30 * 60_000 ? "Delayed" : null;
  return <section className="alpha-discovery alpha-launch-discovery" aria-labelledby="alpha-launch-discovery-title">
    <header className="alpha-discovery-header">
      <h2 id="alpha-launch-discovery-title">New Pons launches</h2>
      <div className="alpha-discovery-source">
        {status && <span role="status">{status}</span>}
        {through !== null && <time dateTime={new Date(through).toISOString()} title={stamp.format(through)}>
          Finalized through {stamp.format(through)}
        </time>}
      </div>
    </header>
    {entries.length > 0 ? <table aria-label="Finalized Pons launches">
      <thead><tr><th scope="col">Token</th><th scope="col">Launched</th><th scope="col">Receipt</th></tr></thead>
      <tbody>{entries.map(launch => <tr key={launch.evidenceId}>
        <th scope="row">
          <a href={`/alpha/${launch.id}`} title={launch.contract}>
            <TokenGlyph identity={launch.identity} contract={launch.contract} imageUrl={launch.identity?.imageUrl}/>
            <span><strong>{launch.identity?.symbol || short(launch.contract)}</strong>
              <small>{(symbolCounts.get(launch.identity?.symbol ?? "") ?? 0) > 1 ?
                short(launch.contract) : launch.identity?.name || short(launch.contract)}</small></span>
          </a>
        </th>
        <td><time dateTime={new Date(launch.launchedAt).toISOString()} title={stamp.format(launch.launchedAt)}>
          {age(launch.launchedAt, now)} ago</time></td>
        <td><a className="alpha-launch-receipt" href={launch.sourceUrl} target="_blank" rel="noreferrer"
          aria-label={`Launch receipt for ${launch.identity?.symbol || short(launch.contract)}`}>View ↗</a></td>
      </tr>)}</tbody>
    </table> : !status && <p className="alpha-empty" role="status">No finalized Pons launches in the retained catalog.</p>}
  </section>;
}
