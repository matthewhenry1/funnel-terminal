import { solanaMainnetId } from "../onchain/network-ids.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { z } from "zod";
import type { assetProfileOutput, assetEventsOutput, assetResearchOutput } from "../research/asset-profile-contract.js";
import { RowSkeleton } from "./Skeleton.js";
import "./company-profile.css";

type Result = z.infer<typeof assetProfileOutput>;
type Research = z.infer<typeof assetResearchOutput>;
type Profile = NonNullable<Result["profile"]>;
type Claim = Profile["sections"][number]["claims"][number];
type Evidence = Profile["evidence"][number];
type Section = Profile["sections"][number]["id"];
const titles: Record<Section | "sources", string> = {
  overview: "Overview", control: "Control", tokenomics: "Tokenomics", fundamentals: "Fundamentals",
  ownership: "Ownership & security", markets: "Markets", developments: "Developments", sources: "Sources",
};
const classifications: Record<Profile["classification"], string> = {
  monetary_network: "Monetary network", smart_contract_network: "Smart contract network",
  protocol: "Protocol", memecoin: "Memecoin", other: "Digital asset", unknown: "Unclassified asset",
};
const reasons: Record<NonNullable<Result["reason"]>, string> = {
  unsupported_asset: "This asset is outside the profile catalog.",
  pending_collection: "No accepted profile for this mint is available yet.",
  storage_unavailable: "The retained profile is temporarily unavailable.",
  revision_unavailable: "This revision is outside the retained history.",
  no_revision_at_as_of: "No revision was retained for this time.",
};
const networkNames: Record<string, string> = {
  "eip155:1": "Ethereum", "eip155:4663": "Robinhood Chain", [solanaMainnetId]: "Solana",
};
const coverageReasons: Record<string, string> = {
  rate_limited: "Source rate limited", rpc_rate_limited: "RPC rate limited", source_denied: "Source access denied",
  source_unavailable: "Source unavailable", rpc_unavailable: "RPC unavailable", market_snapshot_overdue: "Market observation overdue",
  missing_or_conflicting_period: "Source period missing or conflicting", ownership_unavailable: "Largest-account coverage unavailable",
};
const statusText: Record<Claim["status"], string> = {
  observed: "Observed", reported: "Reported", inferred: "Inferred", conflicting: "Conflicting",
  unknown: "Unknown", undisclosed: "Undisclosed", not_applicable: "Not applicable",
};
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
function Timestamp({ at }: { at: number }) {
  return <time dateTime={new Date(at).toISOString()}>{date.format(at)} UTC</time>;
}

function rawDisplay({ raw, decimals }: { raw: string; decimals: number }) {
  if (!decimals) return raw;
  const whole = raw.padStart(decimals + 1, "0");
  const fractional = whole.slice(-decimals).replace(/0+$/, "");
  return whole.slice(0, -decimals) + (fractional ? "." + fractional : "");
}

function ClaimValue({ claim }: { claim: Claim }) {
  const { value, unit } = claim;
  if (value === null) return null;
  if (Array.isArray(value)) return value.length ? <details>
    <summary>{value.length} token accounts</summary>
    <ul>{value.map(account => <li key={account.address}><code>{account.address}</code> · {rawDisplay(account)} {unit}</li>)}</ul>
  </details> : <span>No balances returned in the finalized sample.</span>;
  const rendered = typeof value === "object" ? rawDisplay(value) :
    typeof value === "number" ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 10 }).format(value) :
      typeof value === "boolean" ? (claim.field.endsWith("_authority") ? (value ? "Set" : "Unset") : (value ? "Yes" : "No")) : value;
  return <p>{rendered}{unit && (unit === "%" ? "%" : " " + unit)}</p>;
}

function SourceLink({ item }: { item: Evidence }) {
  return <a href={item.sourceUrl} target="_blank" rel="noreferrer">{item.publisher} ↗</a>;
}

function Developments({ id, cursor }: { id: string; cursor: number }) {
  const [result, setResult] = useState<z.infer<typeof assetEventsOutput> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/research/asset-events?" + new URLSearchParams({ id, limit: "20", after: String(Math.max(0, cursor - 20)) }), { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error("Event read failed"); return response.json(); })
      .then(data => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id, cursor]);
  if (failed || (result && result.state !== "available")) return <p className="profile-note">Earlier publications are unavailable.</p>;
  if (!result) return <p role="status">Loading publication history…</p>;
  const events = result.events.filter(item => item.type !== "profile.published");
  if (!events.length) return <p className="profile-note">No material changes or corrections in the latest retained page.</p>;
  return <ul className="profile-claims">{events.reverse().map(item => <li key={item.cursor}>
    <strong>{item.type === "profile.claim_corrected" ? "Corrected observation" : "Material change"}</strong>
    <p>{item.fields.map(field => field.replaceAll("_", " ")).join(", ")}</p><small><Timestamp at={item.acceptedAt}/></small>
  </li>)}</ul>;
}

