import { formatSydneyDateKey, formatSydneyDateTime, formatSydneyIso } from "./sydneyTime";

it.each([
  ["2026-12-31T13:05:00.019Z", "2027-01-01", "1 Jan 2027, 00:05", "+11:00"],
  ["2026-06-30T14:05:00.019Z", "2026-07-01", "1 July 2026, 00:05", "+10:00"],
  ["2026-10-03T15:59:00.019Z", "2026-10-04", "4 Oct 2026, 01:59", "+10:00"],
  ["2026-10-03T16:00:00.019Z", "2026-10-04", "4 Oct 2026, 03:00", "+11:00"],
])("formats %s on the Sydney calendar and keeps the export instant", (instant, day, label, offset) => {
  expect(formatSydneyDateKey(instant)).toBe(day);
  expect(formatSydneyDateTime(Date.parse(instant), { includeYear: true })).toBe(label);
  expect(formatSydneyIso(new Date(instant))).toBe(day + "T" + label.slice(-5) + ":00.019" + offset);
});

it.each([null, undefined, "", "invalid"])("handles missing or invalid timestamps", (value) => {
  expect(formatSydneyDateTime(value)).toBe("--");
  expect(formatSydneyDateKey(value)).toBe("");
  expect(formatSydneyIso(value)).toBe("");
});
