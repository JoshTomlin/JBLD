/* eslint-env es2021, node */
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const marker = "DO-NOT-LOG-SYNTHETIC";
const ref = { id: "custom-ab", piece_type: "corner", case_code: "AB" };
const sample = {
  version: 4, activeSessionId: "main", parseSettings: null,
  sessions: [
    { id: "archive", archived: true, tags: [marker], solves: [{ id: "old", time_solve: 77 }] },
    { id: "main", solves: [{ id: "new", recordingContext: { events: [{ serial: 1, move: "R" }] } }] },
  ],
  practiceSolves: [{ id: "p", practice_type: "edges", notes: marker }],
  algLibrary: { version: 1, entries: [
    { ...ref, description: "[R, U]", alg: "R U R' U'", memo_word: marker, category: "test", notes: marker,
      alternate_algs: ["R  U", "D", "D"], last_seen_at: "2026-09-01T10:00:00.000Z" },
    { id: "parity-i", piece_type: "parity", case_code: "I", description: "", alg: "", memo_word: null,
      memoWord: "stale", alternate_algs: [], notes: "" },
  ] },
  drill: { version: 1, attempts: [{ id: "d" }], progress: { currentIndex: 0, queue: [ref] } },
  memoReviews: { '["corner","forward","AB","WORD"]': { due: 100, streak: 1, recentRatings: "HI" } },
  libraryPreferences: { version: 1, lastUsed: {}, saved: [] },
};

test("the phone verifier checks real restores, rejects lossy ones and keeps private content out of reports", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "jbld-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, marker + ".json");
  async function run(value) {
    const raw = JSON.stringify(value);
    await writeFile(file, raw, { mode: 0o600 });
    const result = spawnSync(process.execPath, [path.join(__dirname, "verify-phone-backup.cjs"), file],
      { cwd: dir, encoding: "utf8", timeout: 60000 });
    assert.ifError(result.error);
    assert.equal(await readFile(file, "utf8"), raw);
    assert.ok(!(result.stderr + result.stdout).includes(marker));
    return result;
  }

  const ok = await run(sample);
  assert.equal(ok.status, 0, ok.stderr);
  const report = JSON.parse(ok.stdout);
  assert.equal(report.id, createHash("sha256").update(JSON.stringify(sample)).digest("hex"));
  assert.deepEqual(report.counts, { sessions: 2, solves: 2, practice: 1, algorithms: 2, memoWords: 1,
    alternates: 3, drills: 1, memoReviews: 1, pausedQueue: 1 });
  assert.equal(report.differences.algorithms, 2);
  assert.equal(report.differences.memoWords, 2);
  assert.equal(report.differences.alternates, 1);
  assert.equal(report.differences.changedCases, 2);

  const mismatch = await run({ ...sample, memoReviews: { [marker]: { due: 1, streak: 99 } } });
  assert.equal(mismatch.status, 1);
  assert.equal(mismatch.stdout, "");
  assert.match(mismatch.stderr, /checking reviews/);
  const incomplete = await run({ ...sample, practiceSolves: undefined });
  assert.equal(incomplete.status, 1);
  assert.equal(incomplete.stdout, "");
  assert.match(incomplete.stderr, /export format/);
});
