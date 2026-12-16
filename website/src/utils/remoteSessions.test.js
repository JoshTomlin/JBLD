import { mergeRemoteSessions, mergeRemoteSolve } from "./remoteSessions";
import { getSessionChanges } from "./sessionChanges";

const moved = {
  id: "1", date: 120, updatedAt: 200, time_solve: 12, DNF: false,
  result_penalty: 2, unpenalized_time: 10, recordingContext: { attemptId: "recorded" },
  move_timeline: [{ index: 1, notation: "U" }], comm_stats: [{ phase: "corner" }],
};

it("merges an incomplete server page without deleting older history or moving solves back", () => {
  const history = Array.from({ length: 65 }, (_, i) => ({ id: String(i + 2), date: i }));
  const local = [
    { id: "a", name: "Archived", archived: true, tags: ["tag"], solves: history },
    { id: 2, name: "Active", solves: [moved] },
  ];
  const oldCopy = { id: 1, date: 130, time_solve: 10, move_timeline: [], comm_stats: [] };
  const remote = [
    { id: "a", name: "Old name", updatedAt: 300, solves: [...history.slice(-49), oldCopy] },
    { id: "2", solves: [{ id: 67, date: 110 }] },
  ];
  const merged = mergeRemoteSessions(local, remote, { server: true });
  expect(merged).toHaveLength(2);
  expect(merged[0]).toBe(local[0]);
  expect(merged[1].solves).toEqual([{ id: 67, date: 110 }, moved]);
  const changes = getSessionChanges({ sessions: local }, merged);
  expect(changes.deletedSolveIds).toEqual([]);
  expect(changes.solves).toEqual([{ sessionId: "2", solve: { id: 67, date: 110 } }]);
});

it("preserves local annotations on cloud sync while importing newer cloud edits and names", () => {
  const failed = { id: "fail", date: 5, DNF: true, dnf_confirmation: { move: 1 }, dnf_reason: "Wrong Exec" };
  const local = [{ id: "a", tags: ["training"], name: "Old", updatedAt: 20,
    solves: [failed, { id: "old", date: 6, DNF: false }, moved] }];
  const remote = [{ id: "a", name: "New", updatedAt: 30, solves: [
    { id: "fail", date: 5, updatedAt: 5, DNF: false },
    { id: "old", date: 6, updatedAt: 21, DNF: true },
    { id: "1", date: 120, updatedAt: 201, time_solve: 10, move_timeline: [] },
  ] }];
  const [session] = mergeRemoteSessions(local, remote);
  expect(session).toMatchObject({ name: "New", tags: ["training"] });
  expect(session.solves).toEqual([failed, remote[0].solves[1], moved]);
  expect(mergeRemoteSessions([session], remote)[0]).toBe(session);
});

it("refuses an unrelated or incompatible timeline and retains existing comms", () => {
  const wrong = { id: 1, move_timeline: [{ notation: "F" }, { notation: "F'" }] };
  expect(mergeRemoteSolve(moved, wrong)).toBe(moved);
  expect(mergeRemoteSolve(moved, { ...wrong, id: "different" })).toBe(moved);
  expect(mergeRemoteSolve(moved, { id: 1, comm_stats: [] })).toBe(moved);
});
