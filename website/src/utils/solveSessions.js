import { finishTime } from "./sessionActivity";
import { formatSydneyDate, timestampMillis } from "./sydneyTime";

export function sessionMinutes(value) {
  return [0, 30, 60, 120].includes(value) ? value : 60;
}

export function sessionName(sessions, start) {
  const date = formatSydneyDate(start);
  const names = new Set(sessions.map((session) => session.name));
  if (!names.has(date)) return date;
  let number = 2;
  while (names.has(`${date} (${number})`)) number += 1;
  return `${date} (${number})`;
}

export function lastSessionFinish(session) {
  const latest = session.solves[session.solves.length - 1];
  const start = timestampMillis(latest?.recordingContext?.startedAt) ?? timestampMillis(latest?.date);
  if (start !== null) return finishTime(latest, start);
  // The compact startup preview still knows when the last attempt finished.
  return timestampMillis(session.latestSolveFinish ?? session.latestSolveDate);
}

export function needsNewSession(session, start, minutes) {
  const gap = sessionMinutes(minutes);
  const finish = lastSessionFinish(session);
  return gap > 0 && finish !== null && start - finish >= gap * 60000;
}

// Never rename a populated session or a custom name. An empty session
// created on a previous day should be dated when it is first used.
export function firstSolveName(session, sessions, start) {
  if (session.solves.length || session.solveCount || session.latestSolveDate) return session.name;
  const created = formatSydneyDate(session.createdAt);
  const prefix = created + " (";
  const numbered = session.name?.startsWith(prefix) && /^\d+\)$/.test(session.name.slice(prefix.length));
  const previousDate = created && created !== formatSydneyDate(start) && (session.name === created || numbered);
  if (previousDate || /^Session \d+$/.test(session.name)) return sessionName(sessions, start);
  return session.name;
}

const histories = new WeakMap();

// Keep the original solve references for details and edits. Sort only the combined
// list so opening all-time stats never changes individual session averages.
export function allSessionSolves(sessions) {
  if (!histories.has(sessions)) {
    const solves = sessions.flatMap((session) => session.solves);
    solves.sort((a, b) => (timestampMillis(a.date) ?? 0) - (timestampMillis(b.date) ?? 0));
    histories.set(sessions, solves);
  }
  return histories.get(sessions);
}
