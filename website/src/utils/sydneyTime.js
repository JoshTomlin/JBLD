const locale = "en-AU";
const timeZone = "Australia/Sydney";
const clock = { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" };
const clockFormatter = new Intl.DateTimeFormat(locale, clock);
const dayFormatter = new Intl.DateTimeFormat(locale, {
  timeZone, weekday: "short", day: "numeric", month: "short", year: "numeric",
});
const shortDateTime = new Intl.DateTimeFormat(locale, { ...clock, day: "numeric", month: "short" });
const fullDateTime = new Intl.DateTimeFormat(locale, {
  ...clock, day: "numeric", month: "short", year: "numeric",
});
const calendar = { timeZone, year: "numeric", month: "2-digit", day: "2-digit" };
const dateKeyFormatter = new Intl.DateTimeFormat(locale, calendar);
const isoFormatter = new Intl.DateTimeFormat(locale, {
  ...calendar, ...clock, second: "2-digit", timeZoneName: "longOffset",
});

function asDate(value) {
  if (typeof value !== "string" && typeof value !== "number" && !(value instanceof Date)) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function parts(formatter, date) {
  return Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
}

export function timestampMillis(value) {
  return asDate(value)?.getTime() ?? null;
}

export function formatSydneyClock(value) {
  const date = asDate(value);
  return date ? clockFormatter.format(date) : "--";
}

export function formatSydneyDate(value) {
  const date = asDate(value);
  if (!date) return "";
  const { day, month, year } = parts(dayFormatter, date);
  return `${day} ${month} ${year}`;
}

export function formatSydneyDay(value) {
  const date = asDate(value);
  if (!date) return "--";
  const { weekday, day, month, year } = parts(dayFormatter, date);
  const currentYear = parts(dateKeyFormatter, new Date()).year;
  return `${weekday} ${day} ${month}${year === currentYear ? "" : " " + year}`;
}

export function formatSydneyDateTime(value, { includeYear = false } = {}) {
  const date = asDate(value);
  return date ? (includeYear ? fullDateTime : shortDateTime).format(date) : "--";
}

export function formatSydneyDateKey(value) {
  const date = asDate(value);
  if (!date) return "";
  const { year, month, day } = parts(dateKeyFormatter, date);
  return `${year}-${month}-${day}`;
}

// Keep a spreadsheet timestamp readable and reversible, even during the repeated autumn hour.
export function formatSydneyIso(value) {
  const date = asDate(value);
  if (!date) return "";
  const { year, month, day, hour, minute, second, timeZoneName } = parts(isoFormatter, date);
  const milliseconds = String(date.getUTCMilliseconds()).padStart(3, "0");
  const offset = timeZoneName.replace("GMT", "");
  return `${year}-${month}-${day}T${hour}:${minute}:${second}.${milliseconds}${offset}`;
}
