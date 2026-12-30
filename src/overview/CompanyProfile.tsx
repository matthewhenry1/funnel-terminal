import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { z } from "zod";
import type { getProfileOutput, profileClaim } from "../research/profile-contract.js";
import { AssetMark } from "./AssetMark.js";
import "./company-profile.css";

type Result = z.infer<typeof getProfileOutput>;
type Profile = NonNullable<Result["profile"]>;
type Claim = z.infer<typeof profileClaim>;
const groups = {
  Business: ["business", "segment", "growth"],
  Financials: [],
  "Strategy & investment": ["strategy", "investment"],
  Exposure: ["supplier", "customer", "material", "component", "infrastructure", "geography", "regulation", "risk"],
  Filings: ["catalyst"],
};
type Section = keyof typeof groups;
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });
const percentage = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" });
const labels = { reported: "Reported", planned: "Planned or committed", risk_disclosure: "Disclosed risk" };
const metricNames: Record<string, string> = {
  revenue: "Revenue", grossProfit: "Gross profit", operatingIncome: "Operating income", netIncome: "Net income",
  operatingCashFlow: "Operating cash flow", capitalExpenditure: "Capital expenditure", researchAndDevelopment: "R&D",
  cash: "Cash and equivalents", assets: "Assets", liabilities: "Liabilities", equity: "Equity",
};

function Financials({ profile }: { profile: Profile }) {
  const observations = profile.financials.observations;
  const periods = [...new Set(observations.map(item => item.periodEnd))].sort((a, b) => b - a).slice(0, 3);
  return !periods.length ? <p className="empty">No comparable annual observations.</p> : <>
    <p className="profile-note">Annual fiscal periods and year-end balances · USD · <a href={profile.financials.sourceUrl}>{profile.financials.source}</a></p>
    <div className="profile-table"><table>
      <thead><tr><th scope="col">Metric</th>{periods.map(end => <th scope="col" key={end}>{date.format(end)}</th>)}</tr></thead>
      <tbody>{Object.entries(metricNames).map(([metric, label]) => <tr key={metric}><th scope="row">{label}</th>
        {periods.map((end, index) => {
          const point = observations.find(item => item.metric === metric && item.periodEnd === end);
          const previous = observations.find(item => item.metric === metric && item.periodEnd === periods[index + 1]);
          const growth = metric === "revenue" && point && previous && point.tag === previous.tag && previous.value > 0 &&
            point.periodStart !== null && Math.abs(point.periodStart - previous.periodEnd) <= 86_400_000 ?
            point.value / previous.value - 1 : null;
          return <td key={end}>{point ? <><a href={point.sourceUrl} title={point.tag + " · Filed " + point.filedOn}>
            {dollars.format(point.value)}</a>{growth !== null && <small>{percentage.format(growth)} YoY</small>}</> :
            <span aria-label="Unavailable">—</span>}</td>;
        })}
      </tr>)}</tbody>
    </table></div>
  </>;
}

function Claims({ claims, documents }: { claims: Claim[]; documents: Profile["documents"] }) {
  if (!claims.length) return <p className="empty">No reviewed claims in this section.</p>;
  return <ul className="profile-claims">{claims.map(claim => {
    const source = documents.find(document => document.accession === claim.accession);
    return <li key={claim.id}>
      <div className="profile-claim-heading"><strong>{claim.subject}</strong><span>{labels[claim.status]}</span></div>
      <p>{claim.statement}</p>
      <details><summary>Filing evidence</summary><blockquote>{claim.quote}</blockquote>
        {source && <a href={source.url}>{source.publisher} · {source.form} · {claim.section} · {date.format(source.publishedAt)}</a>}
        {source?.role === "counterparty" && <small>Counterparty disclosure</small>}
      </details>
    </li>;
  })}</ul>;
}

export function CompanyProfile({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [section, setSection] = useState<Section>("Business");
  const [result, setResult] = useState<Result | null>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    heading.current?.focus({ preventScroll: true });
    return () => modal?.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/company-profile?" + new URLSearchParams({ instrumentId: id }), { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error("Company profile unavailable");
        return response.json();
      }).then(data => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id]);
  const profile = result?.profile;
  return <dialog ref={dialog} className="company-profile" aria-labelledby="profile-heading"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="profile-shell">
      <header className="profile-header">
        <AssetMark id={id}/>
        <div><h2 id="profile-heading" ref={heading} tabIndex={-1}>{name}</h2><span>{id} · Company profile</span></div>
        <button type="button" className="glass-control" onClick={onClose}>Close</button>
      </header>
      {!profile && <p className="empty" role="status">{failed ? "The company profile could not be loaded." :
        result ? "A reviewed profile has not been published for this company." : "Loading company profile…"}</p>}
      {profile && <>
        <nav className="profile-nav" aria-label="Company profile sections">
          {(Object.keys(groups) as Section[]).map(item => <button type="button" key={item} className="glass-control"
            aria-pressed={section === item} onClick={() => setSection(item)}>{item}</button>)}
        </nav>
        <section className="profile-content" aria-label={section}>
          {section === "Financials" ? <Financials profile={profile}/> : <>
            <Claims claims={profile.claims.filter(claim => groups[section].includes(claim.category))} documents={profile.documents}/>
            {section === "Filings" && <ul className="profile-claims">{profile.documents.map(document =>
              <li key={document.accession}><a href={document.url}>{document.publisher} · {document.form}</a>
                <p>{date.format(document.publishedAt)} · {document.role === "counterparty" ? "Counterparty" : "Issuer"}</p></li>)}</ul>}
          </>}
        </section>
        <footer className="profile-footer">
          Reviewed {date.format(profile.sealedAt)}{result.isStale ? " · Review due" : ""}
          {profile.gaps.length > 0 && <details><summary>Partial coverage</summary>
            <ul>{profile.gaps.map(gap => <li key={gap}>{gap}</li>)}</ul></details>}
        </footer>
      </>}
    </div>
  </dialog>;
}
