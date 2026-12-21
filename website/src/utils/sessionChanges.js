// The UI treats solve records as immutable. Persist only changed records, and
// never infer that a solve was deleted because a startup summary omitted it.
export function getSessionChanges(previous, sessions, activeSessionId) {
  const oldSessions = new Map((previous?.sessions || []).map((session) => [String(session.id), session]));
  const changes = { sessions: [], solves: [], deletedSessionIds: [], deletedSolveIds: [] };
  if (activeSessionId !== previous?.activeSessionId) changes.activeSessionId = activeSessionId;

  for (const session of sessions) {
    const sessionId = String(session.id);
    const old = oldSessions.get(sessionId);
    oldSessions.delete(sessionId);
    if (old === session) continue;
    const { solves, solveCount, incomplete, latestSolveDate, latestSolveFinish, ...metadata } = session;
    changes.sessions.push(metadata);
    if (solves === old?.solves) continue;
    const oldSolves = new Map((old?.solves || []).map((solve) => [String(solve.id), solve]));
    for (const solve of solves || []) {
      const id = String(solve.id);
      if (oldSolves.get(id) !== solve) changes.solves.push({ sessionId, solve });
      oldSolves.delete(id);
    }
    changes.deletedSolveIds.push(...oldSolves.keys());
  }
  changes.deletedSessionIds = [...oldSessions.keys()];
  // Moving a solve between sessions changes its foreign key in place.
  if (changes.deletedSolveIds.length && changes.solves.length) {
    const retained = new Set(changes.solves.map(({ solve }) => String(solve.id)));
    changes.deletedSolveIds = changes.deletedSolveIds.filter((id) => !retained.has(id));
  }
  return changes;
}

// Overlay pending operations on the actual database history, including writes
// made while IndexedDB was opening. Replaying a committed operation is safe.
export function applySessionChanges(dataset, pending) {
  if (!pending.length) return dataset;
  let { activeSessionId } = dataset;
  const sessions = new Map(dataset.sessions.map((session) => [String(session.id), { ...session, solves: [] }]));
  const solves = new Map();
  for (const session of dataset.sessions) {
    for (const solve of session.solves) solves.set(String(solve.id), { sessionId: String(session.id), solve });
  }
  for (const change of pending) {
    for (const id of change.deletedSolveIds) solves.delete(id);
    for (const session of change.sessions) sessions.set(String(session.id), { ...session, solves: [] });
    for (const item of change.solves) solves.set(String(item.solve.id), item);
    for (const { id, sessionId } of change.movedSolves || []) {
      // A recovery preview can omit recordings. Never synthesize a solve
      // from an ID or mutate an earlier journal entry during replay.
      const item = solves.get(id);
      if (item && sessions.has(sessionId)) solves.set(id, { sessionId, solve: item.solve });
    }
    for (const id of change.deletedSessionIds) {
      sessions.delete(id);
      for (const [key, item] of solves) if (item.sessionId === id) solves.delete(key);
    }
    if (change.activeSessionId !== undefined) activeSessionId = change.activeSessionId;
  }
  for (const { sessionId, solve } of solves.values()) {
    const session = sessions.get(sessionId);
    if (session) session.solves.push(solve);
  }
  for (const session of sessions.values()) session.solves.sort((a, b) => a.date - b.date);
  return { sessions: [...sessions.values()], activeSessionId };
}
