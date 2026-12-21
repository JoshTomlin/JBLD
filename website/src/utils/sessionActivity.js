import { readMeasurement } from "./solveAverages";
import { formatSydneyDateKey, timestampMillis } from "./sydneyTime";

const minute = 60000;
const activities = new WeakMap();

export function finishTime(solve, start) {
  const recording = solve.recordingContext;
  for (const value of [recording?.finishedAt, recording?.stoppedAt]) {
    const finish = timestampMillis(value);
    if (finish !== null && finish >= start) return finish;
  }
  // Imported attempts may have only a result. A +2 changes the score,
  // not the time spent solving. A timed DNF still counts as activity.
  const penalty = Number(solve.result_penalty) === 2 ? 2 : 0;
  const seconds = readMeasurement(solve.unpenalized_time)
    ?? Math.max(0, (readMeasurement(solve.time_solve) ?? 0) - penalty);
  return start + Math.round(seconds * 1000);
}

function indexActivity(solves) {
  const rows = solves.map((solve) => ({ solve, start: timestampMillis(solve.date) }));
  // Sort a copy for late arrivals. Undated rows come first here and last
  // when the groups are reversed for display. Keep ties in their input order.
  rows.sort((a, b) => a.start === b.start ? 0 : (a.start ?? -Infinity) - (b.start ?? -Infinity));
  let day;
  let finish;
  let hasBreaks = false;
  for (const row of rows) {
    row.day = formatSydneyDateKey(row.start);
    row.idle = row.day && row.day === day ? row.start - finish : 0;
    if (row.idle >= 30 * minute) hasBreaks = true;
    day = row.day;
    if (day) finish = finishTime(row.solve, row.start);
  }
  return { rows, hasBreaks, byGap: new Map() };
}

// Like historyView, cache only for the lifetime of the immutable input.
// Changing the break threshold reuses the chronological order and Sydney dates.
export function sessionActivity(solves, gapMinutes = 0) {
  if (!Array.isArray(solves)) return { groups: [], hasBreaks: false };
  let activity = activities.get(solves);
  if (!activity) {
    activity = indexActivity(solves);
    activities.set(solves, activity);
  }
  const gap = [30, 60, 120].includes(Number(gapMinutes)) ? Number(gapMinutes) * minute : 0;
  if (activity.byGap.has(gap)) return activity.byGap.get(gap);

  const groups = [];
  let group;
  for (const { solve, start, day, idle } of activity.rows) {
    const split = gap > 0 && idle >= gap;
    if (split) group.split = true;
    if (!group || group.day !== day || split) {
      group = { key: day ? `${day}:${start}` : "undated", day, start, end: start, solves: [], split };
      groups.push(group);
    }
    group.end = start;
    group.solves.push(solve);
  }
  const result = { groups: groups.reverse(), hasBreaks: activity.hasBreaks };
  activity.byGap.set(gap, result);
  return result;
}
