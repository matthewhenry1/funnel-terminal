import { useState } from "react";

export type NewsItem = {
  id: string;
  publishedAt: number;
  source: string;
  category: string;
  title: string;
  summary?: string;
  instruments: string[];
};

export type OfficialWire = {
  source: string;
  state: "available" | "unavailable";
  items: NewsItem[];
};

const categories = ["Global", "Markets", "Geopolitics", "Crypto"];
const postedAt = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short",
  hour: "2-digit", minute: "2-digit" });
const sampleTime = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });

export function Wire({ official, sample, mode, onMode, instrument, onSelect }: {
  official: OfficialWire | null;
  sample: NewsItem[];
  mode: "official" | "sample";
  onMode: (mode: "official" | "sample") => void;
  instrument: string;
  onSelect: (id: string) => void;
}) {
  const [category, setCategory] = useState("Global");
  const [relatedOnly, setRelatedOnly] = useState(false);
  const demo = mode === "sample";
  const posts = demo ? sample.filter(item =>
    (category === "Global" || item.category === category) && (!relatedOnly || item.instruments.includes(instrument))) :
    official?.items ?? [];
  const unavailable = !demo && official?.state === "unavailable";
  const loading = !demo && !official;

  return <section className="panel wire" aria-labelledby="wire-title">
    <div className="section-head">
      <h2 id="wire-title">Wire</h2>
      <div className="view-switch" aria-label="Wire view">
        <button aria-pressed={!demo} onClick={() => onMode("official")}>Official</button>
        <button aria-pressed={demo} onClick={() => onMode("sample")}>Sample</button>
      </div>
    </div>
    {demo && <>
      <div className="filters" aria-label="Wire category">
        {categories.map(item => <button key={item} aria-pressed={category === item}
          onClick={() => setCategory(item)}>{item}</button>)}
      </div>
      <label className="related-filter"><input type="checkbox" checked={relatedOnly}
        onChange={event => setRelatedOnly(event.target.checked)}/> Related to {instrument}</label>
    </>}
    <div aria-live={demo ? "polite" : "off"} className={!demo ? "official-posts" : undefined}>
      {posts.length === 0 && <p className="empty" role="status">{loading ? "Loading official releases…" :
        unavailable ? "Official releases are temporarily unavailable." :
          demo ? "No headlines match these filters." : "No recent official releases."}</p>}
      {posts.map(item => <article key={item.id}>
        <div className="article-meta">{(demo ? sampleTime : postedAt).format(item.publishedAt)} UTC
          <span>·</span>{demo ? item.category : item.source}</div>
        <details>
          <summary>{item.title}</summary>
          {demo ? <p>{item.source} · Fictional reporting. Related instruments</p> :
            <p>{item.summary || "This release has no supplied description."}</p>}
          {item.instruments.length > 0 && <div className="controls">
            {item.instruments.map(id => <button key={id} onClick={() => onSelect(id)}>{id}</button>)}
          </div>}
        </details>
      </article>)}
    </div>
  </section>;
}
