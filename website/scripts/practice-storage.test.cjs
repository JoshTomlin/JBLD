/* eslint-env es2021, node */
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

test("diagnoses a blocked open or upgrade and only recovers a missing history into an empty database", async () => {
  const cause = Object.freeze(new Error("Storage offline"));
  const blocked = loadStorageModule({ get waitReady() { return Promise.reject(cause); } });
  await assert.rejects(blocked.loadDatasetFromDatabase(), { jbldStage: "open", cause });
  const db = new PGlite();
  const storage = loadStorageModule(db);
  const summary = { sessions: [{ id: "preview", incomplete: true, solves: [], solveCount: 23 }] };
  const recovered = {
    sessions: [{ id: "ok", solves: [{ id: "attempt", date: 1 }] }], activeSessionId: "ok", onlyIfNoSessions: true,
  };
  try {
    await db.exec(`
      CREATE TABLE app_meta (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TIMESTAMPTZ DEFAULT now());
      CREATE FUNCTION block_version() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'Test version marker rejected'; END
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER protect_version BEFORE INSERT OR UPDATE ON app_meta
        FOR EACH ROW WHEN (NEW.key = 'schema_version') EXECUTE FUNCTION block_version();
    `);
    await assert.rejects(storage.loadDatasetFromDatabase(), { jbldStage: "migration", code: "P0001" });
    await db.exec("DROP TRIGGER protect_version ON app_meta");
    await assert.rejects(storage.bootstrapLegacyStorageIntoDatabase(summary), {
      code: "INCOMPLETE_SESSION_PREVIEW", jbldStage: "session-import",
    });
    assert.equal((await storage.getLocalDatabaseSummary()).sessions, 0);
    await storage.restoreBackupToDatabase(recovered);
    await assert.rejects(storage.restoreBackupToDatabase({
      ...recovered, sessions: [{ id: "stale", solves: [] }],
    }), /Session history is available again/);
    // A current schema can reopen without issuing DDL or rewriting a version marker.
    await db.exec(`
      CREATE TRIGGER protect_version BEFORE INSERT OR UPDATE ON app_meta
        FOR EACH ROW WHEN (NEW.key = 'schema_version') EXECUTE FUNCTION block_version();
    `);
    const reopened = loadStorageModule(db);
    const history = await reopened.bootstrapLegacyStorageIntoDatabase(summary);
    assert.equal(history.activeSessionId, "ok");
    assert.equal(history.sessions[0].solves[0].id, "attempt");
  } finally {
    await db.close();
  }
});

test("bounds recording reads, keeps raw comms on migration and rolls back late restore failures", async () => {
  const db = new PGlite();
  let storage = loadStorageModule(db);
  const events = Array.from({ length: 128 }, (_, i) => ({ serial: i, move: "R", time: 120 * i }));
  const solves = Array.from({ length: 71 }, (_, i) => ({
    id: "attempt-" + i, date: 500 - i, recordingContext: { events }, dnf_reason: "",
  }));
  const practiceSolves = solves.map((solve) => ({ ...solve, practice_type: "edges" }));
  const backup = { activeSessionId: "s", sessions: [{ id: "s", solves }], practiceSolves };
  try {
    await storage.restoreBackupToDatabase(backup);
    const badOffsets = [{ phase: "edge", comm_index: 0.2, move_start_index: -1, move_end_index: 2 ** 32,
      alg_length: 1.7, alg: "R U" }];
    await db.query("UPDATE solves SET comm_stats_json = $1 WHERE id = 'attempt-0'", [JSON.stringify(badOffsets)]);
    await db.exec("DELETE FROM app_meta WHERE key = 'comm_projection_v2'");
    const sizes = [];
    const wrap = (executor) => {
      const query = executor.query.bind(executor);
      executor.query = async (...args) => {
        const result = await query(...args);
        if (result.rows[0]?.result_json || result.rows[0]?.record_json) sizes.push(result.rows.length);
        return result;
      };
    };
    const transaction = db.transaction.bind(db);
    db.transaction = (callback) => transaction((tx) => {
      wrap(tx);
      return callback(tx);
    });
    wrap(db);
    storage = loadStorageModule(db);
    const history = await storage.bootstrapLegacyStorageIntoDatabase(backup);
    const rows = history.sessions[0].solves;
    assert.deepEqual(rows.map((row) => row.id), solves.map((row) => row.id).reverse());
    assert.deepEqual(rows[70].comm_stats, badOffsets);
    assert.deepEqual(rows[31].recordingContext.events, events);
    assert.deepEqual((await db.query("SELECT comm_index, move_start_index, move_end_index, alg_length FROM solve_comms")).rows,
      [{ comm_index: 1, move_start_index: null, move_end_index: null, alg_length: 2 }]);
    assert.deepEqual(await storage.loadPracticeSolvesFromDatabase(), practiceSolves);
    assert(sizes.length >= 9 && Math.max(...sizes) <= 32);
    // The duplicate conflicts with a row inserted several pages earlier.
    const duplicate = { id: "failed", solves: [...solves, solves[0]] };
    await assert.rejects(storage.restoreBackupToDatabase({ ...backup, sessions: [duplicate] }), /duplicate key/);
    assert.deepEqual(await storage.loadDatasetFromDatabase(), history);
    assert.deepEqual(await storage.loadPracticeSolvesFromDatabase(), practiceSolves);
  } finally {
    await db.close();
  }
});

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

