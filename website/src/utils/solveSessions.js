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

// Before dated sessions, every attempt stayed in "Session N" until the
// user started another one. Keep custom names and manual boundaries intact.
// A session loses its numbered name on conversion, so reopening or changing
// the timeout later cannot split it again.
export function dateNumberedSessions(dataset, minutes) {
  const { sessions, activeSessionId } = dataset;
  const existing = sessions.filter((session) => !/^Session \d+$/i.test(session.name));
  if (existing.length === sessions.length) return { dataset };

  const ids = new Set(sessions.map((session) => String(session.id)));
  const orderedSessions = [];
  const groups = [];
  const movedSolves = [];
  const startOf = (row) => timestampMillis(row.recordingContext?.startedAt) ?? timestampMillis(row.date);
  for (const session of sessions) {
    if (!/^Session \d+$/i.test(session.name)) {
      orderedSessions.push(session);
      continue;
    }
    const { solves, solveCount, incomplete, latestSolveDate, latestSolveFinish, ...meta } = session;
    const ordered = [...solves].sort((a, b) => (startOf(a) ?? 0) - (startOf(b) ?? 0));
    const parts = [[]];
    for (const solve of ordered) {
      const start = startOf(solve);
      if (start !== null && needsNewSession({ solves: parts[parts.length - 1] }, start, minutes)) {
        parts.push([]);
      }
      parts[parts.length - 1].push(solve);
    }
    for (const [index, rows] of parts.entries()) {
      const first = rows.find((row) => startOf(row) !== null);
      const createdAt = first ? startOf(first) : timestampMillis(latestSolveDate) ?? timestampMillis(meta.createdAt);
      if (createdAt === null) {
        orderedSessions.push(session);
        continue;
      }
      // Keep the original ID with the latest block, including any timer
      // already running. Derive older IDs reproducibly for backup validation.
      let id = session.id;
      if (index < parts.length - 1) {
        const base = String(id) + "-at-" + createdAt;
        id = base;
        let suffix = 2;
        while (ids.has(id)) id = base + "-" + suffix++;
        ids.add(id);
        for (const row of rows) movedSolves.push({ id: String(row.id), sessionId: id });
      }
      const group = { ...meta, id, createdAt, solves: rows };
      orderedSessions.push(group);
      groups.push(group);
    }
  }
  if (!groups.length) return { dataset };

  groups.sort((a, b) => a.createdAt - b.createdAt);
  for (const group of groups) {
    group.name = sessionName(existing, group.createdAt);
    existing.push(group);
  }
  const change = {
    sessions: groups.map(({ solves, ...meta }) => meta), movedSolves,
    solves: [], deletedSessionIds: [], deletedSolveIds: [],
  };
  return { dataset: { sessions: orderedSessions, activeSessionId }, change };
}
