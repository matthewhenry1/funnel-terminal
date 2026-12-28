import { companySearch, headlineMentions, researchLinks } from "../market/news-research.js";
import { canonicalArticleUrl } from "../market/article-url.js";
import type { NewsItem } from "./Wire.js";

const day = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });

export function NewsSearchLinks({ query, subject }: { query: string; subject: string }) {
  return <div className="news-search-links" aria-label={`External news searches for ${subject}`}>
    {researchLinks(query).map(({ name, url }) =>
      <a key={name} href={url} target="_blank" rel="noopener noreferrer" aria-label={`Search ${name} for ${subject}`}>{name}</a>)}
  </div>;
}

export function CompanyResearch({ id, name, articles, reporting, empty, retained }: {
  id: string; name: string; articles: NewsItem[]; reporting: NewsItem[]; empty?: string; retained?: boolean;
}) {
  const query = companySearch(id) ?? (empty ? `"${name}" OR ${id}` : null);
  if (!query) return null;
  const wireMentions = articles.filter(item => !item.id.startsWith("sec:") &&
    !item.discoverySourceUrl && (item.instruments?.includes(id) || headlineMentions(item.title, id)));
  const mentions = [...new Map([...wireMentions, ...reporting].flatMap(item => {
    const link = canonicalArticleUrl(item.originalUrl ?? item.sourceUrl);
    return link ? [[link.href, item] as const] : [];
  })).values()]
    .sort((a, b) => (b.publishedAt ?? b.observedAt ?? 0) - (a.publishedAt ?? a.observedAt ?? 0))
    .slice(0, 4);
  return <section className="company-research" aria-label="Company research">
    <div className="company-research-head">
      <h3>Company news</h3>
      <NewsSearchLinks query={query} subject={name}/>
    </div>
    {retained && <p className="muted" role="status">Showing the last available Alpaca headlines.</p>}
    {mentions.length > 0 ? <ul>
      {mentions.map(item => {
        const at = item.publishedAt ?? item.observedAt;
        return <li key={item.id}>
          <a href={item.originalUrl ?? item.sourceUrl} target="_blank" rel="noopener noreferrer">{item.title}</a>
          <small>{item.source}{at != null && <> · {item.publishedAt == null && "Seen "}
            <time dateTime={new Date(at).toISOString()}>{day.format(at)}</time></>}</small>
        </li>;
      })}
    </ul> : <p className="muted">{empty ?? "No recent mentions in Wire."}</p>}
  </section>;
}
