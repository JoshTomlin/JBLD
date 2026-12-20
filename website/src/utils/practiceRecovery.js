// Match the IDs assigned by writePracticeSolves when importing legacy records.
const idOf = (solve, index) => String(solve.id || `practice-${solve.date || 0}-${index}`);
const byId = (solves) => new Map(solves.map((solve, index) => [idOf(solve, index), solve]));

// Each edit replaces its solve object. Keep pending edits until the database
// confirms the newest snapshot, even when an earlier save is still in flight.
export function getPracticeRecovery(previousSolves, nextSolves, pending, { hydrated, replaceAll } = {}) {
  if (replaceAll || pending?.complete || (hydrated && !previousSolves.length)) {
    return { complete: true, solves: nextSolves };
  }

  const previous = byId(previousSolves);
  const changes = byId(pending?.solves || []);
  const deletedIds = new Set((pending?.deletedIds || []).map(String));
  nextSolves.forEach((solve, index) => {
    const id = idOf(solve, index);
    if (previous.get(id) !== solve) {
      changes.set(id, solve);
      deletedIds.delete(id);
    }
    previous.delete(id);
  });

  // Before hydration only appends are allowed. The preview may omit most of
  // the database, so an absent row is never a deletion at that point.
  if (hydrated) {
    for (const id of previous.keys()) {
      changes.delete(id);
      deletedIds.add(id);
    }
  }
  return { complete: false, solves: [...changes.values()], deletedIds: [...deletedIds] };
}

export function applyPracticeRecovery(baseSolves, recovery) {
  const base = Array.isArray(baseSolves) ? baseSolves : [];
  if (!Array.isArray(recovery?.solves)) return base;
  if (recovery.complete) return recovery.solves;

  const merged = byId(base);
  for (const id of recovery.deletedIds || []) merged.delete(String(id));
  recovery.solves.forEach((solve, index) => merged.set(idOf(solve, index), solve));
  return [...merged.values()];
}