function useAssetResearch(id: string) {
  const [job, setJob] = useState<Research | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const verified = useRef("");
  const url = "/api/research/asset-profile-generation?" + new URLSearchParams({ id });
  const active = job?.status === "queued" || job?.status === "running";

  useEffect(() => {
    if (sending) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function status() {
      try {
        const headers = verified.current ? { Authorization: "Bearer " + verified.current } : undefined;
        const response = await fetch(url, { headers, signal: controller.signal });
        if (!response.ok) throw new Error("Research status unavailable");
        const state: Research = await response.json();
        if (controller.signal.aborted) return;
        setJob(state);
        if (state.status === "queued" || state.status === "running") timer = window.setTimeout(status, 5000);
      } catch {
        if (!controller.signal.aborted && active) timer = window.setTimeout(status, 10_000);
      }
    }
    if (active) timer = window.setTimeout(status, 5000);
    else void status();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [active, sending, url]);

  async function request(token: string, start: boolean) {
    setSending(true);
    setError("");
    try {
      const headers = token ? { Authorization: "Bearer " + token } : undefined;
      const response = await fetch(url, { method: start ? "POST" : "GET", headers });
      if (response.status === 401) {
        verified.current = "";
        setError("Research verification failed.");
        return;
      }
      if (!response.ok) throw new Error("Research request failed");
      verified.current = token;
      setJob(await response.json());
    } catch {
      setError("The research request could not be completed.");
    } finally {
      setSending(false);
    }
  }

  return { job, error, sending, request };
}

const jobMessages: Partial<Record<Research["status"], string>> = {
  queued: "Research queued.", running: "Collecting evidence…", failed: "Research stopped before a draft was ready.",
};
const jobReasons: Partial<Record<NonNullable<Research["reason"]>, string>> = {
  daily_limit: "The daily research limit has been reached.", queue_full: "The research queue is full.",
  no_new_evidence: "Sources returned no new observations.", provider_cooldown: "The source is cooling down after a recent request.",
};

function ResearchControl({ generation, showingDraft, onShowDraft }: {
  generation: ReturnType<typeof useAssetResearch>; showingDraft: boolean; onShowDraft: (show: boolean) => void;
}) {
  const [token, setToken] = useState("");
  const { job, error, sending, request } = generation;
  if (!job || job.status === "unavailable" || job.status === "published") return null;
  const canRead = job.authorization === "token" && job.status === "draft_ready" && !job.draft;
  return <div className="profile-generation">
    {job.reason && jobReasons[job.reason] ? <p role="status">{jobReasons[job.reason]}</p> :
      jobMessages[job.status] && <p role="status">{jobMessages[job.status]}</p>}
    {error && <p role="alert">{error}</p>}
    {(job.canStart || canRead) && <form onSubmit={event => {
      event.preventDefault();
      void request(token.trim(), job.canStart);
      setToken("");
    }}>
      {job.authorization === "token" && <label>Research verification token
        <input type="password" autoComplete="off" required value={token} onChange={event => setToken(event.target.value)}/>
      </label>}
      <button type="submit" className="glass-control" disabled={sending}>
        {sending ? "Requesting…" : canRead ? "Open draft" : job.status === "failed" ? "Retry research" : "Generate profile"}
      </button>
    </form>}
    {job.draft && <button type="button" className="glass-control" onClick={() => onShowDraft(!showingDraft)}>
      {showingDraft ? "Show published profile" : "Show research draft"}
    </button>}
  </div>;
}

export function AssetProfile({ id }: { id: string }) {
  const [result, setResult] = useState<Result | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState<Section | "sources">("overview");
  const [showingDraft, setShowingDraft] = useState(false);
  const generation = useAssetResearch(id);
  const generatedAt = generation.job?.draft?.generatedAt;
  useEffect(() => {
    if (generatedAt !== undefined) {
      setShowingDraft(true);
      setActive("overview");
    }
  }, [generatedAt]);
  function selectDraft(show: boolean) {
    setShowingDraft(show);
    setActive("overview");
  }
  const controls = <ResearchControl generation={generation} showingDraft={showingDraft} onShowDraft={selectDraft}/>;
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/research/asset-profile?" + new URLSearchParams({ id }), { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error("Profile read failed"); return response.json(); })
      .then(data => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id]);
  const draft = showingDraft ? generation.job?.draft : null;
  const profile = draft ? { ...draft.profile, acceptedAt: draft.generatedAt, coverage: [], nextCursor: 0 } : result?.profile;
  if (!profile) return <>{controls}<div className="profile-content">
    {failed || result ? <p role="status">{failed || !result?.reason ? "The profile could not be loaded." : reasons[result.reason]}</p> :
      <RowSkeleton label="Loading asset profile" rows={3}/>}
  </div></>;
  const available = Object.keys(titles).filter(key => key === "sources" || key === "developments" ||
    profile.sections.some(section => section.id === key)) as (Section | "sources")[];
  const section = profile.sections.find(item => item.id === active);
  const coverage = profile.coverage.find(item => item.section === active);
  const sourceById = new Map(profile.evidence.map(item => [item.id, item]));
  return <>{controls}
    <div className="asset-profile-meta">
      <strong>{profile.identity.name}</strong> · {classifications[profile.classification]}
      <small>{networkNames[profile.identity.chain] ?? profile.identity.chain}{profile.identity.native && " · Native asset"}</small>
      {profile.identity.address && <code>{profile.identity.address}</code>}
      {draft && <div className="profile-draft" role="status">Generated draft · Evidence awaiting review</div>}
      <small>{draft ? "Generated" : "Accepted"} <Timestamp at={profile.acceptedAt}/></small>
    </div>
    <nav className="profile-nav" aria-label="Asset profile sections">
      {available.map(key => <button type="button" className="glass-control" key={key} aria-pressed={key === active}
        onClick={() => setActive(key)}>{titles[key]}</button>)}
    </nav>
    <section className="profile-content asset-profile-content" aria-label={titles[active]}>
      {coverage && <p className="profile-note">{coverage.state === "stale" ? "Stale evidence" :
        coverage.state === "partial" ? "Partial coverage" : coverage.state === "unavailable" ? "Coverage unavailable" :
          coverage.state === "not_applicable" ? "Not applicable" : "Covered"}
      {coverage.throughAt !== null && <> · Through <Timestamp at={coverage.throughAt}/></>}
      {coverage.reason && coverageReasons[coverage.reason] && <> · {coverageReasons[coverage.reason]}</>}</p>}
      {active === "sources" ? <ul className="profile-claims">
        {profile.evidence.map(item => <li key={item.id}><SourceLink item={item}/>
          <p>{item.locator}</p>
          <small>{item.finality && <>Finalized {item.blockOrSlot} · </>}
            {item.observedAt !== null && <>Observed <Timestamp at={item.observedAt}/> · </>}
            {item.publishedAt !== null && <>Published <Timestamp at={item.publishedAt}/> · </>}
            Retrieved <Timestamp at={item.retrievedAt}/></small></li>)}
      </ul> : <ul className="profile-claims">
        {section?.claims.map(claim => <li key={claim.id}>
          <strong>{claim.label}</strong> <small className="profile-note">· {statusText[claim.status]}</small>
          <ClaimValue claim={claim}/>
          {claim.scope && <p className="profile-note">{claim.scope}</p>}
          {claim.periodEndAt !== null && <small>{claim.periodStartAt !== null && <><Timestamp at={claim.periodStartAt}/> to </>}
            <Timestamp at={claim.periodEndAt}/></small>}
          {claim.qualifiers.map(qualifier => <p className="profile-note" key={qualifier}>{qualifier}</p>)}
          {claim.evidenceIds.map(key => {
            const item = sourceById.get(key);
            return item && <small key={key}><SourceLink item={item}/></small>;
          })}
        </li>)}
      </ul>}
      {active === "developments" && !draft && <Developments key={id} id={id} cursor={profile.nextCursor}/>}
    </section>
  </>;
}

export function AssetProfileDialog({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    heading.current?.focus({ preventScroll: true });
    return () => modal?.close();
  }, []);
  return <dialog ref={dialog} className="company-profile" aria-labelledby="asset-profile-heading"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="profile-shell">
      <header className="profile-header">
        <div><h2 id="asset-profile-heading" ref={heading} tabIndex={-1}>{name}</h2></div>
        <button type="button" className="glass-control" onClick={onClose}>Close</button>
      </header>
      <AssetProfile key={id} id={id}/>
    </div>
  </dialog>;
}

export function InlineAssetProfile({ id }: { id: string }) {
  const [opened, setOpened] = useState(false);
  return <details className="asset-profile-inline" onToggle={event => setOpened(event.currentTarget.open)}>
    <summary>Asset profile</summary>
    {opened && <AssetProfile id={id}/>}
  </details>;
}
