import { useState } from "react";
import type { z } from "zod";
import type { marketSentimentSchema } from "../market/sentiment-schema.js";
import { stamp } from "./AlphaActivity.js";
import "./alpha-sentiment.css";

type Sentiment = z.infer<typeof marketSentimentSchema>;
type Reading = Sentiment["bitcoin"] | Sentiment["coinMarketCap"] | Sentiment["usFinancialStress"] | Sentiment["usStockOutlook"];
const points = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const month = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
const date = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric", timeZone: "UTC" });

function Source({ name, url }: { name: string; url: string }) {
  return <a href={url} title={name} target="_blank" rel="noreferrer">{name === "Office of Financial Research" ? "Treasury OFR" : name} ↗</a>;
}

function Indicator({ label, shortLabel, name, reading, pending, error, selected, expanded, onSelect }: {
  label: string; shortLabel: string; name: string; reading?: Reading; pending: boolean; error: boolean; selected: boolean; expanded: boolean; onSelect: () => void;
}) {
  const value = reading?.value ?? null;
  const unit = reading && "unit" in reading ? reading.unit : "score";
  const survey = unit === "percent";
  const classification = reading && "classification" in reading ? reading.classification : null;
  const time = reading?.observedAt ?? null;
  const publishedAt = reading && "publishedAt" in reading ? reading.publishedAt : null;
  const tooltip = time === null ? undefined : (survey ? month.format(time) : stamp.format(time)) + (publishedAt === null ? "" : " · Published " + stamp.format(publishedAt));
  const delayed = reading?.state === "stale" || (error && value !== null);
  const status = value === null ? "Unavailable" : delayed ? "Delayed" : classification;
  return <button type="button" aria-pressed={selected} aria-expanded={expanded} aria-controls="sentiment-source"
    title={[name, tooltip, "View source"].filter(Boolean).join(" · ")} onClick={onSelect}>
    <span className="macro-label muted">
      <span className="macro-name-wide" aria-hidden="true">{label}</span>
      <span className="visually-hidden">{name}</span>
      <span className="macro-name-short" aria-hidden="true">{shortLabel}</span>
    </span>
    <strong>{pending ? <span className="sentiment-placeholder" aria-label="Loading"/> : value === null ? "—" : points.format(value)}
      {value !== null && unit === "score" && <small> /100</small>}
      {value !== null && survey && "%"}
    </strong>
    <span className="macro-meta muted">
      <span className="sentiment-status">{!pending && status}</span>
      {time !== null && <>
        <small className="macro-time-wide"><time dateTime={new Date(time).toISOString()}>{(survey ? month : date).format(time)}</time></small>
        <small className="macro-time-short"><time dateTime={new Date(time).toISOString()}>{(survey ? month : date).format(time)}</time></small>
      </>}
    </span>
  </button>;
}

const indicators = [
  ["bitcoin", "Bitcoin sentiment", "BTC sentiment", "Bitcoin Fear & Greed", "Alternative.me covers Bitcoin."],
  ["coinMarketCap", "Crypto sentiment", "Crypto sentiment", "Crypto Fear & Greed", "CoinMarketCap publishes a crypto-wide index."],
  ["usStockOutlook", "U.S. stock outlook", "Stock outlook", "U.S. stock outlook", "The New York Fed’s monthly survey reports the average probability households assign to U.S. stocks rising over the next year."],
  ["usFinancialStress", "U.S. financial stress", "U.S. stress", "U.S. stress contribution", "OFR reports the U.S. contribution to global financial stress in index points. A negative contribution lowers the global index."],
] as const;

export function AlphaSentiment({ data, error }: { data: Sentiment | null; error: boolean }) {
  const [selected, setSelected] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const active = expanded ? indicators[selected] : null;
  const reading = active && data?.[active[0]];
  return <section className="alpha-sentiment" aria-label="Market Sentiment" onKeyDown={event => {
    if (event.key === "Escape" && active) {
      event.currentTarget.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
      setExpanded(false);
    }
  }}>
    <div className="macro">
      {indicators.map(([key, label, shortLabel, name], index) => <Indicator key={key} label={label} shortLabel={shortLabel} name={name} reading={data?.[key]}
        pending={!data && !error} error={error} selected={selected === index} expanded={expanded && selected === index}
        onSelect={() => {
          setExpanded(selected !== index || !expanded);
          setSelected(index);
        }}/>)}
    </div>
    <div id="sentiment-source" hidden={!active} className="alpha-sentiment-method">
      {active && <p><strong>{active[3]}</strong>
        {reading && "classification" in reading && reading.classification && " · " + reading.classification}
        {" — "}{active[4]} {reading?.reason === "credential_unconfigured" && "API key needed. "} {reading ? <Source {...reading.source}/> :
        error ? "Source unavailable." : "Checking coverage…"}</p>}
      {active?.[0] === "usStockOutlook" && data?.usStockOutlook.attribution && <p>{data.usStockOutlook.attribution}</p>}
      {active && data && data.references.length > 0 && <p className="alpha-sentiment-references">More indicators {data.references.map(reference =>
        <Source key={reference.url} {...reference}/>)}</p>}
    </div>
  </section>;
}
