import { useEffect, useId, useState } from "react";
import { wireChannel } from "../market/wire-channels.js";

type NewsItem = {
  id: string;
  publishedAt: number | null;
  observedAt?: number | null;
  discoverySourceUrl?: string;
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
  const [discovery, setDiscovery] = useState<OfficialWire | "unavailable" | null>(null);
  useEffect(() => {
    if (channel !== "world") return;
    const controller = new AbortController();
    let timer: number;
    async function load() {
      try {
        const response = await fetch("/api/news-discovery", { signal: controller.signal });
        if (!response.ok) throw new Error("Headlines unavailable");
        const result: OfficialWire = await response.json();
        if (!controller.signal.aborted) setDiscovery(result.state === "unavailable" ? "unavailable" : result);
      } catch {
        if (!controller.signal.aborted) setDiscovery("unavailable");
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(load, 300_000);
      }
    }
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [channel]);
  const posts = (official?.items ?? []).filter(item => wireChannel(item.id.split(":")[0]) === channel);
  if (channel === "world" && discovery && discovery !== "unavailable") posts.push(...discovery.items);
  posts.sort((a, b) => (b.publishedAt ?? b.observedAt ?? 0) - (a.publishedAt ?? a.observedAt ?? 0) ||
    a.id.localeCompare(b.id));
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
    {channel === "world" && (!discovery || discovery === "unavailable") && <p className="wire-discovery-status" role="status">
      {discovery === "unavailable" ? "AP and Reuters discovery is temporarily unavailable." : "Checking AP and Reuters headlines…"}
    </p>}
    <div key={channel} className="official-posts" tabIndex={0} role="region" aria-label="Wire headlines">
      {visiblePosts.length === 0 && <p className="empty" role="status">{!official ? "Loading headlines…" :
        unavailable ? "Headlines are temporarily unavailable." :
          "No recent headlines."}</p>}
      {visiblePosts.map(item => {
        const stamp = item.publishedAt ?? item.observedAt;
        return <article key={item.id}>
        <div className="article-meta">{item.source}
          {stamp != null && <> · {item.publishedAt === null && "Seen "}<time dateTime={new Date(stamp).toISOString()}>
            {postedAt.format(stamp)} UTC</time></>}
          {item.discoverySourceUrl && <> · via <a href={item.discoverySourceUrl}>GDELT</a></>}
        </div>
        {item.summary || item.license ? <details>
          <summary>{item.title}</summary>
          {item.license && <p className="wire-credit">
            {item.author ? item.author + " · " : ""}{item.source}{" · "}
            {item.sourceUrl && <><a href={item.sourceUrl}>Original article</a>{" · "}</>}
            <a href={item.license.url}>{item.license.name}</a>
            {item.attributionNote && <>{" · "}{item.attributionNote}</>}
          </p>}
          {item.summary && <p>{item.summary}</p>}
        </details> : <h3>{item.discoverySourceUrl && item.sourceUrl ? <a href={item.sourceUrl}>{item.title}</a> : item.title}</h3>}
      </article>;
      })}
    </div>
  </section>;
}
