// Exercise browser storage against real PGlite, including a disk reopen.
const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const babel = require("@babel/core");
const { PGlite } = require("@electric-sql/pglite");

function loadStorageModule(db, entry = "utils/localDatabase") {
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
  return load(path.resolve(__dirname, `../src/${entry}.js`));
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
    await t.test("appends, edits and deletes without rewriting unrelated practice records", async () => {
      const loaded = await storage.loadPracticeSolvesFromDatabase();
      const added = { ...loaded[0], id: "added", date: 600 };
      await db.exec(`
        CREATE FUNCTION protect_practice() RETURNS trigger AS $$
        BEGIN RAISE EXCEPTION 'Unrelated practice solve touched'; END
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER untouched BEFORE DELETE OR UPDATE ON practice_solves
          FOR EACH ROW WHEN (OLD.id = 'practice-200') EXECUTE FUNCTION protect_practice();
      `);
      await storage.persistPracticeSolvesToDatabase([...loaded, added]);
      const edited = { ...loaded[3], dnf_reason: "My review" };
      const next = [...loaded.slice(1, 3), edited, ...loaded.slice(4), added];
      await storage.persistPracticeSolvesToDatabase(next);
      assert.deepEqual(await storage.loadPracticeSolvesFromDatabase(), next);
      // The deletion preceding a rejected update must roll back too.
      const invalid = next.slice(1).map((row) => row.id === "practice-200" ? { ...row, DNF: true } : row);
      await assert.rejects(storage.persistPracticeSolvesToDatabase(invalid), /Unrelated practice solve touched/);
      assert.deepEqual(await storage.loadPracticeSolvesFromDatabase(), next);
      await db.exec("DROP TRIGGER untouched ON practice_solves");
      await storage.persistPracticeSolvesToDatabase([added, ...loaded]);
      assert.deepEqual(await storage.loadPracticeSolvesFromDatabase(), [added, ...loaded]);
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

test("practice recovery survives overlapping edits, a failed replay and a retry after restart", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "jbld-practice-recovery-"));
  let db = new PGlite(dataDir);
  let storage = loadStorageModule(db);
  const { getPracticeRecovery, applyPracticeRecovery } = loadStorageModule(db, "utils/practiceRecovery");
  const reopen = async () => {
    await db.close();
    db = new PGlite(dataDir);
    storage = loadStorageModule(db);
  };
  try {
    const legacy = [{ id: "keep", date: 1 }, { id: "remove", date: 2 }, { id: "edit", date: 3 }];
    const early = { id: "early", date: 4 };
    const initial = getPracticeRecovery(legacy, [...legacy, early], null, { hydrated: false });
    const saved = await storage.bootstrapPracticeStorageIntoDatabase(applyPracticeRecovery(legacy, initial), initial);
    assert.deepEqual(saved, [...legacy, early]);

    const added = { id: "added", date: 5 };
    const first = [...saved, added];
    const next = [saved[0], { ...saved[2], dnf_reason: "Memo" }, early, { ...added, result_penalty: 2 }];
    const pending = getPracticeRecovery(saved, first, null, { hydrated: true });
    const recovery = JSON.parse(JSON.stringify(getPracticeRecovery(first, next, pending, { hydrated: true })));
    // Only the first of the two writes committed before the app closed.
    await storage.persistPracticeSolvesToDatabase(first);
    await reopen();

    const stale = [{ ...saved[0], dnf_reason: "Stale" }, { id: "already-deleted", date: 0 }];
    const preview = applyPracticeRecovery(stale, recovery);
    await db.exec(`
      CREATE FUNCTION block_changes() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'Blocked change to %', OLD.id; END
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER unrelated BEFORE DELETE OR UPDATE ON practice_solves
        FOR EACH ROW WHEN (OLD.id = 'keep') EXECUTE FUNCTION block_changes();
      CREATE TRIGGER fail_replay BEFORE UPDATE ON practice_solves
        FOR EACH ROW WHEN (OLD.id = 'added') EXECUTE FUNCTION block_changes();
    `);
    await assert.rejects(storage.bootstrapPracticeStorageIntoDatabase(preview, recovery), /Blocked change to added/);
    assert.deepEqual(await storage.loadPracticeSolvesFromDatabase(), first);
    await db.exec("DROP TRIGGER fail_replay ON practice_solves");
    assert.deepEqual(await storage.bootstrapPracticeStorageIntoDatabase(preview, recovery), next);
    await reopen();
    // A close after commit but before clearing the journal must be safe too.
    assert.deepEqual(await storage.bootstrapPracticeStorageIntoDatabase(preview, recovery), next);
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
    const seeds = loadStorageModule(db, "data/bundledAlgLibrary");
    const oldCase = seeds.getPreviousBundledAlgLibraryEntries().find((row) => row.id === "parity-x");
    const correctedCase = seeds.getBundledAlgLibraryEntries().find((row) => row.id === "parity-x");
    await storage.importAlgLibraryEntries([{ ...entry, memo_word: "Abe" }]);
    cache.set("jbld-local-app-meta", JSON.stringify({ alg_library_seed_version: "2026-06-19-v5" }));
    cache.set("jbld-local-alg-library", JSON.stringify([entry, { ...oldCase, memo_word: "Old fallback memo" }]));
    await storage.bootstrapFallbackAlgLibrary();
    const repaired = (await storage.getBackupAlgLibraryEntries()).find((row) => row.id === "parity-x");
    assert.equal(repaired.alg, correctedCase.alg);
    assert.equal(repaired.memo_word, "Old fallback memo");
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

test("session changes survive startup, retries and reopen without replacing other solves", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "jbld-changes-"));
  let db = new PGlite(dir);
  let storage = loadStorageModule(db);
  const { getSessionChanges, applySessionChanges } = loadStorageModule(db, "utils/sessionChanges");
  const old = { id: "one", solves: Array.from({ length: 251 }, (_, index) => ({
    id: `solve-${index}`, date: index + 1, time_solve: 20,
  })) };
  const database = { sessions: [old], activeSessionId: old.id };
  const summary = { ...old, solves: [], solveCount: 251 };
  const cached = { sessions: [summary], activeSessionId: old.id };
  const created = { id: "two", name: "Accuracy", tags: ["Blue", "Weekend"], solves: [] };
  const early = { id: "early", date: 350, time_solve: 30, memo_time: null, exe_time: null, fluidness: null,
    recordingContext: { parserVersion: "test-2", settings: { CORNER_BUFFER: "UBL" } },
    recommendationOverrides: { edges: ["UB"], corners: [] },
    manualResult: true, DNF: true, dnf_confirmation: { version: 1, turn: 17 } };
  try {
    await storage.persistDatasetToDatabase(database);
    await assert.rejects(storage.persistDatasetToDatabase(cached), /incomplete history/);
    await assert.rejects(storage.persistDatasetToDatabase({ sessions: [{ ...old, incomplete: true }] }), /incomplete history/);
    const create = getSessionChanges(cached, [summary, created], created.id);
    const add = getSessionChanges({ sessions: [summary, created], activeSessionId: created.id },
      [{ ...summary, solves: [early] }, created], created.id);
    const overlay = applySessionChanges(database, [create, add]);
    assert.equal(overlay.sessions[0].solves.length, 252);
    assert.equal(overlay.activeSessionId, "two");

    // A trigger catches any whole-history rewrite or edit of an unrelated row.
    await db.exec(`
      CREATE FUNCTION preserve_first_solve() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'Unrelated solve changed'; END
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER no_rewrite BEFORE DELETE OR UPDATE ON solves
        FOR EACH ROW WHEN (OLD.id = 'solve-0') EXECUTE FUNCTION preserve_first_solve();
    `);
    await storage.persistSessionChangesToDatabase([create, add]);
    await storage.persistSessionChangesToDatabase([create, add]);
    const switched = getSessionChanges(overlay, overlay.sessions, "one");
    assert.deepEqual(switched.sessions, []);
    assert.deepEqual(switched.solves, []);
    await storage.persistSessionChangesToDatabase([switched]);

    const comm = { phase: "corner", special_type: "rotation", raw_comm: ["UFR", "UBL", "twist"],
      recog_time: 0, exec_time: null, target_a: "A", target_b: "B" };
    const edited = { ...early, comm_stats: [comm, { ...comm, target_a: "F", target_b: "G", recog_time: 0.8 }] };
    const next = [{ ...old, solves: [old.solves[0], ...old.solves.slice(2), edited] }, { ...created, archived: true }];
    const edit = getSessionChanges({ ...overlay, activeSessionId: "one" }, next, "one");
    assert.deepEqual(edit.deletedSolveIds, ["solve-1"]);
    assert.equal(edit.solves.length, 1);
    await storage.persistSessionChangesToDatabase([edit]);
    await storage.persistSessionChangesToDatabase([edit]);
    await db.exec("DELETE FROM app_meta WHERE key='comm_projection_v2'");
    await db.close();
    db = new PGlite(dir);
    storage = loadStorageModule(db);
    const reloaded = await storage.loadDatasetFromDatabase();
    assert.equal(reloaded.activeSessionId, "one");
    assert.equal(reloaded.sessions.length, 2);
    const archived = reloaded.sessions.find((session) => session.id === "two");
    assert.equal(archived.name, "Accuracy");
    assert.equal(archived.archived, true);
    assert.deepEqual(archived.tags, created.tags);
    const history = reloaded.sessions.find((session) => session.id === "one").solves;
    assert.equal(history.length, 251);
    assert(!history.some((solve) => solve.id === "solve-1"));
    const record = history.find((solve) => solve.id === early.id);
    for (const field of ["recordingContext", "recommendationOverrides", "manualResult", "dnf_confirmation", "memo_time", "exe_time", "fluidness", "comm_stats"]) {
      assert.deepEqual(record[field], edited[field]);
    }
    const { rows } = await db.query("SELECT * FROM solve_comms ORDER BY comm_index");
    assert.equal(rows.length, 2);
    assert.equal(rows[0].case_id, rows[1].case_id);
    assert.equal(rows[0].is_recognized, true);
    assert.equal(rows[0].is_success, null);
    assert.equal(rows[0].recog_time, null);
    assert.equal(rows[0].exec_time, null);
    assert.equal(rows[1].recog_time, 0.8);
    assert.equal(rows[0].special_type, "twist");
    assert.deepEqual((await db.query("SELECT twist_count, parse_version FROM solves WHERE id = 'early'")).rows,
      [{ twist_count: 2, parse_version: "test-2" }]);
    const moved = reloaded.sessions.map((session) => session.id === "two"
      ? { ...session, archived: false, solves: [record] }
      : { ...session, solves: history.filter((solve) => solve !== record) });
    const move = getSessionChanges(reloaded, moved, "one");
    assert.deepEqual(move.deletedSolveIds, []);
    await storage.persistSessionChangesToDatabase([move]);
    assert.deepEqual((await storage.loadDatasetFromDatabase()).sessions.find((session) => session.id === "two").solves, [record]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("seed updates repair untouched fields and retain user edits, aliases and review dates", async () => {
  const db = new PGlite();
  const storage = loadStorageModule(db);
  const seeds = loadStorageModule(db, "data/bundledAlgLibrary");
  const previousEntries = seeds.getPreviousBundledAlgLibraryEntries();
  const entries = seeds.getBundledAlgLibraryEntries();
  try {
    await storage.replaceBundledAlgLibraryEntries(previousEntries);
    const edits = { description: "Mine", alg: "R U2 R'", memoWord: "Custom", notes: "right hand", category: "Review", alternateAlgs: ["D U"] };
    await storage.updateAlgLibraryEntry("parity-i", edits);
    await storage.updateAlgLibraryMemo("parity-x", "My X");
    await db.exec("UPDATE alg_library_entries SET last_seen_at = '2026-11-01T00:00:00Z' WHERE id='twist-ro'");
    const backup = (await storage.getBackupAlgLibraryEntries()).filter((row) =>
      ["parity-i", "parity-x", "twist-ro"].includes(row.id));
    await storage.replaceBundledAlgLibraryEntries(entries, { previousEntries });
    const byId = new Map((await storage.getBackupAlgLibraryEntries()).map((row) => [row.id, row]));
    assert.equal(byId.has("twist-ro"), false);
    assert.equal(byId.get("twist-gr").last_seen_at.toISOString(), "2026-11-01T00:00:00.000Z");
    assert.equal(byId.get("twist-lt").alg, entries.find((row) => row.id === "twist-lt").alg);
    assert.equal(byId.get("twist-hl").alg, entries.find((row) => row.id === "twist-hl").alg);
    assert.equal(byId.get("parity-x").alg, entries.find((row) => row.id === "parity-x").alg);
    assert.equal(byId.get("parity-x").memo_word, "My X");
    const personal = byId.get("parity-i");
    for (const field of ["description", "alg", "category", "notes"]) assert.equal(personal[field], edits[field]);
    assert.equal(personal.memo_word, edits.memoWord);
    assert.deepEqual(personal.alternate_algs, edits.alternateAlgs);
    await storage.replaceBundledAlgLibraryEntries(entries, { reset: true });
    const reset = (await storage.getBackupAlgLibraryEntries()).find((row) => row.id === "parity-i");
    assert.equal(reset.alg, entries.find((row) => row.id === "parity-i").alg);
    const { readSolveBackup } = loadStorageModule(db, "utils/solveBackup");
    const restore = async (version) => {
      const data = await readSolveBackup({ text: async () => JSON.stringify({
        version, sessions: [{ id: "a", solves: [] }], algLibrary: { entries: backup },
      }) });
      await storage.restoreBackupToDatabase(data);
      return new Map((await storage.getBackupAlgLibraryEntries()).map((row) => [row.id, row]));
    };
    const legacy = await restore(3);
    assert.equal(legacy.get("parity-x").alg, byId.get("parity-x").alg);
    assert.equal(legacy.get("parity-x").memo_word, "My X");
    assert.equal(legacy.get("parity-i").alg, edits.alg);
    assert.equal(legacy.has("twist-ro"), false);
    // An explicit edit back to the old algorithm in a new backup is user data.
    const current = await restore(4);
    assert.equal(current.get("parity-x").alg, backup.find((row) => row.id === "parity-x").alg);
  } finally {
    await db.close();
  }
});
