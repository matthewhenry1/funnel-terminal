import { companySearch, headlineMentions, researchLinks } from "../market/news-research.js";
import type { NewsItem } from "./Wire.js";

const day = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });

export function NewsSearchLinks({ query, subject }: { query: string; subject: string }) {
  return <div className="news-search-links" aria-label={`External news searches for ${subject}`}>
    {researchLinks(query).map(({ name, url }) =>
      <a key={name} href={url} target="_blank" rel="noopener noreferrer" aria-label={`Search ${name} for ${subject}`}>{name}</a>)}
  </div>;
}

export function CompanyResearch({ id, name, articles }: { id: string; name: string; articles: NewsItem[] }) {
  const query = companySearch(id);
  if (!query) return null;
  const mentions = [...new Map(articles.filter(item => !item.id.startsWith("sec:") &&
    (item.originalUrl || item.sourceUrl) && (item.instruments?.includes(id) || headlineMentions(item.title, id)))
    .map(item => [item.originalUrl ?? item.sourceUrl, item])).values()]
    .sort((a, b) => (b.publishedAt ?? b.observedAt ?? 0) - (a.publishedAt ?? a.observedAt ?? 0))
    .slice(0, 4);
  return <section className="company-research" aria-label="Company research">
    <div className="company-research-head">
      <h3>Company news</h3>
      <NewsSearchLinks query={query} subject={name}/>
    </div>
    {mentions.length > 0 ? <ul>
      {mentions.map(item => {
        const at = item.publishedAt ?? item.observedAt;
        return <li key={item.id}>
          <a href={item.originalUrl ?? item.sourceUrl} target="_blank" rel="noopener noreferrer">{item.title}</a>
          <small>{item.source}{at != null && <> · {item.publishedAt == null && "Seen "}
            <time dateTime={new Date(at).toISOString()}>{day.format(at)}</time></>}</small>
        </li>;
      })}
    </ul> : <p className="muted">No recent mentions in Wire.</p>}
  </section>;
}
