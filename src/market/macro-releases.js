import { queryEconomicFacts } from "./macro-facts.js";
import { queryOfficialWire } from "./wire.js";

const day = 86_400_000;
const horizon = 65 * day;
const eastern = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const beaSchedule = "https://www.bea.gov/news/schedule";
const blsSchedule = "https://www.bls.gov/schedule/news_release";
const fedSchedule = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";
const fedCalendar = "https://www.federalreserve.gov/newsevents/calendar.htm";

async function read(url, format = "text") {
  const response = await fetch(url, { signal: AbortSignal.timeout(4500) });
  if (!response.ok) throw new Error("Calendar HTTP " + response.status);
  return response[format]();
}

function utcTime(day, time, zone = "America/New_York") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d\d:\d\d:\d\d$/.test(time)) return null;
  const wall = day + "T" + time;
  const utc = Date.parse(wall + "Z");
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 19) !== wall) return null;
  if (zone === "UTC") return utc;
  const offset = epoch => {
    const parts = Object.fromEntries(eastern.formatToParts(epoch).map(({ type, value }) => [type, value]));
    return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`) - epoch;
  };
  const result = utc - offset(utc);
  return result + offset(result) === utc ? result : null;
}

function event(kind, title, date, time, zone, source, sourceUrl, referencePeriod = null, tentative = false) {
  const at = time ? utcTime(date, time, zone) : null;
  if (time && at === null) return null;
  return { id: `${kind}:${date}`, kind, title, date, scheduledAt: at, referencePeriod,
    source, sourceUrl, tentative };
}

export function parseReleaseCalendar(ics, publisher) {
  if (!ics.trimStart().startsWith("BEGIN:VCALENDAR")) throw new Error("Invalid publisher calendar");
  const entries = ics.replace(/\r?\n[ \t]/g, "").split(/BEGIN:VEVENT\r?\n/).slice(1);
  return entries.flatMap(entry => {
    const block = entry.split(/\r?\nEND:VEVENT/, 1)[0];
    if (/^STATUS:CANCELLED\s*$/mi.test(block)) return [];
    const title = /^SUMMARY[^:\r\n]*:(.+)/mi.exec(block)?.[1]?.replace(/\\([,;\\])/g, "$1").trim();
    const start = /^DTSTART([^:\r\n]*):(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)\s*$/mi.exec(block);
    if (!title || !start) return [];
    const [, params, year, month, day, hour, minute, second, utc] = start;
    if (!utc && !/TZID=(?:America\/New_York|US-Eastern|US\/Eastern|Eastern Standard Time)(?:;|$)/i.test(params)) return [];
    const date = `${year}-${month}-${day}`;
    const time = `${hour}:${minute}:${second}`;
    let kind;
    let label;
    let referencePeriod = null;
    if (publisher === "bea") {
      if (/^Personal Income and Outlays\b/i.test(title)) {
        kind = "pce";
        label = "PCE inflation";
        referencePeriod = /, (\w+ \d{4})$/.exec(title)?.[1] ?? null;
      } else if (/^(?:GDP|Gross Domestic Product)\b.*(?:Advance|Second|Third|Updated) Estimate/i.test(title)) {
        kind = "gdp";
        const estimate = /(Advance|Second|Third|Updated) Estimate/i.exec(title)[1].toLowerCase();
        label = `GDP · ${estimate} estimate`;
        referencePeriod = /(\d(?:st|nd|rd|th) Quarter(?: and Year)? \d{4})/i.exec(title)?.[1] ?? null;
      }
    } else if (/^(?:Consumer Price Index|Employment Situation)\b/i.test(title)) {
      kind = title.startsWith("Consumer") ? "cpi" : "jobs";
      label = kind === "cpi" ? "Consumer price index" : "U.S. jobs report";
      referencePeriod = /\b([A-Za-z]+ \d{4})$/.exec(title)?.[1] ?? null;
    }
    if (!kind) return [];
    const release = event(kind, label, date, time, utc ? "UTC" : "America/New_York",
      publisher === "bea" ? "BEA" : "BLS", publisher === "bea" ? beaSchedule : blsSchedule, referencePeriod);
    return release ? [release] : [];
  });
}

// December 2026 snapshot of the BLS 2027 schedules, used only without a usable calendar feed.
const blsPublishedSchedule = [
  { kind: "jobs", title: "U.S. jobs report", path: "/empsit.htm", dates: [8, 5, 5, 2, 7, 4, 2, 6, 3, 8, 5, 3] },
  { kind: "cpi", title: "Consumer price index", path: "/cpi.htm", dates: [13, 11, 10, 13, 12, 10, 14, 11, 14, 14, 10, 10] },
];
const periodName = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
const publishedBlsDates = blsPublishedSchedule.flatMap(({ kind, title, path, dates }) => dates.map((day, month) =>
  event(kind, title, new Date(Date.UTC(2027, month, day)).toISOString().slice(0, 10),
    "08:30:00", "America/New_York", "BLS", blsSchedule + path, periodName.format(Date.UTC(2027, month - 1, 1)))));

const monthNumbers = Object.fromEntries(Array.from({ length: 12 }, (_, month) =>
  [new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(Date.UTC(2000, month, 1)),
    String(month + 1).padStart(2, "0")]));

export function parseFedMeetings(html) {
  const yearSections = html.split(/(\d{4}) FOMC Meetings<\/a>/);
  const meetings = [];
  for (let index = 1; index < yearSections.length; index += 2) {
    const year = yearSections[index];
    for (const [, monthText, endingDay] of yearSections[index + 1].matchAll(
      /class="fomc-meeting__month[^"]*"><strong>([^<]+)<\/strong><\/div>\s*<div class="fomc-meeting__date[^"]*">(?:\d{1,2}[-–])?(\d{1,2})\*?<\/div>/g)) {
      const month = monthNumbers[monthText.split("/").at(-1).trim()];
      if (!month) continue;
      const date = `${year}-${month}-${endingDay.padStart(2, "0")}`;
      if (utcTime(date, "00:00:00", "UTC") !== null) {
        meetings.push(event("fomc", "FOMC decision", date, null, null, "Federal Reserve", fedSchedule, null, true));
      }
    }
  }
  return meetings;
}

export function parseFedCalendar(data) {
  if (!Array.isArray(data.events)) throw new Error("Invalid Federal Reserve calendar");
  return data.events.flatMap(item => {
    if (item.type !== "FOMC" || !["FOMC Meeting", "FOMC Minutes"].includes(item.title) ||
        !/^\d{1,2}$/.test(item.days ?? "")) return [];
    const match = /^(\d{1,2}):(\d{2}) ([ap])\.m\.$/i.exec(item.time ?? "");
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 12) return [];
    const hour = Number(match[1]) % 12 + (match[3].toLowerCase() === "p" ? 12 : 0);
    const date = `${item.month}-${item.days.padStart(2, "0")}`;
    const minutes = item.title === "FOMC Minutes";
    const release = event(minutes ? "fomc-minutes" : "fomc", minutes ? "FOMC minutes" : "FOMC decision",
      date, `${String(hour).padStart(2, "0")}:${match[2]}:00`, "America/New_York", "Federal Reserve", fedCalendar);
    return release ? [release] : [];
  });
}

export async function queryMacroReleases(previous, now = Date.now(), readWire = queryOfficialWire) {
  const [bls, bea, fed, meetings, facts] = await Promise.allSettled([
    read(blsSchedule + "/bls.ics").then(ics => parseReleaseCalendar(ics, "bls")),
    read(beaSchedule + "/ics/online-calendar-subscription.ics").then(ics => parseReleaseCalendar(ics, "bea")),
    read("https://www.federalreserve.gov/json/calendar.json", "json").then(parseFedCalendar),
    read(fedSchedule).then(parseFedMeetings),
    queryEconomicFacts(previous?.facts, now, readWire),
  ]);
  const sortTime = release => release.scheduledAt ?? utcTime(release.date, "23:59:59");
  const upcoming = new Map();
  function add(releases) {
    for (const release of releases) {
      const time = sortTime(release);
      if (time >= now && time <= now + horizon) upcoming.set(release.id, release);
    }
  }
  const cached = source => previous?.upcoming.filter(release => release.source === source) ?? [];
  const upcomingFrom = result => result.status === "fulfilled" && result.value.some(release => sortTime(release) >= now);
  const blsFresh = upcomingFrom(bls);
  const beaFresh = upcomingFrom(bea);
  const fedFresh = upcomingFrom(fed) || upcomingFrom(meetings);
  add(blsFresh ? bls.value : [...publishedBlsDates, ...cached("BLS")]);
  add(beaFresh ? bea.value : cached("BEA"));
  if (!fedFresh) add(cached("Federal Reserve"));
  if (meetings.status === "fulfilled") add(meetings.value);
  if (fed.status === "fulfilled") add(fed.value);
  const sources = [
    { id: "bls", state: blsFresh ? "available" : [...upcoming.values()].some(item => item.source === "BLS") ? "partial" : "unavailable" },
    { id: "bea", state: beaFresh ? "available" : "unavailable" },
    { id: "fed", state: fedFresh ? "available" : "unavailable" },
  ];
  const events = [...upcoming.values()].sort((a, b) => sortTime(a) - sortTime(b)).slice(0, 24);
  return { state: !events.length ? "unavailable" : sources.every(item => item.state === "available") ? "available" : "partial",
    retrievedAt: now, sources, upcoming: events, facts: facts.status === "fulfilled" ? facts.value : [] };
}
