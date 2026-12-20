import { applyPracticeRecovery, getPracticeRecovery } from "./practiceRecovery";

const history = Array.from({ length: 450 }, (_, index) => ({
  id: `attempt-${index}`, date: index + 1, recordingContext: { events: [{ move: "R" }] },
}));
const added = { id: "new", date: 500 };
const edited = { ...history[1], dnf_reason: "Memo" };
const ready = { hydrated: true };

it("only journals changed attempts and their deleted IDs across overlapping writes", () => {
  const first = [...history, added];
  const edit = { ...added, result_penalty: 2 };
  const next = [edited, ...history.slice(2), edit];
  const pending = getPracticeRecovery(history, first, null, ready);
  expect(pending).toEqual({ complete: false, solves: [added], deletedIds: [] });
  const cumulative = getPracticeRecovery(first, next, pending, ready);
  expect(cumulative.solves).toHaveLength(2);
  expect(cumulative.deletedIds).toEqual([history[0].id]);
  expect(pending.solves).toEqual([added]);
  const reopened = JSON.parse(JSON.stringify(cumulative));
  for (const persisted of [history, first, next]) {
    expect(applyPracticeRecovery(persisted, reopened)).toEqual(next);
  }
});

it("remembers removal of an in-flight append and cancels its deletion if restored", () => {
  const first = [...history, added];
  const pending = getPracticeRecovery(history, first, null, ready);
  const deleted = getPracticeRecovery(first, history, pending, ready);
  expect(deleted).toEqual({ complete: false, solves: [], deletedIds: [added.id] });
  expect(applyPracticeRecovery(first, deleted)).toEqual(history);
  expect(getPracticeRecovery(history, first, deleted, ready)).toEqual(pending);
});

it("uses a complete snapshot for an empty hydrated baseline, a replacement, or a pending replacement", () => {
  expect(getPracticeRecovery([], [added], null, ready)).toEqual({ complete: true, solves: [added] });
  const reset = getPracticeRecovery(history, [], null, { replaceAll: true });
  expect(reset).toEqual({ complete: true, solves: [] });
  expect(applyPracticeRecovery(history, reset)).toEqual([]);
  const early = getPracticeRecovery([], [added], reset, { hydrated: false });
  expect(applyPracticeRecovery(history, early)).toEqual([added]);
});

it("preserves unhydrated journal entries omitted from the preview", () => {
  const pending = { complete: false, solves: [edited], deletedIds: [history[0].id] };
  const preview = history.slice(-3);
  const early = getPracticeRecovery(preview, [added], pending, { hydrated: false });
  expect(early).toEqual({ complete: false, solves: [edited, added], deletedIds: [history[0].id] });
  expect(applyPracticeRecovery(history, early)).toEqual([edited, ...history.slice(2), added]);
});

it("merges a legacy partial snapshot including records without IDs, and respects complete snapshots", () => {
  const legacy = [{ date: 10 }, { date: 10 }, { id: 20, date: 20 }];
  const partial = { complete: false, solves: [...legacy, added] };
  expect(applyPracticeRecovery(legacy, partial)).toEqual(partial.solves);
  expect(applyPracticeRecovery(legacy, { complete: true, solves: [added] })).toEqual([added]);
  expect(applyPracticeRecovery(legacy, { complete: false, solves: [], deletedIds: ["20"] })).toEqual(legacy.slice(0, 2));
  expect(applyPracticeRecovery(legacy, null)).toBe(legacy);
});
