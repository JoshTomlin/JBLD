import { sessionActivity } from "./sessionActivity";
import { formatSydneyClock, formatSydneyDay } from "./sydneyTime";

const minute = 60000;
const start = Date.parse("2026-12-20T21:00:00Z"); // Monday 08:00 in Sydney
const at = (minutes) => start + minutes * minute;

it("orders Sydney days newest first, preserving chronological attempts, ties and undated rows", () => {
  const earlier = { date: "2026-12-20T12:59:00Z" };
  const first = { date: new Date("2026-12-20T13:00:00Z") };
  const second = { date: first.date.getTime() };
  const last = { date: start, time_solve: 120 };
  const unknown = { updatedAt: start };
  const invalid = { date: "invalid" };
  const solves = Object.freeze([last, unknown, first, earlier, invalid, second]);
  const { groups } = sessionActivity(solves);
  expect(groups.map((g) => g.day)).toEqual(["2026-12-21", "2026-12-20", ""]);
  expect(groups[0]).toMatchObject({ start: second.date, end: start, split: false, solves: [first, second, last] });
  expect(groups[0].solves[0]).toBe(first);
  expect(groups[1].solves).toEqual([earlier]);
  expect(groups[2]).toMatchObject({ start: null, end: null, solves: [unknown, invalid], split: false });
  expect(sessionActivity([])).toEqual({ groups: [], hasBreaks: false });
});

it("caches each threshold, splits at the exact gap and flags every block of a split day", () => {
  const solves = [0, 30, 90, 210].map((minutes) => ({ date: at(minutes) }));
  const daily = sessionActivity(solves);
  expect(daily.hasBreaks).toBe(true);
  expect(daily.groups).toHaveLength(1);
  expect(daily.groups[0].split).toBe(false);
  for (const [threshold, lengths] of [[30, [1, 1, 1, 1]], [60, [1, 1, 2]], [120, [1, 3]]]) {
    const view = sessionActivity(solves, threshold);
    expect(view.groups.map((group) => group.solves.length)).toEqual(lengths);
    expect(view.groups[0].start).toBe(at(210));
    expect(view.groups.every((group) => group.split)).toBe(true);
    expect(new Set(view.groups.map((group) => group.key)).size).toBe(lengths.length);
    expect(sessionActivity(solves, threshold)).toBe(view);
  }
  expect(sessionActivity(solves, 0)).toBe(daily);
  expect(sessionActivity([...solves])).not.toBe(daily);
});

it("counts idle time after the recorded finish, including a long DNF", () => {
  const long = {
    date: start, DNF: true, time_solve: 60,
    recordingContext: { finishedAt: at(60), stoppedAt: at(61) },
  };
  expect(sessionActivity([long, { date: at(90) - 1 }], 30).hasBreaks).toBe(false);
  expect(sessionActivity([long, { date: at(90) }], 30).groups).toHaveLength(2);
  const hourly = sessionActivity([long, { date: at(90) }], 60);
  expect(hourly.hasBreaks).toBe(true);
  expect(hourly.groups).toHaveLength(1);
  expect(hourly.groups[0].split).toBe(false);
});

it.each([
  { time_solve: "92", result_penalty: "2" },
  { unpenalized_time: 90, time_solve: 92 },
  { time_solve: 90, DNF: true, recordingContext: { finishedAt: start - 1 } },
  { recordingContext: { stoppedAt: at(1.5) } },
])("uses actual solve duration before an idle gap for %j", (record) => {
  const first = { ...record, date: start };
  expect(sessionActivity([first, { date: at(31.5) - 1 }]).hasBreaks).toBe(false);
  expect(sessionActivity([first, { date: at(31.5) }]).hasBreaks).toBe(true);
});

it("splits on Sydney midnight without counting the overnight break as an idle gap", () => {
  const { groups, hasBreaks } = sessionActivity([
    { date: "2026-06-30T11:00:00Z" }, { date: "2026-06-30T14:00:00Z" },
  ], 30);
  expect(groups.map((g) => g.day)).toEqual(["2026-07-01", "2026-06-30"]);
  expect(groups.every((g) => !g.split)).toBe(true);
  expect(hasBreaks).toBe(false);
});

it("measures elapsed time across both Sydney daylight saving transitions", () => {
  const spring = ["2026-10-03T15:55:00Z", "2026-10-03T16:05:00Z"];
  const autumn = ["2026-04-04T15:30:00Z", "2026-04-04T16:30:00Z"];
  expect(spring.map(formatSydneyClock)).toEqual(["01:55", "03:05"]);
  expect(sessionActivity(spring.map((date) => ({ date })), 60).hasBreaks).toBe(false);
  expect(autumn.map(formatSydneyClock)).toEqual(["02:30", "02:30"]);
  const { groups } = sessionActivity(autumn.map((date) => ({ date })), 60);
  expect(groups).toHaveLength(2);
  expect(groups[0].key).not.toBe(groups[1].key);
});

it("shows the year only for other Sydney years, even before midnight UTC", () => {
  jest.useFakeTimers("modern");
  try {
    jest.setSystemTime(start);
    expect(formatSydneyDay(start)).toBe("Mon 21 Dec");
    jest.setSystemTime(Date.parse("2026-12-31T13:00:00Z"));
    expect(formatSydneyClock(Date.now())).toBe("00:00");
    expect(formatSydneyDay(Date.now())).toBe("Fri 1 Jan");
    expect(formatSydneyDay(start)).toBe("Mon 21 Dec 2026");
  } finally {
    jest.useRealTimers();
  }
  for (const invalid of [null, undefined, "", false, "invalid", new Date(NaN)]) {
    expect(formatSydneyDay(invalid)).toBe("--");
    expect(formatSydneyClock(invalid)).toBe("--");
  }
});
