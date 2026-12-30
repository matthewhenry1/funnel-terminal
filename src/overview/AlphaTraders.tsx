import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import type { z } from "zod";
import { networks, providers } from "../research/traders/contract.js";
import type { activityOutput, positionsOutput, profileOutput, topOutput, traderTapeOutput } from "../research/traders/contract.js";
import { short, stamp } from "./AlphaActivity.js";
import { ColumnPicker, DataTable, DataTablePanel, TableFilterIcon } from "./DataTable.js";
import { AlphaSources } from "./AlphaSources.js";
import { RowSkeleton } from "./Skeleton.js";
import "./alpha-traders.css";

type Top = z.infer<typeof topOutput>;
type Row = Top["cohorts"][number]["rows"][number];
type Detail = z.infer<typeof profileOutput> & Pick<z.infer<typeof positionsOutput>, "positions"> &
  Pick<z.infer<typeof activityOutput>, "activity">;
type Sort = "wallet" | "network" | "source" | "basis" | "pnl" | "winRatePct" | "positiveSnapshots";
type Basis = Row["performance"]["basis"];


const basisName = { realized: "Realized PnL", account_pnl: "Account PnL",
  leaderboard_pnl: "Leaderboard PnL", fill_closed_pnl: "Closed-fill PnL" };
const basisLabel: Record<Basis, string> = {
  realized: "Realized", account_pnl: "Account", leaderboard_pnl: "Leaderboard", fill_closed_pnl: "Closed fills",
};

function comparisonScope(row: Row) {
  const { source, unit, basis, timeframe, market, sourceUrl } = row.performance;
  const publicRanking = source === "dextrading" && sourceUrl.startsWith("https://dextrading.com/top-traders?");
  return [source, unit, basis, timeframe, market, publicRanking].join("|");
}

