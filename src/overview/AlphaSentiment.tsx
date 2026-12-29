import type { z } from "zod";
import type { marketSentimentSchema } from "../market/sentiment-schema.js";
import { stamp } from "./AlphaActivity.js";
import "./alpha-sentiment.css";

type Sentiment = z.infer<typeof marketSentimentSchema>;
type Reading = Sentiment["bitcoin"] | Sentiment["coinMarketCap"] | Sentiment["usFinancialStress"];
const points = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

function Source({ name, url }: { name: string; url: string }) {
  return <a href={url} title={name} target="_blank" rel="noreferrer">{name === "Office of Financial Research" ? "Treasury OFR" : name} ↗</a>;
}

function Indicator({ label, reading, pending, error }: { label: string; reading?: Reading; pending: boolean; error: boolean }) {
  const value = reading?.value ?? null;
  const stress = reading && "unit" in reading;
  const classification = reading && "classification" in reading ? reading.classification : null;
  const time = reading?.observedAt ?? null;
  const publishedAt = reading && "publishedAt" in reading ? reading.publishedAt : null;
  const tooltip = time === null ? undefined : stamp.format(time) + (publishedAt === null ? "" : " · Published " + stamp.format(publishedAt));
  const delayed = reading?.state === "stale" || (error && value !== null);
  const status = pending ? "Checking" : reading?.reason === "credential_unconfigured" ? "API key needed"
    : value === null ? "Unavailable" : delayed ? "Delayed" : classification;
  return <div className="alpha-sentiment-reading">
    <div className="alpha-sentiment-mark">
      <span>{label}</span>
      <strong title={tooltip}>{value === null ? "—" : points.format(value)}
        {value !== null && !stress && <small>/100</small>}
      </strong>
    </div>
    <div className="alpha-sentiment-attribution">
      {status && <span>{status}</span>}
      {time !== null && <time dateTime={new Date(time).toISOString()}>{date.format(time)}</time>}
      {reading && <Source {...reading.source}/>}
    </div>
  </div>;
}

export function AlphaSentiment({ data, error }: { data: Sentiment | null; error: boolean }) {
  const pending = !data && !error;
  const cnn = data?.references.find(reference => reference.name === "CNN Fear & Greed");
  return <section className="alpha-sentiment" aria-labelledby="alpha-sentiment-heading">
    <h2 id="alpha-sentiment-heading">Sentiment</h2>
    <Indicator label="Bitcoin Fear & Greed" reading={data?.bitcoin} pending={pending} error={error}/>
    <Indicator label="Crypto Fear & Greed" reading={data?.coinMarketCap} pending={pending} error={error}/>
    <Indicator label="U.S. stress contribution" reading={data?.usFinancialStress} pending={pending} error={error}/>
    {cnn && <div className="alpha-sentiment-reading alpha-sentiment-attribution"><Source {...cnn}/></div>}
    <details className="alpha-sentiment-details" onKeyDown={event => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <summary>Sources</summary>
      {data ? <div className="alpha-sentiment-method">
        <p>Alternative.me covers Bitcoin. CoinMarketCap publishes a separate crypto-wide index.</p>
        <p>OFR reports the U.S. contribution to global financial stress in index points. A negative contribution lowers the global index.</p>
        <p className="alpha-sentiment-references">More indicators {data.references.filter(reference => reference !== cnn).map(reference =>
          <Source key={reference.url} {...reference}/>)}</p>
      </div> : <p className="alpha-sentiment-method">{error ? "Sentiment sources are unavailable." : "Checking sentiment coverage…"}</p>}
    </details>
  </section>;
}
