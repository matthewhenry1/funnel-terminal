import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { siYcombinator } from "simple-icons";
import { ReleaseCalendar, type MacroReleases } from "./ReleaseCalendar.js";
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
  originalUrl?: string;
  author?: string;
  license?: { name: string; url: string };
  attributionNote?: string;
};

export type OfficialWire = {
  source: string;
  state: "available" | "unavailable";
  items: NewsItem[];
  sources?: { id: string; name: string; state: "available" | "unavailable"; retainedAt?: number }[];
};

const postedAt = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short",
  hour: "2-digit", minute: "2-digit" });

export function Wire({ official, releases, onChart }: {
  official: OfficialWire | null;
  releases: MacroReleases | null;
  onChart: (id: string) => void;
}) {
  const filterId = useId();
  const [publisher, setPublisher] = useState("");
  const [channel, setChannel] = useState("markets");
  const [discovery, setDiscovery] = useState<OfficialWire | "unavailable" | null>(null);
  const showDiscovery = channel !== "tech";
  useEffect(() => {
    if (!showDiscovery) return;
    const controller = new AbortController();
    let timer: number;
    async function load() {
      try {
        const response = await fetch("/api/news-discovery", { signal: controller.signal });
        if (!response.ok) throw new Error("Headlines unavailable");
        const result: OfficialWire = await response.json();
        if (!controller.signal.aborted) setDiscovery(result);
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
  }, [showDiscovery]);
  const posts = (official?.items ?? []).filter(item => wireChannel(item.id.split(":")[0]) === channel);
  if (discovery && discovery !== "unavailable") {
    posts.push(...discovery.items.filter(item => wireChannel(item.id.split(":")[0], item.sourceUrl) === channel));
  }
  const discoverySources = channel === "tech" || !discovery || discovery === "unavailable" ? [] :
    (discovery.sources ?? []).filter(source => channel === "world" || source.id === "reuters");
  const missing = discoverySources.filter(source => source.state === "unavailable").map(source => source.name);
  const discoveryMessage = channel === "tech" ? "" : discovery === "unavailable" ?
    "AP and Reuters discovery is temporarily unavailable." :
    missing.length ? missing.join(" and ") + " discovery is temporarily unavailable." : "";
  posts.sort((a, b) => (b.publishedAt ?? b.observedAt ?? 0) - (a.publishedAt ?? a.observedAt ?? 0) ||
    a.id.localeCompare(b.id));
  const sources = official?.sources?.filter(source => wireChannel(source.id) === channel);
  const discoveryUnavailable = discovery === "unavailable" || discovery?.state === "unavailable";
  const unavailable = sources?.length ? sources.every(source => source.state === "unavailable") : official?.state === "unavailable";
  const publishers = [...new Set([...posts.map(item => item.source), ...discoverySources.map(source => source.name)])].sort();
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
    {channel === "markets" && releases && <ReleaseCalendar releases={releases} onChart={onChart}/>}
    {channel === "tech" && sources?.some(source => source.retainedAt != null) &&
      <p className="wire-coverage" role="status">Showing last available Hacker News stories.</p>}
    {discoveryMessage && <p className="wire-coverage" role="status">{discoveryMessage}</p>}
    <Headlines key={channel + ":" + activePublisher} posts={visiblePosts}
      empty={!official || (channel === "world" && discovery === null) ? "Loading headlines…" :
        unavailable && (channel !== "world" || discoveryUnavailable) ?
          "Headlines are temporarily unavailable." : "No recent headlines."}/>
  </section>;
}

function Headlines({ posts, empty }: { posts: NewsItem[]; empty: string }) {
  const region = useRef<HTMLDivElement>(null);
  const previous = useRef<NewsItem[]>([]);
  const [pending, setPending] = useState<Set<string>>(() => new Set());

  useLayoutEffect(() => {
    const prior = previous.current;
    previous.current = posts;
    const priorIds = new Set(prior.map(item => item.id));
    const firstKnown = posts.findIndex(item => priorIds.has(item.id));
    if (firstKnown <= 0) return;
    const regionBox = region.current!.getBoundingClientRect();
    const toolbarBottom = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
    const scrolled = matchMedia("(min-width: 1100px)").matches ? region.current!.scrollTop > 4 :
      regionBox.top < toolbarBottom && regionBox.bottom > toolbarBottom;
    if (scrolled) setPending(ids => new Set([...ids, ...posts.slice(0, firstKnown).map(item => item.id)]));
  }, [posts]);

  const count = posts.filter(item => pending.has(item.id)).length;
  function showNew() {
    setPending(new Set());
    const list = region.current!;
    list.focus({ preventScroll: true });
    if (matchMedia("(min-width: 1100px)").matches) list.scrollTop = 0;
    else list.scrollIntoView({ block: "start" });
  }

  return <div className="wire-feed">
    <span className="visually-hidden" role="status">
      {count > 0 && `${count} new ${count === 1 ? "headline" : "headlines"}`}
    </span>
    {count > 0 && <div className="wire-update">
      <button type="button" onClick={showNew}>{count} new {count === 1 ? "headline" : "headlines"}</button>
    </div>}
    <div ref={region} className="official-posts" tabIndex={0} role="region" aria-label="Wire headlines">
      {posts.length === 0 && <p className="empty" role="status">{empty}</p>}
      {posts.filter(item => !pending.has(item.id)).map(item => {
        const stamp = item.publishedAt ?? item.observedAt;
        const headlineUrl = item.originalUrl ?? item.sourceUrl;
        return <article key={item.id}>
          <h3>{headlineUrl ? <a target="_blank" rel="noopener noreferrer" href={headlineUrl}>{item.title}</a> : item.title}</h3>
          <div className="article-meta">
            <span className="article-source">
              {item.source === "Hacker News" && <svg viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d={siYcombinator.path}/>
              </svg>}
              {item.source}
            </span>
            {stamp != null && <> · {item.publishedAt === null && (item.id.startsWith("council:") ? "Updated " : "Seen ")}<time dateTime={new Date(stamp).toISOString()}>
              {postedAt.format(stamp)} UTC</time></>}
            {item.discoverySourceUrl && <> · via <a target="_blank" rel="noopener noreferrer" href={item.discoverySourceUrl}>GDELT</a></>}
            {item.originalUrl && item.sourceUrl && <> · <a target="_blank" rel="noopener noreferrer" href={item.sourceUrl}>Discussion</a></>}
          </div>
          {item.summary && <details className="wire-disclosure">
            <summary>Publisher excerpt</summary>
            <p>{item.summary}</p>
          </details>}
          {item.license && <p className="wire-credit">
            {item.author ? item.author + " · " : ""}<a target="_blank" rel="noopener noreferrer" href={item.license.url}>{item.license.name}</a>
            {item.attributionNote && <> · {item.attributionNote}</>}
          </p>}
        </article>;
      })}
    </div>
  </div>;
}
