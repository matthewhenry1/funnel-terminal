import { useId, useState } from "react";
import { wireChannel } from "../market/wire-channels.js";

type NewsItem = {
  id: string;
  publishedAt: number;
  source: string;
  title: string;
  summary?: string | null;
  sourceUrl?: string;
  author?: string;
  license?: { name: string; url: string };
  attributionNote?: string;
};

export type OfficialWire = {
  source: string;
  state: "available" | "unavailable";
  items: NewsItem[];
  sources?: { id: string; name: string; state: "available" | "unavailable" }[];
};

const postedAt = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short",
  hour: "2-digit", minute: "2-digit" });

export function Wire({ official }: { official: OfficialWire | null }) {
  const filterId = useId();
  const [publisher, setPublisher] = useState("");
  const [channel, setChannel] = useState("markets");
  const posts = (official?.items ?? []).filter(item => wireChannel(item.id.split(":")[0]) === channel);
  const sources = official?.sources?.filter(source => wireChannel(source.id) === channel);
  const unavailable = sources?.length ? sources.every(source => source.state === "unavailable") : official?.state === "unavailable";
  const publishers = [...new Set(posts.map(item => item.source))].sort();
  const activePublisher = publishers.includes(publisher) ? publisher : "";
  const visiblePosts = activePublisher ? posts.filter(item => item.source === activePublisher) : posts;

  return <section className="panel wire" aria-labelledby="wire-title">
    <div className="section-head">
      <h2 id="wire-title">Wire</h2>
      {publishers.length > 1 && <>
        <label className="visually-hidden" htmlFor={filterId}>Filter by publisher</label>
        <select id={filterId} value={activePublisher} onChange={event => setPublisher(event.target.value)}>
          <option value="">All publishers</option>
          {publishers.map(name => <option key={name}>{name}</option>)}
        </select>
      </>}
    </div>
    <div className="wire-channels" role="group" aria-label="Wire channel">
      {[["markets", "Markets"], ["tech", "Tech"], ["world", "World"]].map(([id, label]) =>
        <button key={id} type="button" aria-pressed={channel === id} onClick={() => {
          setPublisher("");
          setChannel(id);
        }}>{label}</button>)}
    </div>
    <div key={channel} className="official-posts" tabIndex={0} role="region" aria-label="Wire headlines">
      {visiblePosts.length === 0 && <p className="empty" role="status">{!official ? "Loading headlines…" :
        unavailable ? "Headlines are temporarily unavailable." :
          "No recent headlines."}</p>}
      {visiblePosts.map(item => <article key={item.id}>
        <div className="article-meta">{item.source} · <time dateTime={new Date(item.publishedAt).toISOString()}>
          {postedAt.format(item.publishedAt)} UTC</time></div>
        {item.summary || item.license ? <details>
          <summary>{item.title}</summary>
          {item.license && <p className="wire-credit">
            {item.author ? item.author + " · " : ""}{item.source}{" · "}
            {item.sourceUrl && <><a href={item.sourceUrl}>Original article</a>{" · "}</>}
            <a href={item.license.url}>{item.license.name}</a>
            {item.attributionNote && <>{" · "}{item.attributionNote}</>}
          </p>}
          {item.summary && <p>{item.summary}</p>}
        </details> : <h3>{item.title}</h3>}
      </article>)}
    </div>
  </section>;
}
