/* eslint-env es2021, node */
// node website/scripts/verify-phone-backup.cjs <phone-export.json>
// A successful report describes exactly the bytes read, even if the input
// file is later replaced. The caller must compare its digest before pinning.
const { createHash } = require("node:crypto");
const { constants } = require("node:fs");
const { open } = require("node:fs/promises");
const path = require("node:path");
const { isDeepStrictEqual: equal } = require("node:util");
const { compileFunction } = require("node:vm");
const { inspect } = require("../../homelab/archive.cjs");

// Use the same module substitution as practice-storage.test.cjs. Only
// the browser database location changes. Never load code from the export.
function appModules(db) {
  const babel = require("@babel/core");
  const modules = new Map();
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename);
    const mod = { exports: {} };
    modules.set(filename, mod.exports);
    const { code } = babel.transformFileSync(filename, {
      babelrc: false, configFile: false, compact: true,
      plugins: [require.resolve("@babel/plugin-transform-modules-commonjs")],
    });
    const localRequire = (name) => {
      if (name === "@electric-sql/pglite/dist/index.cjs") {
        return { PGlite: function MemoryDatabase() { return db; } };
      }
      return name.startsWith(".") ? load(path.resolve(path.dirname(filename), name + ".js")) : require(name);
    };
    compileFunction(code, ["require", "module", "exports"], { filename })(localRequire, mod, mod.exports);
    return mod.exports;
  }
  return (name) => load(path.resolve(__dirname, "../src", name + ".js"));
}

function check(condition) {
  if (!condition) throw new Error("Restore mismatch");
}

async function checkHistory(storage, backup) {
  const { sessions, activeSessionId } = await storage.loadDatasetFromDatabase();
  check(activeSessionId === backup.activeSessionId && sessions.length === backup.sessions.length);
  const saved = new Map(sessions.map((s) => [s.id, s]));
  for (const session of backup.sessions) {
    const result = saved.get(session.id);
    check(result?.name === session.name && result.archived === Boolean(session.archived));
    check(equal(result.tags, session.tags ?? []));
    // Database reads are chronological. Compare membership within each
    // session so swapped solves cannot pass a global count or ID check.
    const solves = new Map(result.solves.map((solve) => [solve.id, solve]));
    check(result.solves.length === session.solves.length);
    for (const solve of session.solves) {
      const restored = solves.get(solve.id);
      check(restored);
      for (const field of ["recordingContext", "move_timeline", "comm_stats", "recommendationOverrides"]) {
        if (solve[field] != null) check(equal(restored[field], solve[field]));
      }
    }
  }
  check(equal(await storage.loadPracticeSolvesFromDatabase(), backup.practiceSolves));
}

// Keep this independent of the importer. In particular, a cleared memo
// word must survive even when a legacy alias or bundled default exists.
function authored(row) {
  return {
    id: row.id, piece_type: row.piece_type ?? row.pieceType, case_code: row.case_code ?? row.caseCode,
    sheet_name: row.sheet_name ?? row.sheetName ?? null, row_index: row.row_index ?? row.rowIndex ?? null,
    description: row.description ?? row.notation ?? row.comm_notation ?? "",
    alg: row.alg ?? row.expandedAlg ?? row.expanded_alg,
    memo_word: Object.hasOwn(row, "memo_word") ? row.memo_word : row.memoWord ?? row.memo ?? null,
    category: row.category ?? null, notes: row.notes ?? null,
    alternate_algs: row.alternate_algs ?? row.alternateAlgs ?? [],
  };
}

function checkLibrary(expected, actual) {
  const restored = new Map(actual.map((row) => [row.id, row]));
  check(actual.length === expected.length && restored.size === expected.length);
  for (const row of expected) {
    const result = restored.get(row.id);
    check(result && equal(authored(result), authored(row)));
    const seen = row.last_seen_at ?? row.lastSeenAt ?? row.lastSeen;
    if (seen != null) check(new Date(result.last_seen_at).getTime() === new Date(seen).getTime());
  }
}

function compareSeed(seed, restored) {
  const key = (row) => JSON.stringify([row.piece_type, row.case_code]);
  const defaults = new Map(seed.map((row) => [key(row), row]));
  const fields = {
    algorithms: "alg", memoWords: "memo_word", alternates: "alternate_algs",
    descriptions: "description", categories: "category", notes: "notes",
  };
  const counts = { changedCases: 0, customCases: 0 };
  for (const name of Object.keys(fields)) counts[name] = 0;
  for (const row of restored) {
    const original = defaults.get(key(row));
    if (!original) counts.customCases++;
    let changed = !original;
    for (const [name, field] of Object.entries(fields)) {
      const blank = field === "alternate_algs" ? [] : "";
      if (!equal(row[field] ?? blank, original?.[field] ?? blank)) {
        counts[name]++;
        changed = true;
      }
    }
    if (changed) counts.changedCases++;
    defaults.delete(key(row));
  }
  return { ...counts, missingCases: defaults.size };
}

