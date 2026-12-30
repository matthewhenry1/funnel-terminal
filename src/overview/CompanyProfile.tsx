import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { z } from "zod";
import type { getProfileOutput, profileClaim, profileGenerationOutput } from "../research/profile-contract.js";
import { AssetMark } from "./AssetMark.js";
import "./company-profile.css";

type Result = z.infer<typeof getProfileOutput>;
type Profile = NonNullable<Result["profile"]>;
type Claim = z.infer<typeof profileClaim>;
type Generation = z.infer<typeof profileGenerationOutput>;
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
const claimStatus = { reported: "Reported", planned: "Planned or committed", risk_disclosure: "Disclosed risk" };
const attributes: Record<Claim["category"], string> = {
  business: "Business", segment: "Segments", growth: "Growth", strategy: "Strategy", investment: "Investment",
  supplier: "Supplier", customer: "Customer", material: "Material", component: "Component",
  infrastructure: "Infrastructure", geography: "Geography", regulation: "Regulation", risk: "Risk", catalyst: "Catalyst",
};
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
  if (!claims.length) return <p className="empty">No claims in this section.</p>;
  const sources = new Map(documents.map(document => [document.accession, document]));
  return <dl className="profile-attributes">{claims.map(claim => {
    const source = sources.get(claim.accession);
    const listedSegments = claim.category === "segment" && claim.terms.length > 0;
    const attribute = listedSegments ? claim.subject : attributes[claim.category];
    const value = listedSegments ? claim.terms.join(" · ") : claim.subject;
    return <div key={claim.id} className="profile-attribute">
      <dt>{attribute}</dt>
      <dd><details>
        <summary><span>{value}</span>{claim.status === "planned" && <small>Planned</small>}</summary>
        <div className="profile-evidence">
          <p>{claim.statement}</p>
          <small>{claimStatus[claim.status]}{source?.role === "counterparty" && " · Counterparty disclosure"}</small>
          <blockquote>{claim.quote}</blockquote>
          {source && <a href={source.url}>{source.publisher} · {source.form} · {claim.section} · {date.format(source.publishedAt)}</a>}
        </div>
      </details></dd>
    </div>;
  })}</dl>;
}

function useProfileGeneration(id: string, enabled: boolean) {
  const [job, setJob] = useState<Generation | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [check, setCheck] = useState(0);
  const active = job?.status === "queued" || job?.status === "running";
  const url = "/api/company-profile-generation?" + new URLSearchParams({ instrumentId: id });

  useEffect(() => {
    if (!enabled || sending) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function read() {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error("Generation state unavailable");
        const data: Generation = await response.json();
        if (controller.signal.aborted) return;
        setJob(data);
        if (data.status === "queued" || data.status === "running") timer = window.setTimeout(read, 5000);
      } catch {
        if (controller.signal.aborted) return;
        setError("Could not check the profile generation status.");
        if (active) timer = window.setTimeout(read, 10_000);
      }
    }
    if (active) timer = window.setTimeout(read, 5000);
    else void read();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [active, check, enabled, sending, url]);

  async function start(token: string) {
    setSending(true);
    setError("");
    try {
      const response = await fetch(url, {
        method: "POST", headers: token ? { Authorization: "Bearer " + token } : {},
      });
      if (response.status === 401) throw new Error("The research token was not accepted.");
      if (!response.ok) throw new Error("Profile generation is unavailable.");
      setJob(await response.json());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Profile generation could not be queued.");
    } finally {
      setSending(false);
    }
  }

  return { job, error, sending, start, recheck: () => { setError(""); setCheck(value => value + 1); } };
}

export function CompanyProfile({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [section, setSection] = useState<Section>("Business");
  const [result, setResult] = useState<Result | null>(null);
  const [failed, setFailed] = useState(false);
  const [token, setToken] = useState("");
  const generation = useProfileGeneration(id, result?.reason === "no_published_profile");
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
  const job = generation.job;
  const draft = job?.draft;
  const profile = result?.profile ?? draft;
  const status = job?.status === "queued" ? "Profile generation queued." :
    job?.status === "running" ? "Reading and classifying SEC filings…" :
    job?.status === "failed" && !job.canStart ? "Profile generation stopped. Review the job before trying again." :
    job?.status === "failed" ? "Profile generation stopped before a draft was available." :
    job?.reason === "generation_disabled" ? "Profile generation is unavailable here." :
    job?.reason === "storage_unavailable" ? "The profile queue could not be reached." :
    "A reviewed profile has not been published for this company.";
  return <dialog ref={dialog} className="company-profile" aria-labelledby="profile-heading"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="profile-shell">
      <header className="profile-header">
        <AssetMark id={id}/>
        <div><h2 id="profile-heading" ref={heading} tabIndex={-1}>{name}</h2><span>{id} · Company profile</span></div>
        <button type="button" className="glass-control" onClick={onClose}>Close</button>
      </header>
      {!profile && <section className="profile-generation" aria-label="Profile generation">
        <p role="status">{failed ? "The company profile could not be loaded." : result ? status : "Loading company profile…"}</p>
        {generation.error && <p role="alert">{generation.error}</p>}
        {job?.canStart && <form onSubmit={event => {
          event.preventDefault();
          void generation.start(token.trim());
          setToken("");
        }}>
          {job.authorization === "token" && <label>Research token
            <input type="password" autoComplete="off" required value={token} onChange={event => setToken(event.target.value)}/>
          </label>}
          <button type="submit" className="glass-control" disabled={generation.sending}>
            {generation.sending ? "Requesting…" : job.status === "failed" ? "Retry generation" : "Generate profile"}
          </button>
        </form>}
        {(generation.error || job?.reason === "storage_unavailable") && !job?.canStart && <button type="button" className="glass-control" onClick={generation.recheck}>
          Check status
        </button>}
      </section>}
      {profile && <>
        {draft && <div className="profile-draft" role="status">Generated draft · Claims awaiting review</div>}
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
          {draft ? "Generated" : "Reviewed"} {date.format(profile.sealedAt)}{result?.isStale ? " · Review due" : ""}
          {profile.gaps.length > 0 && <details><summary>Partial coverage</summary>
            <ul>{profile.gaps.map(gap => <li key={gap}>{gap}</li>)}</ul></details>}
        </footer>
      </>}
    </div>
  </dialog>;
}
