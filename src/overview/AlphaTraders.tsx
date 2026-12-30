import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import type { z } from "zod";
import { networks, providers } from "../research/traders/contract.js";
import type { activityOutput, flowsOutput, positionsOutput, profileOutput, topOutput } from "../research/traders/contract.js";
import { short, stamp } from "./AlphaActivity.js";
import { ColumnPicker, DataTable, DataTablePanel } from "./DataTable.js";
import { RowSkeleton } from "./Skeleton.js";
import "./alpha-traders.css";

type Top = z.infer<typeof topOutput>;
type Row = Top["cohorts"][number]["rows"][number];
type Board = Top & Pick<z.infer<typeof flowsOutput>, "flows">;
type Detail = z.infer<typeof profileOutput> & Pick<z.infer<typeof positionsOutput>, "positions"> &
  Pick<z.infer<typeof activityOutput>, "activity">;
type Sort = "pnl" | "winRatePct" | "positiveSnapshots";

const basisName = { realized: "Realized PnL", account_pnl: "Account PnL", fill_closed_pnl: "Closed-fill PnL" };
const periods = { "24h": "24 hours", "7d": "7 days", "30d": "30 days", lifetime: "Lifetime" };
const statuses = { current: "Available", stale: "Last known", pending: "Awaiting first collection", disabled: "Collection disabled",
  unavailable: "Unavailable", quota_exhausted: "Quota exhausted" };
const price = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2, signDisplay: "exceptZero" });

function value(amount: number | null, unit = "", isCompact = false) {
  return amount === null ? "—" : (isCompact ? compact : price).format(amount) + (unit && unit !== "%" ? " " : "") + unit;
}

function Time({ at }: { at: number }) {
  return <time dateTime={new Date(at).toISOString()}>{stamp.format(at)}</time>;
}

function useTraders<T>(path: string, enabled: boolean, keep = false) {
  return useQuery<T>({
    queryKey: ["alpha-traders", path],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/alpha/traders/" + path, { signal });
      if (!response.ok) throw new Error("Trader data unavailable");
      return response.json();
    },
    enabled, placeholderData: keep ? keepPreviousData : undefined, staleTime: 300_000, refetchInterval: false,
  });
}

function Profile({ selected, active }: { selected: Row; active: boolean }) {
  const path = "detail?" + new URLSearchParams({ id: selected.trader.id, source: selected.trader.source });
  const { data, isError } = useTraders<Detail>(path, active);
  if (!data) return isError ? <p role="status">Trader detail unavailable.</p> : <RowSkeleton label="Loading trader detail" rows={3}/>;
  const provider = data.traders[0] ?? selected.trader;
  const coverage = data.coverage.find(item => item.source === provider.source);
  const history = data.history.filter(row => row.timeframe === selected.performance.timeframe && row.market === selected.performance.market);
  return <>
    <p className="trader-address">{provider.address}</p>
    <p className="trader-muted">{networks[provider.network]} · <a href={provider.sourceUrl}>{providers[provider.source].name} ↗</a>
      {coverage?.status && coverage.status !== "current" ? " · " + statuses[coverage.status] : ""}</p>
    <p className="trader-muted">{provider.coverage} · Retrieved <Time at={provider.retrievedAt}/></p>
    {provider.labels.length > 0 && <p>{provider.labels.join(" · ")}</p>}
    {provider.typicalHoldMinutes !== null && <p>Typical hold {value(provider.typicalHoldMinutes, "min")}</p>}
    <h4>Performance history</h4>
    {history.length ? <ul className="trader-lines">{history.slice(0, 12).map(row => <li key={[row.source, row.retrievedAt, row.observedAt].join(":")}>
      <span><Time at={row.observedAt ?? row.retrievedAt}/> · {basisName[row.basis]}</span>
      <strong>{value(row.pnl, row.unit, true)}</strong>
      {row.roiPct !== null && <span>{value(row.roiPct, "%")} ROI</span>}
      {row.tradeCount !== null && <span>{price.format(row.tradeCount)} trades</span>}
    </li>)}</ul> : <p className="trader-muted">No retained performance for this window.</p>}
    {data.history.some(row => row.market !== null) && <>
      <h4>Market performance</h4>
      <ul className="trader-lines">{data.history.filter(row => row.market !== null).slice(0, 8).map(row =>
        <li key={[row.market, row.retrievedAt].join(":")}>
          <strong title={row.market ?? undefined}>{row.market?.split(":").at(-1)}</strong>
          <span>{value(row.pnl, row.unit, true)} · {basisName[row.basis]} · {periods[row.timeframe]}</span>
          <span>{row.tradeCount !== null && price.format(row.tradeCount) + " covered closing fills"}</span>
        </li>)}</ul>
    </>}
    <h4>Holdings and positions</h4>
    {data.positions.length ? <ul className="trader-lines">{data.positions.map(row => <li key={row.assetId}>
      <strong title={row.assetId}>{row.symbol}</strong><span>{row.status === "closed" ? "Closed" : row.side}</span>
      <span>{row.exposure === null ? value(row.quantity) : value(row.exposure, row.unit ?? "")}</span>
      {row.entryPrice !== null && <span>Entry {value(row.entryPrice, row.unit ?? "")}</span>}
      {row.holdMinutes !== null && <span>{value(row.holdMinutes, "min")} held</span>}
    </li>)}</ul> : <p className="trader-muted">No positions in the retained coverage.</p>}
    <h4>Recent activity</h4>
    {data.activity.length ? <ul className="trader-lines">{data.activity.map(row => <li key={row.id}>
      <span>{row.observedAt !== null && <Time at={row.observedAt}/>}</span>
      <strong>{row.symbol} · {row.action}{row.action !== row.side && " · " + row.side}</strong>
      <span>{value(row.value, row.unit)}</span>
      <a href={row.sourceUrl}>{row.receipt ? "Token transfer receipt" : "Source"} ↗</a>
    </li>)}</ul> : <p className="trader-muted">No activity in the retained 24-hour sample.</p>}
  </>;
}

