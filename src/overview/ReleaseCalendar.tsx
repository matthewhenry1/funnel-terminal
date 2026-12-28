import type { z } from "zod";
import type { releases } from "../mcp/contracts.js";

export type MacroReleases = z.infer<typeof releases>;

const date = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});
const month = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function scheduleTime(item: MacroReleases["upcoming"][number]) {
  return item.scheduledAt === null ? date.format(Date.parse(item.date)) + (item.tentative ? " · Tentative" : "") :
    eastern.format(item.scheduledAt) + " ET";
}

function factPeriod(item: MacroReleases["facts"][number]) {
  if (item.cadence === "daily") return "As of " + date.format(Date.parse(item.period));
  if (item.cadence === "quarterly") return "Q" + Math.ceil(Number(item.period.slice(5, 7)) / 3) + " " + item.period.slice(0, 4);
  return month.format(Date.parse(item.period));
}

export function ReleaseCalendar({ releases, onChart }: { releases: MacroReleases; onChart: (id: string) => void }) {
  const now = Date.now();
  const upcoming = releases.upcoming.filter(item => (item.scheduledAt ?? Date.parse(item.date + "T23:59:59-05:00")) >= now);
  const next = upcoming[0];
  const facts = [...new Map(releases.facts.toReversed().map(item => [item.id, item])).values()].reverse();
  if (!next && !facts.length) return <section className="release-calendar calendar-status" aria-label="Economic calendar">
    <h2>Economic calendar</h2><p className="muted">Schedule temporarily unavailable.</p>
  </section>;

  return <details className="release-calendar" aria-label="Economic calendar">
    <summary>
      <span><strong>Economic calendar</strong>
        {next && <small>{next.title}</small>}</span>
      {next && <time dateTime={next.scheduledAt === null ? next.date : new Date(next.scheduledAt).toISOString()}>{scheduleTime(next)}</time>}
    </summary>
    <div className="release-calendar-body">
      {releases.state !== "available" && <p className="muted">Partial schedule · Verify dates with the publisher.</p>}
      {upcoming.length > 0 && <ul aria-label="Upcoming U.S. releases">
        {upcoming.slice(0, 8).map(item => <li key={item.id}>
          <a target="_blank" rel="noopener noreferrer" href={item.sourceUrl}>{item.title}</a>
          <small>{scheduleTime(item)} · {item.source}{item.referencePeriod && " · " + item.referencePeriod}</small>
        </li>)}
      </ul>}
      {facts.length > 0 && <>
        <h3>Latest published readings</h3>
        <dl>{facts.map(item => {
          const prior = releases.facts.find(fact => fact.id === item.id && fact.revision && fact.period !== item.period);
          return <div key={item.id}>
            <dt><a target="_blank" rel="noopener noreferrer" href={item.sourceUrl}>{item.name}</a></dt>
            <dd>{number.format(item.value)}{item.upper !== undefined && "–" + number.format(item.upper)}
              {item.unit === "%" ? "%" : "k"}</dd>
            <small>{factPeriod(item)} · {item.source}{item.preliminary && " · Preliminary"}{item.retained && " · Last known"}
              {item.revision && " · Revised from " + number.format(item.revision.previous)}
              {prior && " · " + factPeriod(prior) + " revised from " + number.format(prior.revision!.previous) +
                " to " + number.format(prior.value)}</small>
          </div>;
        })}</dl>
      </>}
      <div className="release-charts" aria-label="Market charts">
        <button type="button" onClick={() => onChart("US2Y")}>US 2Y</button>
        <button type="button" onClick={() => onChart("US10Y")}>US 10Y</button>
        <button type="button" onClick={() => onChart("SPY")}>SPY</button>
      </div>
    </div>
  </details>;
}