test("rejects failed algorithm edits and preserves personal entries against stale legacy copies", async () => {
  const db = new PGlite();
  await db.waitReady;
  const previousWindow = globalThis.window;
  const cache = new Map();
  globalThis.window = { localStorage: { getItem: (key) => cache.get(key) || null, setItem: (key, value) => cache.set(key, value) } };
  try {
    const storage = loadStorageModule(db);
    const personal = {
      id: "edge-ab", piece_type: "edge", case_code: "AB", sheet_name: "bundled-edges.csv",
      alg: "R U", description: "My notation", memo_word: "Abe", alternate_algs: ["U2 R"],
    };
    const workbook = { ...personal, id: "book", case_code: "CD", sheet_name: "Personal", memo_word: "Disc" };
    const fallback = JSON.stringify([
      { ...personal, memo_word: "Old", updated_at: "2020-01-01T00:00:00Z" },
      { ...workbook, memo_word: "Stale" },
    ]);
    await storage.importAlgLibraryEntries([personal, workbook], { strict: true });
    await storage.updateAlgLibraryMemo(personal.id, "Edited");
    cache.set("jbld-local-alg-library", fallback);
    await storage.bootstrapFallbackAlgLibrary();
    const current = new Map((await storage.getBackupAlgLibraryEntries()).map((row) => [row.id, row]));
    assert.equal(current.get(personal.id).memo_word, "Edited");
    assert.equal(current.get(workbook.id).memo_word, "Disc");
    await db.exec(`
      CREATE FUNCTION deny_updates() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'Rejected write'; END
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER keep_entry BEFORE UPDATE ON alg_library_entries
        FOR EACH ROW EXECUTE FUNCTION deny_updates();
    `);
    await assert.rejects(storage.updateAlgLibraryEntry(personal.id, { alg: "F2" }), /Rejected write/);
    await assert.rejects(storage.updateAlgLibraryMemo(workbook.id, "Wrong"), /Rejected write/);
    const refs = [{ pieceType: "edge", caseCode: "AB" }];
    await assert.rejects(storage.markAlgLibraryEntriesSeen(refs), /Rejected write/);
    await db.exec("DROP TRIGGER keep_entry ON alg_library_entries");
    const changed = await storage.updateAlgLibraryEntry(personal.id, { description: "", alg: "U' R2" });
    assert.equal(changed.description, "");
    assert.equal(changed.memo_word, "Edited");
    assert.deepEqual(changed.alternate_algs, ["U2 R"]);
    const recent = "2026-10-01T09:10:11Z";
    await storage.markAlgLibraryEntriesSeen(refs, recent);
    await storage.markAlgLibraryEntriesSeen(refs, "2026-08-01T00:00:00Z");
    const row = (await db.query("SELECT * FROM alg_library_entries WHERE id = $1", [personal.id])).rows[0];
    assert.equal(row.comm_notation, "");
    assert.equal(row.expanded_alg, "U' R2");
    assert.equal(row.last_seen_at.getTime(), Date.parse(recent));
    // Prior releases left the legacy alias untouched after clearing the
    // description. A completed v9 database must retain the user's choice.
    await db.query("UPDATE alg_library_entries SET comm_notation = 'stale' WHERE id = $1", [personal.id]);
    await db.exec("UPDATE app_meta SET value_json = '9' WHERE key = 'schema_version'");
    const upgraded = loadStorageModule(db);
    const after = (await upgraded.getBackupAlgLibraryEntries()).find((entry) => entry.id === personal.id);
    assert.equal(after.description, "");
    assert.equal(await upgraded.getLocalAppMetaValue("schema_version"), 10);
    await db.query("DELETE FROM alg_library_entries WHERE id = $1", [workbook.id]);
    await assert.rejects(storage.updateAlgLibraryMemo(workbook.id, "Wrong"), /could not be found/);
    assert.equal(cache.get("jbld-local-alg-library"), fallback);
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

test("compact session moves replay atomically across batches without rewriting recordings or comms", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "jbld-split-"));
  let db = new PGlite(dir);
  const storage = loadStorageModule(db);
  const { applySessionChanges } = loadStorageModule(db, "utils/sessionChanges");
  const solves = Array.from({ length: 1030 }, (_, i) => ({ id: "solve-" + i, date: i + 1, time_solve: 30 }));
  Object.assign(solves[1], {
    DNF: true, dnf_reason: "Wrong Memo", recordingContext: { startedAt: 2, parserVersion: "v2" },
    comm_stats: [{ phase: "edge", alg: "R U" }], move_timeline: [{ notation: "R", time_offset: 0.5 }],
  });
  const original = { sessions: [{ id: "old", createdAt: 1, solves }], activeSessionId: "old" };
  const split = {
    sessions: [{ id: "a", createdAt: 2 }, { id: "b", createdAt: 3 }], activeSessionId: "b",
    solves: [], deletedSolveIds: [], deletedSessionIds: [],
    movedSolves: solves.slice(1).map(({ id }, i) => ({ id, sessionId: i % 2 ? "b" : "a" })),
  };
  try {
    await storage.persistDatasetToDatabase(original);
    const before = await storage.loadDatasetFromDatabase();
    const overlay = applySessionChanges(before, [split, split]);
    assert.equal(overlay.sessions[1].solves[0], before.sessions[0].solves[1]);
    assert.deepEqual(overlay.sessions.map((session) => session.solves.length), [1, 515, 514]);
    const summary = { sessions: [{ id: "old", solves: [], incomplete: true }] };
    assert.equal(applySessionChanges(summary, [split]).sessions.flatMap((session) => session.solves).length, 0);

    // Fail the last batch after earlier groups have already changed ownership.
    const invalid = JSON.parse(JSON.stringify(split));
    invalid.movedSolves[invalid.movedSolves.length - 1].sessionId = "absent";
    await assert.rejects(storage.persistSessionChangesToDatabase([invalid]), { code: "23503" });
    assert.deepEqual(await storage.loadDatasetFromDatabase(), before);

    await db.exec(`
      CREATE FUNCTION reject_rewrite() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'Unexpected recording rewrite'; END
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER protect_comms BEFORE DELETE OR UPDATE ON solve_comms
        FOR EACH ROW EXECUTE FUNCTION reject_rewrite();
      CREATE TRIGGER protect_solves BEFORE DELETE OR UPDATE OF result_json, move_timeline_json ON solves
        FOR EACH ROW EXECUTE FUNCTION reject_rewrite();
    `);
    await storage.persistSessionChangesToDatabase([split]);
    await storage.persistSessionChangesToDatabase([split]);
    await db.close();
    db = new PGlite(dir);
    const restoredStorage = loadStorageModule(db);
    const reopened = await restoredStorage.loadDatasetFromDatabase();
    assert.equal(reopened.activeSessionId, "b");
    assert.deepEqual(reopened.sessions.map((session) => session.solves), overlay.sessions.map((session) => session.solves));
    assert.equal((await db.query("SELECT solve_id FROM solve_comms")).rows[0].solve_id, "solve-1");

    // Removing an emptied source must not cascade to its last moved solve.
    const finish = {
      sessions: [], solves: [], deletedSolveIds: [], deletedSessionIds: ["old"],
      movedSolves: [{ id: "solve-0", sessionId: "a" }],
    };
    const merged = applySessionChanges(reopened, [finish]);
    assert.deepEqual(merged.sessions.map((session) => session.solves.length), [516, 514]);
    await restoredStorage.persistSessionChangesToDatabase([finish]);
    assert.deepEqual(await restoredStorage.loadDatasetFromDatabase(), merged);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("v4 personal library survives restore, reopen, seed updates and pinning without rewriting edits", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "jbld-library-test-"));
  let db = new PGlite(dir);
  let storage = loadStorageModule(db);
  const seeds = loadStorageModule(db, "data/bundledAlgLibrary").getBundledAlgLibraryEntries();
  const { readSolveBackup } = loadStorageModule(db, "utils/solveBackup");
  const snapshot = async () => JSON.parse(JSON.stringify(await storage.getBackupAlgLibraryEntries()));
  try {
    await storage.replaceBundledAlgLibraryEntries(seeds);
    const entries = await snapshot();
    const ne = entries.find((row) => row.id === "edge-ne");
    Object.assign(ne, { description: "[L' F' : [E , L2]]", alg: "L' F' E L2 E' L2 F L",
      memo_word: "", notes: "", alternate_algs: ["U R", "D  U", "U R"] });
    Object.assign(entries.find((row) => row.id === "parity-x"), { memo_word: null, notes: null });
    Object.assign(entries.find((row) => row.id === "edge-sm"), { alg: "M2'", description: "M2' : (U M U M')2" });
    const backup = await readSolveBackup({ text: async () => JSON.stringify({
      version: 4, sessions: [{ id: "a", solves: [] }], algLibrary: { entries },
    }) });
    await storage.restoreBackupToDatabase(backup);
    const restored = await snapshot();
    const content = (rows) => rows.map(({ updated_at, ...fields }) => fields);
    assert.deepEqual(content(restored), content(entries));
    await db.exec("DELETE FROM app_meta WHERE key = 'repaired_library_algorithms_v2'");
    await db.close();
    db = new PGlite(dir);
    storage = loadStorageModule(db);
    const incoming = seeds.map((entry) => ({ ...entry, notes: "Future seed" }));
    await storage.replaceBundledAlgLibraryEntries(incoming, { previousEntries: seeds });
    assert.deepEqual(await snapshot(), restored);
    assert.deepEqual(await storage.getPersonalLibraryStatus(), { pinned: false, count: entries.length });
    const [read] = await storage.getAlgLibraryEntriesForCases([{ pieceType: "edge", caseCode: "NE" }]);
    assert.equal(read.alg, ne.alg);
    assert.equal(read.description, ne.description);
    assert.equal(read.memo_word, "");
    assert.deepEqual(read.alternate_algs, ne.alternate_algs);
    const parity = await storage.getAlgLibraryEntries({ pieceType: "parity" });
    assert.equal(parity.entries.find((row) => row.id === "parity-x").memo_word, null);
    await assert.rejects(storage.pinPersonalLibrary(entries.map((row) => row === ne
      ? { ...row, alternate_algs: [] } : row)), { code: "PERSONAL_LIBRARY_EXISTS" });
    await storage.markAlgLibraryEntriesSeen([{ pieceType: "edge", caseCode: "NE" }], "2027-01-02");
    const reviewed = await snapshot();
    assert.deepEqual(await storage.pinPersonalLibrary(entries, { requireMatch: true }), { pinned: true, count: entries.length });
    await storage.pinPersonalLibrary(entries);
    assert.deepEqual(await snapshot(), reviewed);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an empty device pins a personal library before automatic seeds or stale fallback migration", async () => {
  const db = new PGlite();
  await db.waitReady;
  const previousWindow = globalThis.window;
  const entry = { id: "edge-ab", pieceType: "edge", caseCode: "AB", alg: "R U", memoWord: "Abe" };
  const fallback = JSON.stringify([{ ...entry, id: "edge-cd", caseCode: "CD" }]);
  globalThis.window = { localStorage: { getItem: (key) => key === "jbld-local-alg-library" ? fallback : null } };
  try {
    const storage = loadStorageModule(db);
    assert.deepEqual(await storage.pinPersonalLibrary([entry]), { pinned: true, count: 1 });
    await storage.bootstrapFallbackAlgLibrary();
    await storage.replaceBundledAlgLibraryEntries([{ ...entry, id: "edge-ef", caseCode: "EF" }]);
    await storage.updateAlgLibraryEntry(entry.id, { alg: "U2" });
    const saved = await storage.getBackupAlgLibraryEntries();
    assert.deepEqual(saved.map((row) => [row.id, row.alg, row.memo_word]), [["edge-ab", "U2", "Abe"]]);
  } finally {
    globalThis.window = previousWindow;
    await db.close();
  }
});

test("pinning a personal library protects device edits, rolls back failures and keeps histories", async () => {
  const db = new PGlite();
  const storage = loadStorageModule(db);
  const seeds = loadStorageModule(db, "data/bundledAlgLibrary").getBundledAlgLibraryEntries();
  const personal = [{
    id: "edge-ne", piece_type: "edge", case_code: "NE", row_index: 25, sheet_name: "bundled-edges.csv",
    description: "", alg: "U R", category: null, notes: "", memo_word: "", alternate_algs: ["R  U", "R U"],
    last_seen_at: "2026-04-05T00:00:00.000Z", updated_at: "2026-04-02T00:00:00.000Z",
  }];
  try {
    assert.deepEqual(await storage.getPersonalLibraryStatus(), { pinned: false, count: 0 });
    await storage.restoreBackupToDatabase({
      sessions: [{ id: "a", solves: [{ id: "s", date: 10 }] }], practiceSolves: [{ id: "p", date: 10 }],
    });
    const history = await storage.loadDatasetFromDatabase();
    const practice = await storage.loadPracticeSolvesFromDatabase();
    await storage.replaceBundledAlgLibraryEntries(seeds);
    const bundled = await storage.getBackupAlgLibraryEntries();
    await assert.rejects(storage.pinPersonalLibrary([]), { code: "INVALID_PERSONAL_LIBRARY" });
    await assert.rejects(storage.pinPersonalLibrary([...personal, ...personal]), { code: "INVALID_PERSONAL_LIBRARY" });
    await assert.rejects(storage.pinPersonalLibrary(personal, { requireMatch: true }), { code: "PERSONAL_LIBRARY_EXISTS" });
    assert.deepEqual(await storage.getBackupAlgLibraryEntries(), bundled);
    assert.deepEqual(await storage.getPersonalLibraryStatus(), { pinned: false, count: bundled.length });
    await storage.updateAlgLibraryMemo("edge-ne", "");
    await assert.rejects(storage.pinPersonalLibrary(personal), { code: "PERSONAL_LIBRARY_EXISTS" });
    await storage.replaceBundledAlgLibraryEntries(seeds, { reset: true });
    await db.exec("ALTER TABLE alg_library_entries ADD CONSTRAINT reject_pin CHECK (notes <> 'fail')");
    await assert.rejects(storage.pinPersonalLibrary([{ ...personal[0], notes: "fail" }]), /reject_pin/);
    assert.deepEqual(await storage.getPersonalLibraryStatus(), { pinned: false, count: bundled.length });
    assert.deepEqual(await storage.pinPersonalLibrary(personal), { pinned: true, count: 1 });
    const reopened = loadStorageModule(db);
    assert.deepEqual(await reopened.getPersonalLibraryStatus(), { pinned: true, count: 1 });
    await reopened.replaceBundledAlgLibraryEntries(seeds);
    await assert.rejects(reopened.replaceBundledAlgLibraryEntries(seeds, { reset: true }), { code: "PERSONAL_LIBRARY_PINNED" });
    assert.deepEqual(JSON.parse(JSON.stringify(await reopened.getBackupAlgLibraryEntries())), personal);
    await reopened.updateAlgLibraryMemo("edge-ne", "Revised");
    await assert.rejects(reopened.pinPersonalLibrary(personal), { code: "PERSONAL_LIBRARY_EXISTS" });
    assert.equal((await reopened.getBackupAlgLibraryEntries())[0].memo_word, "Revised");
    assert.deepEqual(await reopened.loadDatasetFromDatabase(), history);
    assert.deepEqual(await reopened.loadPracticeSolvesFromDatabase(), practice);
  } finally {
    await db.close();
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
    await storage.replaceBundledAlgLibraryEntries(entries, { reset: true });
    assert.equal((await storage.getBackupAlgLibraryEntries()).find((row) => row.id === "parity-x").alg,
      byId.get("parity-x").alg);
  } finally {
    await db.close();
  }
});
