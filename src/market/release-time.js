const eastern = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function easternTimestamp(day, time, zone = "America/New_York") {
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
