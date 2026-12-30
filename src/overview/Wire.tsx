import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { siYcombinator } from "simple-icons";
import { NewsSearchLinks } from "./NewsResearch.js";
import { RowSkeleton } from "./Skeleton.js";
import { channelSearches, channelTopics, matchesTopic, wireTopics } from "../market/news-research.js";
import { compareWireItems, featuredPublishers, wireChannel, wireItemChannel } from "../market/wire-channels.js";

export type NewsItem = {
  id: string;
  publishedAt: number | null;
  publishedOn?: string;
  effectiveOn?: string;
  referencePeriod?: string;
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
  instruments?: string[];
};

export type OfficialWire = {
  source: string;
  state: "available" | "partial" | "unavailable";
  items: NewsItem[];
  sources?: { id: string; name: string; state: "available" | "unavailable"; retainedAt?: number }[];
};

const postedAt = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short",
  hour: "2-digit", minute: "2-digit" });
const postedOn = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });

export function Wire({ official }: {
  official: OfficialWire | null;
}) {
  const filterId = useId();
  const [publisher, setPublisher] = useState("");
  const [channel, setChannel] = useState<"markets" | "tech" | "world" | "crypto">("markets");
  const [topic, setTopic] = useState("");
  const channelTopic = channelTopics[channel] as keyof typeof wireTopics;
  const profile = topic ? wireTopics[channelTopic] : null;
  const featured = featuredPublishers.filter(item => item.channels.includes(channel));
  const featuredNames = new Set(featured.map(item => item.name));
  const posts = (official?.items ?? []).filter(item => wireItemChannel(item) === channel ||
    (channel !== "crypto" && featuredNames.has(publisher) && item.source === publisher));
  posts.sort(compareWireItems);
  const postSources = new Set(posts.map(item => item.id.split(":")[0]));
  const sources = official?.sources?.filter(source => wireChannel(source.id) === channel || source.id === "gdelt" ||
    (channel === "crypto" && postSources.has(source.id)));
  const publishers = [...new Set([...posts.map(item => item.source), ...(sources ?? [])
    .filter(source => source.id !== "gdelt").map(source => source.name)])].filter(name => !featuredNames.has(name)).sort();
  const activePublisher = featuredNames.has(publisher) || publishers.includes(publisher) ? publisher : "";
  const selectedFeatured = featured.find(item => item.name === activePublisher);
  const selectedSources = sources?.filter(source => !activePublisher || source.name === activePublisher ||
    (source.id === "gdelt" && selectedFeatured));
  const unavailable = selectedSources?.length ? selectedSources.every(source => source.state === "unavailable") : official?.state === "unavailable";
  const retained = selectedSources?.some(source => source.retainedAt != null);
  const visiblePosts = posts.filter(item => (!activePublisher || item.source === activePublisher) && matchesTopic(item, topic)).slice(0, 30);

  return <section className="panel wire" aria-labelledby="wire-title">
    <div className="section-head">
      <h2 id="wire-title">Wire</h2>
      {(featured.length > 0 || publishers.length > 1) && <>
        <label className="visually-hidden" htmlFor={filterId}>Filter by publisher</label>
        <select id={filterId} value={activePublisher} onChange={event => setPublisher(event.target.value)}>
          <option value="">All publishers</option>
          <optgroup label="Preferred publishers">
            {featured.map(item => <option key={item.name}>{item.name}</option>)}
          </optgroup>
          {publishers.length > 0 && <optgroup label="Other sources">
            {publishers.map(name => <option key={name}>{name}</option>)}
          </optgroup>}
        </select>
      </>}
    </div>
    <div className="wire-channels" role="group" aria-label="Wire channel">
      {([["markets", "Markets"], ["tech", "Tech"], ["world", "World"], ["crypto", "Crypto"]] as const).map(([id, label]) =>
        <button key={id} type="button" aria-pressed={channel === id} onClick={() => {
          setPublisher("");
          setTopic("");
          setChannel(id);
        }}>{label}</button>)}
    </div>
    <div className="wire-research">
      <label className="visually-hidden" htmlFor={filterId + "-topic"}>Filter by topic</label>
      <select className="surface-picker" id={filterId + "-topic"} value={topic} onChange={event => setTopic(event.target.value)}>
        <option value="">All topics</option>
        <option value={channelTopic}>{wireTopics[channelTopic].name}</option>
      </select>
      <details>
        <summary>News search</summary>
        <NewsSearchLinks query={profile?.search ?? channelSearches[channel]} subject={profile?.name ?? channel}/>
      </details>
    </div>
    {retained && visiblePosts.length > 0 && <p className="wire-coverage" role="status">Some headlines are from the last available update.</p>}
    {selectedFeatured && visiblePosts.length === 0 && <p className="wire-coverage">
      <a href={selectedFeatured.url} target="_blank" rel="noopener noreferrer">Visit {selectedFeatured.name}</a>
    </p>}
    {!official ? <RowSkeleton label="Loading Wire headlines" marks={false}/> :
      <Headlines key={channel + ":" + activePublisher + ":" + topic} posts={visiblePosts}
      empty={unavailable ? "Headlines are temporarily unavailable." :
        topic ? "No recent matches for this topic." : "No recent headlines."}/>}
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
    const list = region.current;
    const headerBottom = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
    const scrolled = list && (list.scrollTop > 4 ||
      (matchMedia("(max-width: 800px)").matches && list.getBoundingClientRect().top < headerBottom));
    if (scrolled) setPending(ids => new Set([...ids, ...posts.slice(0, firstKnown).map(item => item.id)]));
  }, [posts]);

  const count = posts.filter(item => pending.has(item.id)).length;
  function showNew() {
    setPending(new Set());
    const list = region.current!;
    list.focus({ preventScroll: true });
    if (matchMedia("(max-width: 800px)").matches) list.scrollIntoView({ block: "start" });
    else list.scrollTop = 0;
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
            {item.publishedOn && <> · <time dateTime={item.publishedOn}>{postedOn.format(Date.parse(item.publishedOn))}</time></>}
            {item.effectiveOn && <> · Effective <time dateTime={item.effectiveOn}>{postedOn.format(Date.parse(item.effectiveOn))}</time></>}
            {item.referencePeriod && <> · {item.referencePeriod}</>}
            {item.originalUrl && item.sourceUrl && <> · <a target="_blank" rel="noopener noreferrer" href={item.sourceUrl}>Discussion</a></>}
          </div>
          {item.summary && <details className="wire-disclosure">
            <summary>Publisher excerpt</summary>
            <p>{item.summary}</p>
          </details>}
          {(item.license || item.author || (!item.id.startsWith("gdelt:") && item.attributionNote)) && <p className="wire-credit">
            {item.author}{item.license && <>{item.author && " · "}<a target="_blank" rel="noopener noreferrer" href={item.license.url}>{item.license.name}</a></>}
            {!item.id.startsWith("gdelt:") && item.attributionNote && <>
              {(item.author || item.license) && " · "}{item.attributionNote}
            </>}
          </p>}
        </article>;
      })}
    </div>
  </div>;
}
