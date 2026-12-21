import { drillBackup, readSolveBackup } from "./solveBackup";

const sessions = [{ id: "main", name: "Base", solves: [{ id: "one", dnf_reason: "original note" }] }];
const read = (backup) => readSolveBackup({ text: async () => JSON.stringify({ sessions, ...backup }) });

it("restores drill history separately from a queue and retains retry progress", async () => {
  const caseRef = { id: "corner-ab", case_code: "AB", piece_type: "corner" };
  const attempts = [{ id: "first" }, { id: "second", mode: "trace" }];
  const drill = drillBackup(attempts, {
    currentIndex: 0, queue: [{ ...caseRef, alg: "stale" }], retryCount: 2, attemptRecords: [attempts[0]],
  });
  const restored = await read({ version: 4, drill });
  expect(restored.drill.attempts).toEqual(attempts);
  expect(restored.drill.progress).toMatchObject({ queue: [caseRef], retryCount: 2 });
  expect(restored.drill.progress).not.toHaveProperty("attemptRecords");
  expect(restored.sessions).toEqual(sessions);
});

it("keeps absent sections distinct from deliberately empty ones", async () => {
  for (const version of [1, 2, 3]) expect((await read({ version })).drill).toBeUndefined();
  const cleared = await read({ version: 4, drill: { version: 1, attempts: [], progress: null } });
  expect(cleared.drill).toEqual({ version: 1, attempts: [], progress: null });
});

it("rejects repeated IDs, missing rows and invalid cursors before restore", async () => {
  await expect(read({ format: "jbld-recovery-v1" })).rejects.toThrow(/offline inspection/);
  await expect(read({ sessions: [...sessions, sessions[0]] })).rejects.toThrow(/ID/);
  await expect(read({ sessions: [...sessions, { id: "extra", solves: [{ id: "one" }] }] })).rejects.toThrow(/ID/);
  await expect(read({ sessions: [{ ...sessions[0], solveCount: 123 }] })).rejects.toThrow(/summary/);
  await expect(read({ drill: { version: 1, attempts: [], progress: { queue: [], currentIndex: 2 } } })).rejects.toThrow(/paused/);
  await expect(read({ drill: { version: 1, attempts: [{ id: "a" }, { id: "a" }], progress: null } })).rejects.toThrow(/ID/);
});

it("falls back to the first open session while retaining archived history", async () => {
  const archived = { id: "archive", name: "Previous", solves: [], archived: true, tags: ["competition"] };
  const backup = await read({ sessions: [archived, ...sessions], activeSessionId: "archive" });
  expect(backup.activeSessionId).toBe("main");
  expect(backup.sessions[0]).toEqual(archived);
});
