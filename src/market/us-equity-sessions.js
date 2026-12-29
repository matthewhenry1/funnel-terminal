// Published regular-session schedules for the exchanges in the watchlist.
// https://www.nyse.com/trade/hours-calendars
// https://www.nasdaq.com/market-activity/stock-market-holiday-schedule
const holidays = {
  2026: "01-01 01-19 02-16 04-03 05-25 06-19 07-03 09-07 11-26 12-25",
  2027: "01-01 01-18 02-15 03-26 05-31 06-18 07-05 09-06 11-25 12-24",
  2028: "01-17 02-21 04-14 05-29 06-19 07-04 09-04 11-23 12-25",
};
const earlyCloses = { 2026: ["11-27", "12-24"], 2027: ["11-26"], 2028: ["07-03", "11-24"] };
const day = 86_400_000;

export function equityCalendarCovers(date) {
  return Object.hasOwn(holidays, date.slice(0, 4));
}

export function equitySessionCloseTime(iso) {
  const date = new Date(iso);
  const year = date.getUTCFullYear();
  const monthDay = iso.slice(5);
  if (!equityCalendarCovers(iso) || date.getUTCDay() === 0 || date.getUTCDay() === 6 ||
      holidays[year].split(" ").includes(monthDay)) return null;
  return earlyCloses[year].includes(monthDay) ? "13:00" : "16:00";
}

// The default buffer gives the provider time to publish late-arriving trades.
export function completedEquitySessions(today, easternTime, bufferMinutes = 15) {
  const sessions = [];
  for (let cursor = Date.parse(today); sessions.length < 2; cursor -= day) {
    const iso = new Date(cursor).toISOString().slice(0, 10);
    if (!holidays[iso.slice(0, 4)]) return [];
    const close = equitySessionCloseTime(iso);
    if (!close) continue;
    const readyAt = close.slice(0, 3) + String(bufferMinutes).padStart(2, "0");
    if (iso === today && easternTime < readyAt) continue;
    sessions.push(iso);
  }
  return sessions.reverse();
}
