import { useEffect, useState } from "react";
import type { OfficialWire } from "./Wire.js";

const date = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

export function CompanyNews({ id }: { id: string }) {
  const [news, setNews] = useState<OfficialWire | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/company-news?id=" + encodeURIComponent(id), { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error("Filings unavailable");
        return response.json();
      })
      .then(setNews)
      .catch(() => {
        if (!controller.signal.aborted) setNews({ source: "SEC EDGAR", items: [], state: "unavailable" });
      });
    return () => controller.abort();
  }, [id]);

  return <section className="company-news" aria-label="Company filings">
    <h3>Company filings</h3>
    {!news?.items.length ? <p className="muted" role="status">{!news ? "Loading SEC filings…" :
      news.state === "unavailable" ? "SEC filings are temporarily unavailable." : "No recent 8-K filings."}</p> :
      <ul>{news.items.slice(0, 3).map(item => <li key={item.id}>
        <a href={item.sourceUrl}>{item.title}</a>
        {item.publishedAt !== null && <time dateTime={new Date(item.publishedAt).toISOString()}>{date.format(item.publishedAt)}</time>}
      </li>)}</ul>}
  </section>;
}
