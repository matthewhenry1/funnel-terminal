import { useState } from "react";
import type { z } from "zod";
import type { launches } from "../mcp/contracts.js";
import type { alphaDiscoveryOutput } from "../onchain/alpha-discovery.js";
import { age, short, stamp, TokenGlyph } from "./AlphaActivity.js";
import "./alpha-discovery.css";

type Discovery = z.infer<typeof alphaDiscoveryOutput>;
type Launches = z.infer<typeof launches>;
export type DiscoveryNetwork = "" | "robinhood" | "solana";
type Feed<T> = { data: T | null; error: boolean };

const usd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });
const change = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero", maximumFractionDigits: 2 });
const columns = [
  ["symbol", "Token"], ["at", "Launch / first pool"], ["change", "1h change"],
  ["volume", "1h volume"], ["liquidity", "Liquidity"],
] as const;
type SortKey = (typeof columns)[number][0];
type Row = {
  key: string; address: string; symbol: string; name: string; icon: string | null | undefined;
  network: DiscoveryNetwork; link: string; receipt: string | null; at: number | null;
  change: number | null; volume: number | null; liquidity: number | null; meme: boolean; delayed: boolean;
};

function compareRows(a: Row, b: Row, key: SortKey, ascending: boolean) {
  const left = a[key];
  const right = b[key];
  if (left === null || right === null) return Number(left === null) - Number(right === null);
  const order = typeof left === "string" ? left.localeCompare(String(right)) : left - Number(right);
  return order * (ascending ? 1 : -1);
}

function metric(key: SortKey, row: Row) {
  if (key === "change") {
    const value = row.change;
    if (value === null) return "—";
    return <span className={value > 0 ? "up" : value < 0 ? "down" : undefined}>{change.format(value)}%</span>;
  }
  if (key !== "liquidity" && key !== "volume") return null;
  return row[key] === null ? "—" : usd.format(row[key]);
}

