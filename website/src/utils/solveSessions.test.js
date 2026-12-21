import { allSessionSolves, dateNumberedSessions, firstSolveName, lastSessionFinish, needsNewSession, sessionMinutes, sessionName } from "./solveSessions";

const date = Date.parse("2026-12-20T12:58:00Z");
const finish = date + 60000;
const hour = 3600000;

it("measures inactivity from the finish of a timed DNF, ignoring the time of an edit", () => {
  const session = { updatedAt: finish + hour, solves: [
    { date, DNF: true, time_solve: 1, recordingContext: { startedAt: date, finishedAt: finish, stoppedAt: finish + 1000 } },
  ] };
  expect(needsNewSession(session, finish + hour - 1)).toBe(false);
  expect(needsNewSession(session, finish + hour)).toBe(true);
  expect(needsNewSession(session, finish + hour, 120)).toBe(false);
  expect(needsNewSession(session, finish + hour / 2, 30)).toBe(true);
  expect(needsNewSession(session, finish + 48 * hour, 0)).toBe(false);
  expect(needsNewSession(session, date - 1)).toBe(false);
  expect(sessionMinutes(null)).toBe(60);
});

it("keeps midnight non-disruptive and excludes +2 from elapsed time on imports", () => {
  const session = { solves: [{ date, time_solve: 62, result_penalty: 2 }] };
  expect(lastSessionFinish(session)).toBe(finish);
  expect(needsNewSession(session, finish + 120000)).toBe(false);
  expect(needsNewSession(session, finish + hour)).toBe(true);
  expect(needsNewSession({ solves: [], latestSolveFinish: finish }, finish + hour)).toBe(true);
  expect(needsNewSession({ solves: [], createdAt: date }, finish + hour)).toBe(false);
});

it("uses Sydney time and unique names across archived, empty and occupied sessions", () => {
  const tomorrow = date + hour;
  const sessions = [{ name: "21 Dec 2026", archived: true }, { name: "21 Dec 2026 (2)" }];
  expect(sessionName([], date)).toBe("20 Dec 2026");
  expect(sessionName(sessions, tomorrow)).toBe("21 Dec 2026 (3)");
  const old = { createdAt: date, name: "20 Dec 2026 (2)", solves: [] };
  expect(firstSolveName(old, sessions, tomorrow)).toBe("21 Dec 2026 (3)");
  expect(firstSolveName({ ...old, name: "Session 1" }, sessions, tomorrow)).toBe("21 Dec 2026 (3)");
  expect(firstSolveName({ ...old, name: "Competition" }, sessions, tomorrow)).toBe("Competition");
  expect(firstSolveName({ ...old, solveCount: 1 }, sessions, tomorrow)).toBe(old.name);
  expect(firstSolveName({ ...old, solves: [{ date }] }, sessions, tomorrow)).toBe(old.name);
});

it("combines attempts by time even across archived sessions without changing their original order", () => {
  const first = { date }, second = { date: date + 5 }, third = { date: date + 6 };
  const sessions = [{ solves: [second] }, { solves: [first, third], archived: true }];
  const all = allSessionSolves(sessions);
  expect(all).toEqual([first, second, third]);
  expect(allSessionSolves(sessions)).toBe(all);
  expect(all[0]).toBe(first);
  expect(sessions[1].solves).toEqual([first, third]);
});

it("turns old numbered history into stable dated sessions, retaining IDs, metadata, and selection", () => {
  const first = { id: "1", date, time_solve: 60, DNF: true };
  const next = { id: "2", date: date + 120000, time_solve: 40 };
  const later = { id: "3", date: date + 2 * hour, time_solve: 30 };
  const evening = { id: "4", date: date + 10 * hour };
  const old = { id: "current", name: "Session 2", tags: ["test"], solves: [evening, first, later, next] };
  const custom = { id: "custom", name: "Competition", solves: [{ id: "5", date }] };
  const original = { sessions: [custom, old], activeSessionId: "current" };
  const { dataset, change } = dateNumberedSessions(original);
  expect(dataset.activeSessionId).toBe("current");
  expect(dataset.sessions[0]).toBe(custom);
  expect(dataset.sessions.slice(1)).toEqual([
    expect.objectContaining({ name: "20 Dec 2026", solves: [first, next], tags: old.tags }),
    expect.objectContaining({ name: "21 Dec 2026", solves: [later] }),
    expect.objectContaining({ name: "21 Dec 2026 (2)", solves: [evening], id: old.id }),
  ]);
  expect(change.movedSolves.map((row) => row.id)).toEqual(["1", "2", "3"]);
  expect(change.solves).toEqual([]);
  expect(change.deletedSolveIds).toEqual([]);
  expect(dateNumberedSessions(dataset).dataset).toBe(dataset);
  expect(dateNumberedSessions(original).dataset).toEqual(dataset);
  expect(old.solves).toEqual([evening, first, later, next]);
  expect(dateNumberedSessions(original, 0).dataset.sessions[1].solves).toHaveLength(4);
});

it("keeps name suffixes unique, covers archived and empty defaults, and leaves unknown dates alone", () => {
  const missing = { id: "none", name: "Session 9", solves: [{ id: "empty" }] };
  const source = [
    { id: "a", name: "Session 1", solves: [], createdAt: date },
    { id: "b", name: "Session 2", archived: true, solves: [{ id: "s", date: date + 100 }] },
    { id: "c", name: "20 Dec 2026", solves: [] },
    missing,
  ];
  const { dataset } = dateNumberedSessions({ sessions: source, activeSessionId: "a" });
  expect(dataset.sessions.find((s) => s.id === "a").name).toBe("20 Dec 2026 (2)");
  expect(dataset.sessions.find((s) => s.id === "b")).toMatchObject({ archived: true, name: "20 Dec 2026 (3)" });
  expect(dataset.sessions).toContain(missing);
});