export function AlphaTraders({ active }: { active: boolean }) {
  const [network, setNetwork] = useState("");
  const [timeframe, setTimeframe] = useState<keyof typeof periods>("30d");
  const [sort, setSort] = useState<Sort>("pnl");
  const [ascending, setAscending] = useState(false);
  const [selected, setSelected] = useState<Row>();
  const selectedButton = useRef<HTMLButtonElement | null>(null);
  const detail = useRef<HTMLHeadingElement>(null);
  const filter = useRef<HTMLDivElement>(null);
  const detailId = useId();
  const params = new URLSearchParams({ timeframe });
  if (network) params.set("network", network);
  const { data, isError, isPlaceholderData, refetch } = useTraders<Board>("board?" + params, active, true);

  useEffect(() => {
    if (selected) detail.current?.focus();
  }, [selected]);

  function close() {
    const previous = selectedButton.current;
    setSelected(undefined);
    requestAnimationFrame(() => (previous?.isConnected ? previous : filter.current)?.focus());
  }

  function sortBy(next: Sort) {
    setSort(next);
    setAscending(next === sort && !ascending);
  }

  function sortValue(row: Row) {
    return sort === "positiveSnapshots" ? (row.sampledDays ? row.positiveSnapshots / row.sampledDays : null) : row.performance[sort];
  }

  function ordered(rows: Row[]) {
    return [...rows].sort((a, b) => {
      const x = sortValue(a), y = sortValue(b);
      if (x === null) return y === null ? 0 : 1;
      if (y === null) return -1;
      return ascending ? x - y : y - x;
    });
  }

  const sortHead = (key: Sort, label: string, className?: string) => <th scope="col" className={className}
    aria-sort={sort === key ? ascending ? "ascending" : "descending" : undefined}>
    <button type="button" onClick={() => sortBy(key)}>{label}{sort === key && <span aria-hidden="true">{ascending ? " ↑" : " ↓"}</span>}</button>
  </th>;

  return <div className="alpha-traders" data-selected={selected ? "" : undefined}>
    <DataTablePanel className="alpha-wallets trader-board" aria-label="Trader rankings">
      <div className="trader-controls" ref={filter} tabIndex={-1}>
        <ColumnPicker aria-label="Trader network" trigger={network ? networks[network as keyof typeof networks] : "All networks"}
          value={network} onChange={event => { setSelected(undefined); setNetwork(event.currentTarget.value); }}>
          <option value="">All networks</option>
          {Object.entries(networks).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </ColumnPicker>
        <ColumnPicker aria-label="Performance period" trigger={periods[timeframe]} value={timeframe}
          onChange={event => { setSelected(undefined); setTimeframe(event.currentTarget.value as typeof timeframe); }}>
          {Object.entries(periods).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </ColumnPicker>
      </div>
      {isError && <p className="alpha-wallets-empty" role="status">Trader readings unavailable. <button type="button" onClick={() => void refetch()}>Retry</button></p>}
      {!data && !isError && <RowSkeleton label="Loading trader rankings"/>}
      {isPlaceholderData && <p className="trader-muted trader-inset" role="status">Updating coverage…</p>}
      {data && !data.cohorts.length && <p className="alpha-wallets-empty" role="status">No trader rankings for this period and network.</p>}
      {data && data.cohorts.length > 0 && <DataTable className="alpha-wallet-table trader-table">
        <caption className="visually-hidden">Trader rankings by comparable source and network</caption>
        <thead><tr><th scope="col">Trader</th>{sortHead("pnl", "PnL")}{sortHead("winRatePct", "Win rate", "trader-secondary")}
          {sortHead("positiveSnapshots", "Positive snapshots")}</tr></thead>
        {data.cohorts.map(group => {
        const first = group.rows[0];
        if (!first) return null;
        const key = [group.lane, group.basis, group.timeframe, group.market].join(":");
        const title = networks[first.trader.network] + " · " + providers[first.trader.source].name;
        return <tbody key={key} className="trader-cohort">
          <tr><th scope="rowgroup" colSpan={4} title={first.performance.coverage}>
            <strong>{title}</strong>
            <small>{basisName[group.basis]} · {periods[group.timeframe]} · Retrieved <Time at={first.performance.retrievedAt}/>
              {first.performance.freshness === "stale" && " · Last known"}</small>
          </th></tr>
          {ordered(group.rows).map(row => {
              const open = selected?.trader.id === row.trader.id && selected?.trader.source === row.trader.source;
              return <tr className="alpha-wallet-row" key={row.trader.id} data-expanded={open ? "" : undefined}>
                <th scope="row">
                  <button type="button" className="alpha-wallet-address" title={row.trader.address} aria-label={"View trader " + row.trader.address}
                    aria-expanded={open} aria-controls={open ? detailId : undefined}
                    onClick={event => { selectedButton.current = event.currentTarget; setSelected(row); }}>
                    {short(row.trader.address)}
                  </button>
                  {row.trader.labels[0] && <small>{row.trader.labels[0]}</small>}
                  {row.performance.winRatePct !== null && <small className="trader-mobile-win">{value(row.performance.winRatePct, "%")} win rate</small>}
                </th>
                <td className={row.performance.pnl > 0 ? "up" : row.performance.pnl < 0 ? "down" : undefined}>
                  {value(row.performance.pnl, group.unit, true)}</td>
                <td className="trader-secondary">{value(row.performance.winRatePct, "%")}</td>
                <td>{row.sampledDays ? row.positiveSnapshots + "/" + row.sampledDays : "—"}</td>
              </tr>;
          })}
        </tbody>;
      })}
      </DataTable>}
      {data && <section className="trader-inset trader-flows">
        <h3>Buying and selling</h3>
        {data.flows.length > 0 ? <ul className="trader-lines">{data.flows.map(row => <li key={[row.source, row.assetId, row.basis].join(":")}>
          <strong><a href={row.sourceUrl}>{row.symbol} ↗</a></strong>
          <span>{providers[row.source].name}{row.timeframe ? " · " + periods[row.timeframe] : ""}</span>
          {row.walletCount !== null && <span>{row.walletCount} covered wallets</span>}
          {row.buyWalletCount !== null && <span>{row.buyWalletCount} buy · {row.sellWalletCount ?? 0} sell</span>}
          {(row.bought !== null || row.sold !== null) && <span>Buy {value(row.bought, row.unit ?? "")} · Sell {value(row.sold, row.unit ?? "")}</span>}
          {row.freshness === "stale" && <span>Last known</span>}
        </li>)}</ul> : <p className="trader-muted">No covered flow or same-side overlap in the retained window.</p>}
        <details><summary>Provider coverage</summary>
          <ul className="trader-lines">{data.coverage.map(row => <li key={row.lane}>
            <a href={providers[row.source].url}>{providers[row.source].name} ↗</a>
            <span>{networks[row.network]} · {statuses[row.status]}</span>
            {row.retrievedAt !== null && <Time at={row.retrievedAt}/>}
          </li>)}</ul>
          <p className="trader-muted">Positive snapshots count observed days with positive rolling 30-day PnL. Wallet counts refer to distinct addresses.</p>
        </details>
      </section>}
    </DataTablePanel>
    {selected && <aside className="trader-detail" id={detailId} aria-labelledby={detailId + "-title"}
      onKeyDown={event => { if (event.key === "Escape") close(); }}>
      <button type="button" className="alpha-wallet-toggle" onClick={close}>← Back to traders</button>
      <h3 id={detailId + "-title"} ref={detail} tabIndex={-1}>{short(selected.trader.address)}</h3>
      <Profile selected={selected} active={active}/>
    </aside>}
  </div>;
}