export function AlphaDiscovery({ robinhood, solana, network, mode, onNetwork, onMode }: {
  robinhood: Feed<Launches>; solana: Feed<Discovery>;
  network: DiscoveryNetwork; mode: Discovery["mode"];
  onNetwork: (value: DiscoveryNetwork) => void; onMode: (mode: Discovery["mode"]) => void;
}) {
  const [search, setSearch] = useState("");
  const [memes, setMemes] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({ key: "at", ascending: false });
  const now = Date.now();
  const showRobinhood = network !== "solana";
  const showSolana = network !== "robinhood";
  const through = robinhood.data?.coverage?.throughAt ?? null;
  const retrievedAt = solana.data?.retrievedAt ?? null;
  const delayedRobinhood = through !== null && (robinhood.error || now - through > 30 * 60_000);
  const delayedSolana = solana.data?.state === "stale" || (solana.error && retrievedAt !== null);
  const onlyMemes = network === "solana" && mode === "trending" && memes;
  const extended = sort.key === "volume" || sort.key === "liquidity" || sort.key === "change";
  const rows: Row[] = [
    ...(showRobinhood ? robinhood.data?.launches ?? [] : []).map(launch => ({
      key: launch.evidenceId, address: launch.contract, symbol: launch.identity?.symbol || short(launch.contract),
      name: launch.identity?.name ?? "", icon: launch.identity?.imageUrl, network: "robinhood" as const,
      link: `/alpha/${launch.id}`, receipt: launch.sourceUrl, at: launch.launchedAt, change: null, volume: null,
      liquidity: null, meme: false, delayed: delayedRobinhood,
    })),
    ...(showSolana ? solana.data?.tokens ?? [] : []).map(token => ({
      key: token.mint, address: token.mint, symbol: token.symbol, name: token.name, icon: token.icon,
      network: "solana" as const, link: `https://jup.ag/tokens/${token.mint}`, receipt: null, at: token.firstPoolAt,
      change: token.change1hPercent, volume: token.volume1hUsd, liquidity: token.liquidityUsd, meme: token.meme, delayed: delayedSolana,
    })),
  ];
  const term = search.trim();
  const visible = rows.filter(row => (!onlyMemes || row.meme) && (
    [row.symbol, row.name].some(value => value.toLowerCase().includes(term.toLowerCase())) ||
    (row.network === "solana" ? row.address.includes(term) : row.address.toLowerCase().includes(term.toLowerCase()))
  )).toSorted((a, b) => compareRows(a, b, sort.key, sort.ascending));

  const robinhoodStatus = delayedRobinhood ? "Delayed" : robinhood.error || robinhood.data?.state === "unavailable" ? "Unavailable" :
    !robinhood.data ? "Checking…" : through === null || robinhood.data.state === "partial" ? "Partial coverage" : null;
  const solanaStatus = delayedSolana ? "Delayed" : solana.data?.reason === "rate_limited" ? "Rate limited" :
    solana.error ? "Unavailable" :
    !solana.data || solana.data.reason === "pending_collection" ? "Checking…" :
    solana.data.state === "unavailable" ? "Unavailable" : null;

  return <section className="alpha-discovery" aria-label="Token discovery">
    <div className="alpha-discovery-controls">
      <label className="alpha-filter-search">
        <input type="search" aria-label="Search discovery by name, symbol or address" placeholder="Find a token"
          spellCheck={false} value={search} onChange={event => setSearch(event.currentTarget.value)}/>
      </label>
      <select className="glass-control" aria-label="Discovery network" value={network}
        onChange={event => onNetwork(event.currentTarget.value as DiscoveryNetwork)}>
        <option value="">All networks</option><option value="robinhood">Robinhood Chain</option><option value="solana">Solana</option>
      </select>
      {showSolana && <select className="glass-control" aria-label="Solana discovery feed" value={mode}
        onChange={event => onMode(event.currentTarget.value as Discovery["mode"])}>
        <option value="recent">Solana · New pools</option><option value="trending">Solana · Trending 1h</option>
      </select>}
      {network === "solana" && mode === "trending" && <label className="alpha-discovery-memes">
        <input type="checkbox" checked={memes} onChange={event => setMemes(event.currentTarget.checked)}/> Memes only
      </label>}
      <select className="glass-control alpha-discovery-sort" aria-label="Sort discovery"
        value={sort.key + ":" + (sort.ascending ? "asc" : "desc")} onChange={event => {
          const [key, direction] = event.currentTarget.value.split(":") as [SortKey, "asc" | "desc"];
          setSort({ key, ascending: direction === "asc" });
        }}>
        <option value="at:desc">Newest first</option><option value="at:asc">Oldest first</option>
        <option value="symbol:asc">Token A–Z</option><option value="symbol:desc">Token Z–A</option>
        <option value="change:desc">1h gainers</option><option value="change:asc">1h losers</option>
        <option value="volume:desc">Highest 1h volume</option><option value="volume:asc">Lowest 1h volume</option>
        <option value="liquidity:desc">Highest liquidity</option><option value="liquidity:asc">Lowest liquidity</option>
      </select>
    </div>
    <div className="alpha-discovery-source" role="status">
      {showRobinhood && <span><a href="https://robinhoodchain.blockscout.com/" target="_blank" rel="noreferrer">Pons launches ↗</a>
        {robinhoodStatus && " · " + robinhoodStatus}
        {through !== null && <> · Finalized through <time dateTime={new Date(through).toISOString()}>{stamp.format(through)}</time></>}
      </span>}
      {showSolana && <span><a href={solana.data?.source.url ?? "https://jup.ag/pulse"} target="_blank" rel="noreferrer">Jupiter ↗</a>
        {solanaStatus && " · " + solanaStatus}
        {retrievedAt !== null && <> · Checked <time dateTime={new Date(retrievedAt).toISOString()} title={stamp.format(retrievedAt)}>
          {age(retrievedAt, now)} ago</time></>}
      </span>}
      {visible.length > 0 && <span>{visible.length} shown{visible.length < rows.length ? " of " + rows.length : ""}</span>}
    </div>
    {visible.length > 0 ? <table aria-label="Discovered tokens in the latest retained feeds">
      <thead><tr>{columns.map(([key, label]) => <th key={key} scope="col" data-col={key}
        aria-sort={sort.key === key ? sort.ascending ? "ascending" : "descending" : undefined}>
        <button type="button" onClick={() => setSort(current => ({ key,
          ascending: current.key === key ? !current.ascending : key === "symbol" }))}>
          {label}{sort.key === key && <span aria-hidden="true">{sort.ascending ? " ↑" : " ↓"}</span>}
        </button>
      </th>)}<th scope="col">Evidence</th></tr></thead>
      <tbody>{visible.map(row => <tr key={row.key}>
        <th scope="row">
          <a href={row.link} title={row.address} target={row.network === "solana" ? "_blank" : undefined} rel="noreferrer">
            <TokenGlyph identity={{ symbol: row.symbol, name: row.name }} contract={row.address} imageUrl={row.icon}/>
            <span><strong>{row.symbol}</strong><small>{row.name || short(row.address)}</small>
              <small>{row.network === "solana" ? "Solana" : "Robinhood Chain"}{row.delayed ? " · Delayed" : ""}</small></span>
          </a>
        </th>
        <td>{row.at === null ? "—" : <time dateTime={new Date(row.at).toISOString()} title={stamp.format(row.at)}>
          {age(row.at, now)} ago</time>}
          {extended && <small className="alpha-discovery-compact">{metric(sort.key, row)} {columns.find(([key]) => key === sort.key)?.[1].toLowerCase()}</small>}
        </td>
        <td data-col="change">{metric("change", row)}</td><td data-col="volume">{metric("volume", row)}</td>
        <td data-col="liquidity">{metric("liquidity", row)}</td>
        <td><a className="alpha-discovery-evidence" href={row.receipt ?? row.link} target="_blank" rel="noreferrer"
          aria-label={`${row.receipt ? "Launch receipt" : "Jupiter token page"} for ${row.symbol}`}>
          {row.receipt ? "Receipt" : "Jupiter"} ↗</a></td>
      </tr>)}</tbody>
    </table> : <p className="alpha-empty" role="status">
      {rows.length > 0 ? "No tokens match these filters." : "No discovery rows available in the selected feeds."}</p>}
  </section>;
}
