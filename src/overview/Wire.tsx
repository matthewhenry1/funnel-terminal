type NewsItem = {
  id: string;
  publishedAt: number;
  source: string;
  title: string;
  summary?: string | null;
};

export type OfficialWire = {
  source: string;
  state: "available" | "unavailable";
  items: NewsItem[];
};

const postedAt = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short",
  hour: "2-digit", minute: "2-digit" });

export function Wire({ official }: { official: OfficialWire | null }) {
  const posts = official?.items ?? [];

  return <section className="panel wire" aria-labelledby="wire-title">
    <div className="section-head">
      <h2 id="wire-title">Wire</h2>
      {official?.state === "available" && <span className="muted">{official.source}</span>}
    </div>
    <div className="official-posts">
      {posts.length === 0 && <p className="empty" role="status">{!official ? "Loading official releases…" :
        official.state === "unavailable" ? "Official releases are temporarily unavailable." :
          "No recent official releases."}</p>}
      {posts.map(item => <article key={item.id}>
        <div className="article-meta">{postedAt.format(item.publishedAt)} UTC</div>
        {item.summary ? <details><summary>{item.title}</summary><p>{item.summary}</p></details> :
          <h3>{item.title}</h3>}
      </article>)}
    </div>
  </section>;
}
