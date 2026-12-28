import { useEffect, useState } from "react";
import { CompanyResearch } from "./NewsResearch.js";
import type { NewsItem, OfficialWire } from "./Wire.js";

const date = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

export function CompanyNews({ id, name, articles, hasFilings, hasReporting }: {
  id: string; name: string; articles: NewsItem[]; hasFilings: boolean; hasReporting: boolean;
}) {
  const [result, setResult] = useState<{ id: string; wire: OfficialWire } | null>(null);
  const company = result?.id === id ? result.wire : null;
  useEffect(() => {
    if (!hasFilings && !hasReporting) return;
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const response = await fetch("/api/company-news?id=" + encodeURIComponent(id), { signal: controller.signal });
        if (!response.ok) throw new Error("Company news unavailable");
        const wire = await response.json();
        if (!controller.signal.aborted) setResult({ id, wire });
      } catch {
        if (!controller.signal.aborted) setResult({ id, wire: { source: "", items: [], state: "unavailable" } });
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(refresh, 60_000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [id, hasFilings, hasReporting]);

  const filings = company?.items.filter(item => item.id.startsWith("sec:")) ?? [];
  const reporting = hasReporting ? company?.items.filter(item => !item.id.startsWith("sec:")) ?? [] : [];
  const reportingSources = company?.sources?.filter(source => source.id !== "sec") ?? [];
  const filingsUnavailable = company?.state === "unavailable" ||
    company?.sources?.some(source => source.id === "sec" && source.state === "unavailable");
  const reportingUnavailable = company?.state === "unavailable" || reportingSources.some(source => source.state === "unavailable");
  const empty = hasReporting ? !company ? "Loading company news…" :
    reportingUnavailable ? "Alpaca news is temporarily unavailable." : "No recent company news." : undefined;
  return <>
    <CompanyResearch id={id} name={name} articles={articles} reporting={reporting} empty={empty}
      retained={reportingSources.some(source => source.retainedAt != null)}/>
    {hasFilings && <section className="company-news" aria-label="Company filings">
      <h3>Company filings</h3>
      {!filings.length ? <p className="muted" role="status">{!company ? "Loading SEC filings…" :
        filingsUnavailable ? "SEC filings are temporarily unavailable." : "No recent 8-K filings."}</p> :
        <ul>{filings.slice(0, 3).map(item => <li key={item.id}>
          <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">{item.title}</a>
          {item.publishedAt !== null && <time dateTime={new Date(item.publishedAt).toISOString()}>{date.format(item.publishedAt)}</time>}
        </li>)}</ul>}
    </section>}
  </>;
}
