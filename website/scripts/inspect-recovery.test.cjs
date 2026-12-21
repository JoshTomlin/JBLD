/* eslint-env es2021, node */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { execFileSync } = require("node:child_process");
const { mkdtemp, readFile, rm, stat, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { inspectCapture } = require("./inspect-recovery.cjs");

const name = "/pglite/jbld-local-db";
const capture = {
  format: "jbld-recovery-v1", capturedAt: new Date().toISOString(), database: null,
  storage: {
    sessions: JSON.stringify([{ solves: [{ id: "s" }] }, { incomplete: true, solveCount: 55, solves: [] }]),
    practiceSolves: "[{}]", solves: "[{}]",
    sessionChangesPending: '[{"solves":[{}],"deletedSolveIds":["old"]}]',
    practiceSolvesPending: '{"complete":false,"solves":[{},{}],"deletedIds":["gone"]}',
    "pendingParse:fake": "{}", pendingResult: "{}", "jbld-local-alg-library": "[{},{}]",
    unrelated: "private-credential",
  },
};

test("keeps browser caches, journals and fallback data distinct without a database", async () => {
  assert.deepEqual(await inspectCapture(capture), {
    database: null, cache: { sessions: 2, solves: 1, summaryOnlySolves: 55, practiceSolves: 1 },
    pending: {
      sessionBatches: 1, solveWrites: 1, solveDeletes: 1, sessionDeletes: 0,
      practiceWrites: 2, practiceDeletes: 1, practiceReplacementRows: null, resultDrafts: 1, parseDrafts: 1,
    },
    fallback: { legacyActiveSessionSolves: 1, algorithms: 2, drillAttempts: 0 },
    unreadableStorageEntries: 0,
  });
  const storage = { ...capture.storage, practiceSolvesPending: '{"complete":true,"solves":[]}', sessions: "invalid" };
  const report = await inspectCapture({ ...capture, storage });
  assert.equal(report.unreadableStorageEntries, 1);
  assert.equal(report.pending.practiceReplacementRows, 0);
  const unsaved = { sessionChangesPending: [{ solves: [{}, {}] }] };
  const both = await inspectCapture({ ...capture, unsaved });
  assert.equal(both.inMemory.solveWrites, 2);
  assert.equal(both.pending.solveWrites, 1);
});

test("rejects path traversal, duplicate files, links, invalid binary data and incomplete clusters", async () => {
  const base = { path: name + "/PG_VERSION", mode: 0o100600, timestamp: Date.now(), contents: "MTgK" };
  for (const files of [
    [{ ...base, path: name + "/../../escape" }], [{ ...base, path: "/elsewhere" }],
    [base, base], [{ ...base, mode: 0o120777 }], [{ ...base, contents: "bad data!" }], [base],
  ]) {
    await assert.rejects(inspectCapture({ ...capture, database: { name, version: 21, files } }),
      (error) => error.browserReport?.pending.solveWrites === 1);
  }
  await assert.rejects(inspectCapture({ ...capture, format: "other" }));
  await assert.rejects(inspectCapture({ ...capture, storage: { sessions: [] } }));
});

// Construct the same records IDBFS persists, using only synthetic data in RAM.
async function syntheticDatabase() {
  const db = await PGlite.create();
  try {
    await db.exec(`
      CREATE TABLE sessions (id text, name text, secret text);
      INSERT INTO sessions VALUES ('s', 'private-name', 'private-credential');
      CREATE TABLE solves (id int, session_id text);
      INSERT INTO solves SELECT n, 's' FROM generate_series(1, 71) n;
      CREATE TABLE alg_library_entries (id text, memo_word text);
      INSERT INTO alg_library_entries VALUES ('a','private-memo');
      CREATE TABLE app_meta (token text);
      INSERT INTO app_meta VALUES ('private-credential');
      CREATE VIEW practice_solves AS SELECT token AS id FROM app_meta;
      CHECKPOINT;
    `);
    const fs = db.Module.FS;
    const files = [];
    function visit(relative) {
      const base = "/pglite/data" + relative;
      for (const item of fs.readdir(base)) {
        if (item === "." || item === "..") continue;
        const target = base + "/" + item;
        const { mode, mtime } = fs.stat(target);
        const entry = { path: name + relative + "/" + item, mode, timestamp: mtime.getTime() };
        files.push(entry);
        if (fs.isDir(mode)) visit(relative + "/" + item);
        else entry.contents = Buffer.from(fs.readFile(target)).toString("base64");
      }
    }
    visit("");
    return { name, version: 21, files };
  } finally {
    await db.close();
  }
}

test("inspects an isolated PG18 copy and extracts only allowlisted data to a new private file", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "jbld-recovery-synthetic-"));
  try {
    const archive = path.join(dir, "synthetic.json");
    const output = path.join(dir, "extract.json");
    const database = await syntheticDatabase();
    const input = { ...capture, database };
    await writeFile(archive, JSON.stringify(input));
    const script = path.join(__dirname, "inspect-recovery.cjs");
    const report = execFileSync(process.execPath, [script, archive, "--extract", output], { encoding: "utf8" });
    assert.doesNotMatch(report, /private-|app_meta/);
    assert.deepEqual(JSON.parse(report).database, {
      sessions: 1, solves: 71, practice_solves: null, alg_library_entries: 1,
    });
    const json = await readFile(output, "utf8");
    assert.equal((await stat(output)).mode & 0o777, 0o600);
    assert.doesNotMatch(json, /credential|app_meta|secret|practice_solves/);
    const rows = JSON.parse(json);
    assert.equal(rows.sessions[0].name, "private-name");
    assert.equal(rows.solves.length, 71);
    assert.equal(rows.alg_library_entries[0].memo_word, "private-memo");
    const dbOnly = { ...input, storage: undefined, warnings: ["Browser records unavailable"] };
    const databaseReport = await inspectCapture(dbOnly);
    assert.equal(databaseReport.cache, null);
    assert.equal(databaseReport.captureWarnings, 1);
    assert.deepEqual(databaseReport.database, JSON.parse(report).database);
    await assert.rejects(inspectCapture(input, output), { code: "EEXIST" });
    assert.equal(await readFile(output, "utf8"), json);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
