import { allSessionSolves, firstSolveName, lastSessionFinish, needsNewSession, sessionMinutes, sessionName } from "./solveSessions";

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
