import { useEffect, useState } from "react";
import type { OfficialWire } from "./Wire.js";

const date = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

export function CompanyNews({ id }: { id: string }) {
  const [result, setResult] = useState<{ id: string; wire: OfficialWire } | null>(null);
  const news = result?.id === id ? result.wire : null;
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/company-news?id=" + encodeURIComponent(id), { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error("Filings unavailable");
        return response.json();
      })
      .then(wire => { if (!controller.signal.aborted) setResult({ id, wire }); })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ id, wire: { source: "SEC EDGAR", items: [], state: "unavailable" } });
      });
    return () => controller.abort();
  }, [id]);

  return <section className="company-news" aria-label="Company filings">
    <h3>Company filings</h3>
    {!news?.items.length ? <p className="muted" role="status">{!news ? "Loading SEC filings…" :
      news.state === "unavailable" ? "SEC filings are temporarily unavailable." : "No recent 8-K filings."}</p> :
      <ul>{news.items.slice(0, 3).map(item => <li key={item.id}>
        <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">{item.title}</a>
        {item.publishedAt !== null && <time dateTime={new Date(item.publishedAt).toISOString()}>{date.format(item.publishedAt)}</time>}
      </li>)}</ul>}
  </section>;
}
