import type { z } from "zod";
import type { marketSentimentSchema } from "../market/sentiment-schema.js";
import { stamp } from "./AlphaActivity.js";
import "./alpha-sentiment.css";

type Sentiment = z.infer<typeof marketSentimentSchema>;
type Reading = Pick<Sentiment["crypto"], "state" | "value" | "observedAt">;
const percentages = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero", maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

function SentimentScore({ label, score, pending }: { label: string; score?: Reading; pending: boolean }) {
  const value = score?.value ?? null;
  const status = pending ? "Checking" : score?.state === "stale" ? "Delayed" :
    value === null ? "Unavailable" : score?.observedAt != null ? date.format(score.observedAt) : "";
  return <div className="alpha-sentiment-score">
    <div><span>{label}</span><strong title={score?.observedAt == null ? undefined : stamp.format(score.observedAt)}>{value ?? "—"}</strong></div>
    <div className="alpha-sentiment-measure">
      {value !== null && <meter min={0} max={100} value={value} aria-label={label + " sentiment"}/>}
      <span>{status}</span>
    </div>
  </div>;
}

function Source({ name, url }: { name: string; url: string }) {
  return <a href={url} target="_blank" rel="noreferrer">{name} ↗</a>;
}

function MomentumEvidence({ input }: { input: Sentiment["usEquities"] }) {
  return <p>
    {input.changePct === null || !input.breadth ? "Synchronized prices unavailable." :
      `${percentages.format(input.changePct)}% basket return · ${input.breadth.positive} of ${input.breadth.total} rose.`}
    {" "}{input.observedAt != null && <time dateTime={new Date(input.observedAt).toISOString()}>{stamp.format(input.observedAt)} · </time>}
    <Source {...input.source}/>
  </p>;
}

export function AlphaSentiment({ data, error }: { data: Sentiment | null; error: boolean }) {
  const pending = !data && !error;
  return <section className="alpha-sentiment" aria-labelledby="alpha-sentiment-heading">
    <h2 id="alpha-sentiment-heading">Sentiment <small>0–100</small></h2>
    <SentimentScore label="Crypto" score={data?.crypto} pending={pending}/>
    <SentimentScore label="U.S. equities" score={data?.usEquities} pending={pending}/>
    <details className="alpha-sentiment-details" onKeyDown={event => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <summary>How it’s scored</summary>
      {data ? <div className="alpha-sentiment-method">
        <div>
          <h3>Crypto</h3>
          <p>{data.crypto.weights.momentum * 100}% BTC, ETH and SOL seven-day momentum percentile across the prior
            {" "}{data.crypto.momentum.baseline?.samples ?? 28} windows. {data.crypto.weights.bitcoinIndex * 100}% published Bitcoin sentiment.</p>
          <MomentumEvidence input={data.crypto.momentum}/>
          <p><Source {...data.bitcoinIndex.source}/> · BTC only
            {data.bitcoinIndex.value !== null && ` · ${data.bitcoinIndex.value} · ${data.bitcoinIndex.classification}`}
            {data.bitcoinIndex.state === "stale" ? " · Delayed" : data.bitcoinIndex.value === null ? " · Unavailable" : ""}</p>
          {data.crypto.value === null && <p>Both inputs need a current observation for the same UTC day.</p>}
        </div>
        <div>
          <h3>U.S. equities</h3>
          <p>Equal-weight SPY and QQQ close-to-close return percentile across the prior {data.usEquities.baseline?.samples ?? 15} completed sessions.</p>
          <MomentumEvidence input={data.usEquities}/>
        </div>
        <p className="alpha-sentiment-references">Compare with {data.references.map(reference =>
          <Source key={reference.url} {...reference}/>)}</p>
      </div> : <p className="alpha-sentiment-method">{error ? "Sentiment sources are unavailable." : "Checking sentiment coverage…"}</p>}
    </details>
  </section>;
}
