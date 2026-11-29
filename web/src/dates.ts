// Ledger purchase dates, trip dates and stay dates are civil dates. Some
// clients encode a purchase date in the first ten characters of a timestamp.
export const recordedDay = (value: string) => value.slice(0, 10);

export function civilDateText(day: string, options: Intl.DateTimeFormatOptions) {
  const date = new Date(day + "T00:00:00Z");
  return Number.isFinite(+date) ? date.toLocaleDateString(undefined, { ...options, timeZone: "UTC" }) : day;
}

function localDate(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  // setFullYear also handles years 0001–0099 without mapping them to the 1900s.
  const result = new Date(0);
  result.setFullYear(year, month - 1, date);
  result.setHours(0, 0, 0, 0);
  return result;
}

export function localDay(date: Date) {
  if (!Number.isFinite(+date)) return "";
  return [String(date.getFullYear()).padStart(4, "0"), String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")].join("-");
}

export function shiftDay(day: string, days: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function historyBounds(from: string, through: string) {
  return {
    ...(from && { since: localDate(from).toISOString() }),
    ...(through && through !== "9999-12-31" && { until: localDate(shiftDay(through, 1)).toISOString() }),
  };
}

export function activityDayLabel(day: string, now: Date) {
  const today = localDay(now);
  if (day === today) return "Today";
  if (day === shiftDay(today, -1)) return "Yesterday";
  return civilDateText(day, { weekday: "long", month: "short", day: "numeric", year: "numeric" });
}

export function instantText(stamp: string, options: Intl.DateTimeFormatOptions = {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
}) {
  const date = new Date(stamp);
  return Number.isFinite(+date) ? date.toLocaleString(undefined, options) : stamp;
}
