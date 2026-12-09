// Exercise browser storage against real PGlite, including a disk reopen.
const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const babel = require("@babel/core");
const { PGlite } = require("@electric-sql/pglite");

function loadStorageModule(db) {
  const modules = new Map();
  const load = (filename) => {
    if (modules.has(filename)) return modules.get(filename);
    const module = { exports: {} };
    modules.set(filename, module.exports);
    const { code } = babel.transformFileSync(filename, {
      babelrc: false,
      configFile: false,
      plugins: ["@babel/plugin-transform-modules-commonjs"],
    });
    const localRequire = (name) => {
      if (name === "@electric-sql/pglite/dist/index.cjs") {
        // Substitute only the browser filesystem location, keeping the real database.
        return { PGlite: function TestPGlite() { return db; } };
      }
      return name.startsWith(".")
        ? load(path.resolve(path.dirname(filename), `${name}.js`))
        : require(name);
    };
    new Function("require", "module", "exports", code)(localRequire, module, module.exports);
    return module.exports;
  };
  return load(path.resolve(__dirname, "../src/utils/localDatabase.js"));
}

test("practice storage survives migration, reload, recovery and reset", async (t) => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "jbld-practice-test-"));
  let db = new PGlite(dataDir);
  let storage = loadStorageModule(db);
  const solves = Array.from({ length: 450 }, (_, index) => ({
    id: `practice-${index}`,
    date: index + 1,
    practice_type: index % 2 ? "edges" : "corners",
    time_solve: index + 10,
    DNF: index % 7 === 0,
    comm_stats: [{ phase: "edge", parse_text: "AB", recog_time: 0.2 }],
    move_timeline: [{ notation: "R", time_offset: 0.3 }],
    dnf_reason: index % 7 === 0 ? "Wrong Memo" : "",
  }));

  try {
    await t.test("migrates the entire legacy history with reconstruction data", async () => {
      assert.deepEqual(await storage.bootstrapPracticeStorageIntoDatabase(solves), solves);
    });
    await t.test("reopens persisted history and ignores a truncated legacy cache", async () => {
      await db.close();
      db = new PGlite(dataDir);
      storage = loadStorageModule(db);
      assert.deepEqual(await storage.bootstrapPracticeStorageIntoDatabase(solves.slice(-300)), solves);
    });
    await t.test("rolls back a failed replacement without dropping existing history", async () => {
      await assert.rejects(storage.persistPracticeSolvesToDatabase([solves[0], solves[0]]));
      assert.deepEqual(await storage.loadPracticeSolvesFromDatabase(), solves);
    });
    await t.test("replays a complete pending snapshot, including deletions", async () => {
      const recovered = solves.slice(1);
      assert.deepEqual(await storage.bootstrapPracticeStorageIntoDatabase(recovered, { complete: true }), recovered);
    });
    await t.test("merges attempts made before hydration with older database history", async () => {
      const earlySolve = { ...solves[0], id: "early-solve" };
      assert.deepEqual(
        await storage.bootstrapPracticeStorageIntoDatabase([...solves.slice(-300), earlySolve], { complete: false }),
        [...solves.slice(1), earlySolve]
      );
    });
    await t.test("persists an empty reset without remigrating stale cache data", async () => {
      await storage.persistPracticeSolvesToDatabase([]);
      assert.deepEqual(await storage.bootstrapPracticeStorageIntoDatabase(solves), []);
    });
  } finally {
    await db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("normal solve reasons and penalties survive a database reopen", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "jbld-result-test-"));
  let db = new PGlite(dataDir);
  let storage = loadStorageModule(db);
  const session = { id: "results", name: "Results", createdAt: 1, updatedAt: 2, solves: [
    { id: "penalty", date: 100, time_solve: 44.83, memo_time: 17.1, exe_time: 25.73, DNF: false, result_penalty: 2, unpenalized_time: 42.83 },
    { id: "failure", date: 200, time_solve: 50, memo_time: 20, exe_time: 30, DNF: true, dnf_reason: "Wrong Corner Exec" },
  ] };
  try {
    await storage.importAlgLibraryEntries([{ id: "edge-ab", piece_type: "edge", case_code: "AB", alg: "R U R'", memo_word: "Abe" }]);
    assert.equal((await storage.getAlgLibraryEntries({ pieceType: "all", search: "" })).entries[0].case_code, "AB");
    assert.equal((await storage.getAlgLibraryEntries({ pieceType: "edge", search: "AB" })).totalCount, 1);
    await storage.persistDatasetToDatabase({ sessions: [session], activeSessionId: session.id });
    await db.query("UPDATE solves SET result_json = '{}' WHERE id = 'failure'");
    const upgraded = await storage.bootstrapLegacyStorageIntoDatabase({ sessions: [session], activeSessionId: session.id });
    assert.equal(upgraded.sessions[0].solves.find((s) => s.id === "failure").dnf_reason, "Wrong Corner Exec");
    const recovered = { ...session, solves: [{ ...session.solves[0], time_solve: 42.83, result_penalty: 0, updatedAt: 1000 }] };
    const recoveredData = await storage.bootstrapLegacyStorageIntoDatabase({ sessions: [recovered], activeSessionId: session.id });
    assert.equal(recoveredData.sessions[0].solves.find((s) => s.id === "penalty").result_penalty, 0);
    // An older cache cannot undo the recovered edit.
    const stale = await storage.bootstrapLegacyStorageIntoDatabase({ sessions: [session], activeSessionId: session.id });
    assert.equal(stale.sessions[0].solves.find((s) => s.id === "penalty").result_penalty, 0);
    await storage.persistDatasetToDatabase({ sessions: [session], activeSessionId: session.id });
    await db.close();
    db = new PGlite(dataDir);
    storage = loadStorageModule(db);
    const restored = (await storage.loadDatasetFromDatabase()).sessions[0].solves;
    assert.equal(restored[0].date, 100);
    assert.equal(restored[1].date, 200);
    assert.equal(restored[0].result_penalty, 2);
    assert.equal(restored[0].unpenalized_time, 42.83);
    assert.equal(restored[0].exe_time, 25.73);
    assert.equal(restored[1].DNF, true);
    assert.equal(restored[1].dnf_reason, "Wrong Corner Exec");
  } finally {
    await db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("migrates fallback algorithm edits without overwriting later database edits", async () => {
  const db = new PGlite();
  await db.waitReady;
  const previousWindow = globalThis.window;
  const cache = new Map();
  globalThis.window = { localStorage: { getItem: (key) => cache.get(key) || null, setItem: (key, value) => cache.set(key, value) } };
  try {
    const storage = loadStorageModule(db);
    const entry = { id: "edge-ab", piece_type: "edge", case_code: "AB", sheet_name: "bundled-edges.csv", alg: "R U R'", memo_word: "My custom memo", description: "My custom notation", alternate_algs: ["R U2 R'"] };
    await storage.importAlgLibraryEntries([{ ...entry, memo_word: "Abe" }]);
    cache.set("jbld-local-alg-library", JSON.stringify([entry]));
    await storage.bootstrapFallbackAlgLibrary();
    const migrated = (await storage.getAlgLibraryEntries({ pieceType: "edge" })).entries[0];
    assert.equal(migrated.memo_word, "My custom memo");
    assert.deepEqual(migrated.alternate_algs, ["R U2 R'"]);
    const edited = await storage.updateAlgLibraryMemo(entry.id, "  Drill edit  ");
    assert.equal(edited.memo_word, "Drill edit");
    assert.deepEqual(edited.alternate_algs, migrated.alternate_algs);
    assert.equal(edited.alg, migrated.alg);
    assert.equal(edited.description, migrated.description);
    await storage.updateAlgLibraryEntry(entry.id, { ...entry, memoWord: "Edited again" });
    await storage.bootstrapFallbackAlgLibrary();
    assert.equal((await storage.getAlgLibraryEntries({ pieceType: "edge" })).entries[0].memo_word, "Edited again");
  } finally {
    globalThis.window = previousWindow;
    await db.close();
  }
});

test("repairs old library algorithms on upgrade and restore while preserving personal edits", async () => {
  const db = new PGlite();
  const original = {
    id: "edge-sm", piece_type: "edge", case_code: "SM", description: "M2' : (U M U M')2",
    alg: "M2' U M U M' U M U M", memo_word: "Sam", notes: "Use my M slice",
    alternate_algs: ["R U R'"], last_seen_at: "2026-10-11T08:00:00.000Z",
  };
  const oldNE = { ...original, id: "imported-ne", case_code: "NE",
    description: "[L' F' : [E , L2]]", alg: "L' F' E L2 E' L2 F L", memo_word: "My NE" };
  const correctedNE = { description: "[L' F' : [L2 , E]]", alg: "L' F' L2 E L2 E' F L" };
  const edited = { ...original, id: "edge-ma", case_code: "MA", description: "[U M U' : [M , U2]]", alg: "R2 U2 R2" };
  const myNotation = { ...original, id: "edge-ou", case_code: "OU", description: "My setup", alg: "R' F E R2 E' R2 F' R" };
  try {
    const before = loadStorageModule(db);
    await before.importAlgLibraryEntries([original, oldNE, edited, myNotation], { strict: true });
    await db.query("UPDATE alg_library_entries SET alg = $1, expanded_alg = $1 WHERE id = $2", ["M2'", original.id]);
    await db.query("UPDATE alg_library_entries SET description = $1, comm_notation = $1, alg = $2, expanded_alg = $2 WHERE id = $3",
      [oldNE.description, oldNE.alg, oldNE.id]);
    await db.query("UPDATE alg_library_entries SET description = $1 WHERE id = $2", [edited.description, edited.id]);
    await db.query("UPDATE alg_library_entries SET alg = $1 WHERE id = $2", [myNotation.alg, myNotation.id]);
    await db.exec("DELETE FROM app_meta WHERE key = 'repaired_library_algorithms_v2'");
    const oldRows = await before.getBackupAlgLibraryEntries();

    const upgraded = loadStorageModule(db);
    const fixedRows = await upgraded.getBackupAlgLibraryEntries();
    assert.deepEqual(fixedRows, oldRows.map((row) => {
      if (row.id === original.id) return { ...row, alg: original.alg };
      if (row.id === oldNE.id) return { ...row, ...correctedNE };
      if (row.id === edited.id) return { ...row, description: "[U M U' : [M' , U2]]" };
      if (row.id === myNotation.id) return { ...row, alg: "R' F' E R2 E' R2 F R" };
      return row;
    }));
    const { rows: [{ expanded_alg }] } = await db.query("SELECT expanded_alg FROM alg_library_entries WHERE id = $1", [original.id]);
    assert.equal(expanded_alg, original.alg);

    await upgraded.restoreBackupToDatabase({ sessions: [], algLibraryEntries: oldRows });
    const { entries } = await upgraded.getAlgLibraryEntries();
    assert.equal(entries.find((row) => row.id === original.id).alg, original.alg);
    assert.equal(entries.find((row) => row.id === oldNE.id).description, correctedNE.description);
    assert.equal(entries.find((row) => row.id === edited.id).alg, edited.alg);
  } finally {
    await db.close();
  }
});

test("restores sessions, practice and library together, including legacy identifiers", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "jbld-restore-test-"));
  let db = new PGlite(dir);
  let storage = loadStorageModule(db);
  const original = { id: "original", solves: [{ id: "before", date: 100, DNF: false }] };
  const existingAlg = { id: "bundled-edge-ab", piece_type: "edge", case_code: "AB", memo_word: "Before", alternate_algs: ["R2"] };
  const uploadedAlg = { id: "edge-ab", piece_type: "edge", case_code: "AB", memo_word: "My memo", alg: "R U2 R'" };
  const practice = { id: "p", date: 120, practice_type: "edges", dnf_reason: "Wrong Edge Exec" };
  const solves = Array.from({ length: 300 }, (_, index) => ({
    date: 1000 + index, time_solve: 15, DNF: true, dnf_reason: "Forgot Memo",
    comm_stats: [{ phase: "edge", target_a: "A", target_b: "B", alg: "R2" }],
    move_timeline: [{ notation: "R2", time_offset: 0.42 }],
  }));
  const backup = {
    sessions: [{ id: 4, name: "Imported", solves }], activeSessionId: "4",
    algLibraryEntries: [uploadedAlg], practiceSolves: [practice],
  };
  try {
    await storage.restoreBackupToDatabase({ sessions: [original], activeSessionId: "original", algLibraryEntries: [existingAlg] });
    // Force a failure after solves and practice have already been written in the transaction.
    await db.exec("ALTER TABLE alg_library_entries ADD CONSTRAINT reject_test_word CHECK (memo_word <> 'fail-restore')");
    await assert.rejects(storage.restoreBackupToDatabase({
      ...backup, algLibraryEntries: [{ ...uploadedAlg, memo_word: "fail-restore" }],
    }));
    assert.equal((await storage.loadDatasetFromDatabase()).sessions[0].id, "original");
    assert.deepEqual(await storage.loadPracticeSolvesFromDatabase(), []);
    assert.equal((await storage.getAlgLibraryEntries()).entries[0].memo_word, "Before");

    await storage.restoreBackupToDatabase(backup);
    await db.close();
    db = new PGlite(dir);
    storage = loadStorageModule(db);
    const restored = await storage.loadDatasetFromDatabase();
    assert.equal(restored.activeSessionId, "4");
    assert.equal(restored.sessions[0].solves.length, solves.length);
    assert.equal(new Set(restored.sessions[0].solves.map((solve) => solve.id)).size, solves.length);
    assert.deepEqual(restored.sessions[0].solves[299].move_timeline, solves[299].move_timeline);
    assert.equal((await storage.getLocalDatabaseSummary()).solveComms, solves.length);
    assert.deepEqual(await storage.loadPracticeSolvesFromDatabase(), [practice]);
    const [alg] = (await storage.getAlgLibraryEntries()).entries;
    assert.equal(alg.id, existingAlg.id);
    assert.equal(alg.memo_word, uploadedAlg.memo_word);
    assert.equal(alg.alg, uploadedAlg.alg);
    assert.deepEqual(alg.alternate_algs, ["R2"]);
    await storage.importAlgLibraryEntries([{ ...uploadedAlg, alternate_algs: [] }], { strict: true });
    assert.deepEqual((await storage.getAlgLibraryEntries()).entries[0].alternate_algs, []);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("restore success waits for the post-commit filesystem flush", async () => {
  const db = new PGlite();
  const storage = loadStorageModule(db);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  try {
    await storage.getLocalDatabaseSummary(); // Finish initial schema writes first.
    let committed = false;
    const transaction = db.transaction.bind(db);
    db.transaction = async (write) => {
      await transaction(write);
      committed = true;
    };
    let enteredFlush;
    const flushing = new Promise((resolve) => { enteredFlush = resolve; });
    const sync = db.syncToFs.bind(db);
    db.syncToFs = async () => {
      if (committed) {
        enteredFlush("flushing");
        await gate;
      }
      return sync();
    };
    let reported = false;
    const save = storage.restoreBackupToDatabase({
      sessions: [{ id: "s", solves: [] }], activeSessionId: "s",
    }).then(() => { reported = true; return "finished"; });
    assert.equal(await Promise.race([save, flushing]), "flushing");
    assert.equal(reported, false);
    release();
    assert.equal(await save, "finished");
  } finally {
    release();
    await db.close();
  }
});