async function checkReviews(app, storage, backup) {
  const { normalizeMemoReviews } = app("utils/memoDrill");
  const { normalizeLibraryPreferences } = app("utils/libraryPreferences");
  check(equal(normalizeMemoReviews(backup.memoReviews), backup.memoReviews));
  const prefs = normalizeLibraryPreferences(backup.libraryPreferences);
  for (const field of ["saved", "version"]) {
    if (Object.hasOwn(backup.libraryPreferences, field)) check(equal(prefs[field], backup.libraryPreferences[field]));
  }
  // The app fills missing filter defaults on first use.
  const lastUsed = backup.libraryPreferences.lastUsed;
  if (lastUsed != null) {
    check(typeof lastUsed === "object" && !Array.isArray(lastUsed));
    for (const [field, value] of Object.entries(lastUsed)) check(equal(prefs.lastUsed[field], value));
  }
  const { attempts, progress } = backup.drill;
  const { drillBackup } = app("utils/solveBackup");
  check(equal(drillBackup(attempts, progress), backup.drill));
  if (!progress) return;
  const { normalizeAlgLibraryCaseCode } = app("utils/algLibrarySpecialCases");
  const key = ({ piece_type, case_code }) => JSON.stringify([piece_type, normalizeAlgLibraryCaseCode(piece_type, case_code)]);
  const refs = [...progress.queue, ...progress.reviewEntries, progress.currentEntry,
    progress.nextEntry, progress.lastCommEntry].filter(Boolean);
  const entries = await storage.getAlgLibraryEntriesForCases(refs.map((r) => ({
    pieceType: r.piece_type, caseCode: r.case_code,
  })));
  const byCase = new Map(entries.map((row) => [key(row), row]));
  check(refs.every((ref) => byCase.has(key(ref))));
  check(progress.queue.every((ref) => byCase.get(key(ref)).alg?.trim()));
}

let stage = "reading the export";
async function verify() {
  check(process.argv.length === 3);
  const file = await open(process.argv[2], constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let raw;
  try {
    check((await file.stat()).isFile());
    raw = await file.readFile();
  } finally {
    await file.close();
  }
  stage = "checking the export format";
  const { counts, entries } = inspect(raw);
  const id = createHash("sha256").update(raw).digest("hex");
  stage = "opening the isolated database";
  const { PGlite } = require("@electric-sql/pglite");
  const db = new PGlite();
  try {
    const app = appModules(db);
    const storage = app("utils/localDatabase");
    const { readSolveBackup } = app("utils/solveBackup");
    const { getBundledAlgLibraryEntries } = app("data/bundledAlgLibrary");
    stage = "reading the phone backup";
    const backup = await readSolveBackup({ text: async () => raw.toString("utf8") });
    check(backup.drill.attempts.length === counts.drills);
    stage = "loading the bundled library";
    const bundled = getBundledAlgLibraryEntries();
    await storage.replaceBundledAlgLibraryEntries(bundled);
    const seed = await storage.getBackupAlgLibraryEntries();
    check(seed.length);
    // Start with no rows so seed data cannot hide a dropped case.
    await db.exec("TRUNCATE alg_library_entries");
    stage = "restoring the phone export";
    await storage.restoreBackupToDatabase(backup);
    stage = "checking solve history";
    await checkHistory(storage, backup);
    stage = "checking library entries";
    const restored = await storage.getBackupAlgLibraryEntries();
    checkLibrary(entries, restored);
    stage = "checking reviews and preferences";
    await checkReviews(app, storage, backup);
    stage = "checking the personal library pin";
    await storage.pinPersonalLibrary(entries, { requireMatch: true });
    await storage.replaceBundledAlgLibraryEntries(bundled);
    check((await storage.getPersonalLibraryStatus()).pinned);
    checkLibrary(entries, await storage.getBackupAlgLibraryEntries());
    counts.memoReviews = Object.keys(backup.memoReviews).length;
    counts.pausedQueue = backup.drill.progress?.queue.length ?? 0;
    return { id, counts, differences: compareSeed(seed, restored) };
  } finally {
    await db.close();
  }
}

verify().then((report) => console.log(JSON.stringify(report))).catch(() => {
  // Input paths, parser messages, SQL parameters and assertions can all
  // include private data. Only the fixed stage name is safe to print.
  console.error("Phone backup verification failed while " + stage + ".");
  process.exitCode = 1;
});