function rankingKey(row: Row) {
  return row.trader.id + "|" + comparisonScope(row);
}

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
    {history.length ? <ul className="trader-lines">{history.slice(0, 12).map(row => <li key={[row.source, row.basis, row.unit, row.retrievedAt, row.observedAt].join(":")}>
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
  const [network, setNetwork] = useState<keyof typeof networks | "">("");
  const [source, setSource] = useState<keyof typeof providers | "">("");
  const [basis, setBasis] = useState<Basis | "">("");
  const [timeframe, setTimeframe] = useState<keyof typeof periods>("30d");
  const [sort, setSort] = useState<Sort>("winRatePct");
  const [ascending, setAscending] = useState(false);
  const [selected, setSelected] = useState<Row>();
  const selectedButton = useRef<HTMLButtonElement | null>(null);
  const detail = useRef<HTMLHeadingElement>(null);
  const filter = useRef<HTMLButtonElement>(null);
  const detailId = useId();
  const filterId = useId();
  const sourcesId = useId();
  const params = new URLSearchParams({ timeframe, limit: "20" });
  if (network) params.set("network", network);
  if (source) params.set("source", source);
  const { data, isError, isPlaceholderData, refetch } = useTraders<Top>("top?" + params, active, true);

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
    setAscending(next === effectiveSort ? !sortAscending : next === "wallet" || next === "network" || next === "source" || next === "basis");
  }

  const rows = (data?.cohorts ?? []).flatMap(group => group.rows).filter(row =>
    (!network || row.trader.network === network) && (!source || row.trader.source === source) &&
    (!basis || row.performance.basis === basis));
  const showWinRate = rows.some(row => row.performance.winRatePct !== null);
  const showSnapshots = rows.some(row => row.sampledDays > 1);
  const effectiveSort = (sort === "winRatePct" && !showWinRate) || (sort === "positiveSnapshots" && !showSnapshots) ? "pnl" : sort;
  const sortScope = (row: Row) => effectiveSort === "pnl" ? row.performance.unit : comparisonScope(row);
  const scopeOrder = new Map([...new Set(rows.map(sortScope))].map((scope, index) => [scope, index]));

  function sortValue(row: Row) {
    switch (effectiveSort) {
      case "wallet": return row.trader.address;
      case "network": return networks[row.trader.network];
      case "source": return providers[row.trader.source].name;
      case "basis": return basisLabel[row.performance.basis];
      case "positiveSnapshots": return row.sampledDays > 1 ? row.positiveSnapshots / row.sampledDays : null;
      default: return row.performance[effectiveSort];
    }
  }

  const sortAscending = effectiveSort === sort ? ascending : false;
  const orderedRows = rows.toSorted((a, b) => {
    const x = sortValue(a), y = sortValue(b);
    const direction = sortAscending ? 1 : -1;
    if (typeof x === "string" && typeof y === "string") return direction * x.localeCompare(y);
    if (effectiveSort !== "winRatePct") {
      const scope = (scopeOrder.get(sortScope(a)) ?? 0) - (scopeOrder.get(sortScope(b)) ?? 0);
      if (scope) return scope;
    }
    if (typeof x !== "number") return typeof y === "number" ? 1 : 0;
    if (typeof y !== "number") return -1;
    return direction * (x - y);
  });

  const filters = {
    network: { label: "Network", ariaLabel: "Trader network", value: network, selection: network ? networks[network] : "All networks",
      options: [["", "All networks"], ...Object.entries(networks)],
      onChange: (event: ChangeEvent<HTMLSelectElement>) => { setSelected(undefined); setNetwork(event.currentTarget.value as typeof network); } },
    source: { label: "Source", ariaLabel: "Trader source", value: source, selection: source ? providers[source].name : "All sources",
      options: [["", "All sources"], ...Object.entries(providers).map(([id, provider]) => [id, provider.name])],
      onChange: (event: ChangeEvent<HTMLSelectElement>) => { setSelected(undefined); setSource(event.currentTarget.value as typeof source); } },
    pnl: { label: "Period", ariaLabel: "Performance period", value: timeframe, selection: periods[timeframe], options: Object.entries(periods),
      onChange: (event: ChangeEvent<HTMLSelectElement>) => {
        setSelected(undefined); setTimeframe(event.currentTarget.value as typeof timeframe);
      } },
    basis: { label: "PnL basis", ariaLabel: "PnL basis", value: basis, selection: basis ? basisLabel[basis] : "All PnL bases",
      options: [["", "All PnL bases"], ...Object.entries(basisLabel)],
      onChange: (event: ChangeEvent<HTMLSelectElement>) => { setSelected(undefined); setBasis(event.currentTarget.value as typeof basis); } },
  };
  const options = (choices: string[][]) => choices.map(([id, caption]) => <option key={id} value={id}>{caption}</option>);
  const coverageControl = data && <button type="button" className="trader-coverage-toggle" popoverTarget={sourcesId}
    aria-label="Provider coverage" title="Provider coverage"><span aria-hidden="true">ⓘ</span></button>;
  const sortHead = (key: Sort, label: string, className?: string, title?: string) => {
    const config = key === "network" || key === "source" || key === "pnl" || key === "basis" ? filters[key] : null;
    return <th scope="col" className={className} aria-sort={effectiveSort === key ? sortAscending ? "ascending" : "descending" : undefined}>
      <div className="alpha-discovery-column-heading">
        <button type="button" className="watch-sort" ref={key === "wallet" ? filter : undefined}
          title={title} onClick={() => sortBy(key)}>{label}
          {effectiveSort === key && <span aria-hidden="true">{sortAscending ? " ↑" : " ↓"}</span>}
        </button>
        {key === "wallet" && <button type="button" className="alpha-filter-toggle" popoverTarget={filterId}
          title="Filter rankings" aria-label="Filter rankings" data-active={!!(network || source || basis || timeframe !== "30d") || undefined}>
          <TableFilterIcon/>
        </button>}
        {config && <ColumnPicker aria-label={config.ariaLabel} title={config.selection}
          className={"trader-inline-filter" + (key === "pnl" ? "" : " is-icon")}
          trigger={key === "pnl" ? config.selection : <TableFilterIcon/>} value={config.value} onChange={config.onChange}
          data-active={(key === "pnl" ? timeframe !== "30d" : !!config.value) || undefined}>
          {options(config.options)}
        </ColumnPicker>}
        {key === "source" && coverageControl}
      </div>
    </th>;
  };

  return <div className="alpha-traders" data-selected={selected ? "" : undefined}>
    <DataTablePanel className="trader-board" aria-label="Trader rankings">
      {isError && <p className="alpha-wallets-empty" role="status">Trader readings unavailable. <button type="button" onClick={() => void refetch()}>Retry</button></p>}
      {!data && !isError && <RowSkeleton label="Loading trader rankings"/>}
      {isPlaceholderData && <p className="trader-muted trader-inset" role="status">Updating coverage…</p>}
      {data && !isPlaceholderData && !rows.length && <p className="alpha-wallets-empty" role="status">No rankings match these filters.</p>}
      <DataTable className="trader-table">
        <caption className="visually-hidden">Wallet rankings. {rows.length} results. PnL sorts reported amounts within each currency. The basis column identifies the source methodology.</caption>
        <thead><tr>
          {sortHead("wallet", "Wallet", "trader-wallet-column")}
          {sortHead("network", "Network", "trader-network-column")}
          {sortHead("source", "Source", "trader-wide-column")}
          {sortHead("pnl", "PnL", "trader-numeric", "Sort reported PnL within each currency")}
          {sortHead("basis", "PnL basis", "trader-wide-column")}
          {showWinRate && sortHead("winRatePct", "Win rate", "trader-numeric trader-wide-column")}
          {showSnapshots && sortHead("positiveSnapshots", "Positive snapshots", "trader-numeric trader-wide-column")}
        </tr></thead>
        <tbody>{orderedRows.map(row => {
          const key = rankingKey(row);
          const open = selected && rankingKey(selected) === key;
          const { pnl, unit, sourceUrl, observedAt, retrievedAt, freshness, basis, winRatePct } = row.performance;
          const sourceName = providers[row.trader.source].name;
          const sourceTime = observedAt === null ? "Retrieved " + stamp.format(retrievedAt) : "Source updated " + stamp.format(observedAt);
          return <tr key={key} data-selected={open ? "" : undefined}>
            <th scope="row">
              <button type="button" className="trader-wallet-link alpha-wallet-address" title={row.trader.address}
                aria-label={"View trader " + row.trader.address} aria-expanded={Boolean(open)} aria-controls={open ? detailId : undefined}
                onClick={event => { selectedButton.current = event.currentTarget; setSelected(row); }}>
                {short(row.trader.address)}
              </button>
            </th>
            <td className="trader-network-column">
              {networks[row.trader.network]}
              <small className="trader-compact-context" title={sourceTime}>{sourceName}</small>
            </td>
            <td className="trader-wide-column">
              <a href={sourceUrl} title={sourceTime}>{sourceName}</a>
            </td>
            <td className="trader-numeric">
              <span className={pnl > 0 ? "up" : pnl < 0 ? "down" : undefined} title={value(pnl, unit)}>
                {value(pnl, unit, true)}
              </span>
              <small className="trader-compact-context">{basisLabel[basis]}{winRatePct !== null && " · " + value(winRatePct, "%") + " win"}</small>
              {freshness === "stale" && <small className="trader-stale">Last known</small>}
            </td>
            <td className="trader-wide-column">{basisLabel[basis]}</td>
            {showWinRate && <td className="trader-numeric trader-wide-column">{value(winRatePct, "%")}</td>}
            {showSnapshots && <td className="trader-numeric trader-wide-column">
              {row.sampledDays > 1 ? row.positiveSnapshots + "/" + row.sampledDays : "—"}
            </td>}
          </tr>;
        })}</tbody>
      </DataTable>
      <div className="alpha-filter-panel" popover="auto" id={filterId} role="dialog" aria-label="Ranking filters"
        onToggle={event => {
          if (event.currentTarget.matches(":popover-open")) event.currentTarget.querySelector("select")?.focus();
        }}>
        <div className="alpha-filter-panel-head">
          <strong>Filters</strong>
          <button type="button" className="surface-picker" popoverTarget={filterId} popoverTargetAction="hide">Done</button>
        </div>
        <div className="alpha-discovery-controls">{Object.values(filters).map(config => <label key={config.ariaLabel}>
          {config.label}<select className="surface-picker" aria-label={config.ariaLabel}
            value={config.value} onChange={config.onChange}>{options(config.options)}</select>
        </label>)}</div>
        {data && <button type="button" className="surface-picker" popoverTarget={sourcesId}>Provider coverage</button>}
      </div>
      {data && <AlphaSources id={sourcesId} title="Provider coverage">
        {data.coverage.map(row => <li key={row.lane}>
          <a href={row.source === "dextrading" ? "https://dextrading.com/top-traders?network=" + row.network : providers[row.source].url}>
            {providers[row.source].name} ↗
          </a>
          {" · "}{networks[row.network]}{" · "}{statuses[row.status]}
          {row.retrievedAt !== null && <> · <Time at={row.retrievedAt}/></>}
        </li>)}
        {showSnapshots && <li>Positive snapshots count observed days with positive rolling 30-day PnL.</li>}
      </AlphaSources>}
    </DataTablePanel>
    {selected && <aside className="trader-detail" id={detailId} aria-labelledby={detailId + "-title"}
      onKeyDown={event => { if (event.key === "Escape") close(); }}>
      <button type="button" className="alpha-wallet-toggle" onClick={close}>← Back to traders</button>
      <h3 id={detailId + "-title"} ref={detail} tabIndex={-1}>{short(selected.trader.address)}</h3>
      <Profile selected={selected} active={active}/>
    </aside>}
  </div>;
}


const tapeClock = new Intl.DateTimeFormat(undefined, {
  timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function AlphaTraderTape({ active }: { active: boolean }) {
  const [network, setNetwork] = useState<keyof typeof networks | "">("");
  const [side, setSide] = useState<"buy" | "sell" | "">("");
  const params = new URLSearchParams({ limit: "30" });
  if (network) params.set("network", network);
  if (side) params.set("side", side);
  const { data, isFetching, isError, refetch } = useTraders<z.infer<typeof traderTapeOutput>>("tape?" + params, active);
  const rows = data?.activity ?? [];
  return <DataTablePanel className="trader-activity" aria-label="Tracked wallet fills">
    <DataTable className="trader-table trader-tape">
      <caption className="visually-hidden">Observed fills from tracked wallets in the past 24 hours, newest first</caption>
      <thead><tr>
        <th scope="col">Time UTC</th><th scope="col">Asset</th>
        <th scope="col" className="trader-tape-side">
          <div className="alpha-discovery-column-heading">
            Side
            <ColumnPicker className="is-icon" aria-label="Fill side" title={side || "All sides"} trigger={<TableFilterIcon/>}
              value={side} data-active={!!side || undefined} onChange={event => setSide(event.currentTarget.value as typeof side)}>
              <option value="">All sides</option><option value="buy">Buy</option><option value="sell">Sell</option>
            </ColumnPicker>
          </div>
        </th>
        <th scope="col" className="trader-wide-column">Action</th>
        <th scope="col" className="trader-numeric">Notional</th>
        <th scope="col" className="trader-wide-column">Wallet</th>
        <th scope="col">
          <div className="alpha-discovery-column-heading">
            Network
            <ColumnPicker className="is-icon" aria-label="Fill network" title={network ? networks[network] : "All networks"}
              trigger={<TableFilterIcon/>} value={network} data-active={!!network || undefined}
              onChange={event => setNetwork(event.currentTarget.value as typeof network)}>
              <option value="">All networks</option>
              {Object.entries(networks).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </ColumnPicker>
          </div>
        </th>
      </tr></thead>
      <tbody>{rows.map(row => {
        const separator = row.traderId.indexOf(":");
        const chain = row.traderId.slice(0, separator) as keyof typeof networks;
        const wallet = row.traderId.slice(separator + 1);
        return <tr key={row.id}>
          <td>{row.observedAt === null ? "—" : <time dateTime={new Date(row.observedAt).toISOString()}
            title={stamp.format(row.observedAt)}>{tapeClock.format(row.observedAt)}</time>}</td>
          <th scope="row">
            <a href={row.sourceUrl} title={providers[row.source].name + (row.receipt ? " · Transfer verified" : "")}>{row.symbol}</a>
            <small className="trader-compact-context" title={wallet}>{short(wallet)}</small>
          </th>
          <td className={row.side === "buy" ? "up" : "down"}>
            {row.side === "buy" ? "Buy" : "Sell"}
            {row.action !== row.side && <small className="trader-compact-context trader-tape-action">{row.action}</small>}
          </td>
          <td className="trader-wide-column trader-tape-action">{row.action === row.side ? "—" : row.action}</td>
          <td className="trader-numeric" title={value(row.value, row.unit)}>{value(row.value, row.unit, true)}</td>
          <td className="trader-wide-column"><span className="alpha-wallet-address" title={wallet}>{short(wallet)}</span></td>
          <td>{networks[chain]}</td>
        </tr>;
      })}</tbody>
    </DataTable>
    {isError && <p className="alpha-wallets-empty" role="status">Wallet fills unavailable. <button type="button" onClick={() => void refetch()}>Retry</button></p>}
    {!data && isFetching && <RowSkeleton label="Loading tracked wallet fills" rows={4}/>}
    {data && !rows.length && <p className="alpha-wallets-empty" role="status">No retained fills match these filters in the past 24 hours.</p>}
  </DataTablePanel>;
}
