import { buildCaseKey } from "./commIdentity";
import { applyPracticeRecovery } from "./practiceRecovery";
import { isDnfValue } from "./solveAverages";
import { getBundledAlgLibraryEntries, getPreviousBundledAlgLibraryEntries } from "../data/bundledAlgLibrary";
import { pgliteVersion } from "../data/databaseRuntime";
import { repairStoredLibraryCase } from "./algLibraryNotation";
import {
  getAlgLibraryCaseLookupCodes,
  getDefaultAlgLibraryMemoWord,
  getAlgLibrarySearchAliases,
  getAlgLibrarySearchNeedles,
} from "./algLibrarySpecialCases";

const DATABASE_PATH = "idb://jbld-local-db";
// Version 9 wrote its marker before completing all library column changes.
// Starting with 10, the schema marker commits together with the last DDL.
const SCHEMA_VERSION = 10;
const HISTORY_PAGE_SIZE = 32;
const LOCAL_APP_META_KEY = "jbld-local-app-meta";
const LOCAL_ALG_LIBRARY_KEY = "jbld-local-alg-library";
const LIBRARY_MODE_KEY = "personal_library_mode";
export const HOME_BACKUP_DEVICE_KEY = "homelab_backup_device_v1";
export const DEFAULT_ALG_LAST_SEEN_AT = "2026-01-01T00:00:00.000Z";

let dbPromise = null;
let migrationPromise = null;

function resolvePGliteConstructor(moduleExports, visited = new WeakSet()) {
  if (!moduleExports) {
    return null;
  }

  if (typeof moduleExports === "function") {
    return moduleExports;
  }

  if (typeof moduleExports !== "object") {
    return null;
  }

  if (visited.has(moduleExports)) {
    return null;
  }
  visited.add(moduleExports);

  if (typeof moduleExports.PGlite === "function") {
    return moduleExports.PGlite;
  }

  if (moduleExports.default) {
    const nestedDefault = resolvePGliteConstructor(moduleExports.default, visited);
    if (nestedDefault) {
      return nestedDefault;
    }
  }

  const keys = Array.from(new Set([
    ...Object.keys(moduleExports),
    ...Object.getOwnPropertyNames(moduleExports),
  ]));

  for (const key of keys) {
    const value = moduleExports[key];
    if (typeof value === "function" && (key === "PGlite" || value.name === "PGlite")) {
      return value;
    }
  }

  for (const key of keys) {
    const nestedValue = moduleExports[key];
    if (nestedValue && typeof nestedValue === "object") {
      const nestedConstructor = resolvePGliteConstructor(nestedValue, visited);
      if (nestedConstructor) {
        return nestedConstructor;
      }
    }
  }

  return null;
}

function describeModuleShape(moduleExports) {
  if (!moduleExports) {
    return "(none)";
  }

  if (typeof moduleExports !== "object" && typeof moduleExports !== "function") {
    return typeof moduleExports;
  }

  const topLevelKeys = Array.from(new Set([
    ...Object.keys(moduleExports),
    ...Object.getOwnPropertyNames(moduleExports),
  ]));

  const defaultValue = moduleExports.default;
  const defaultKeys =
    defaultValue && (typeof defaultValue === "object" || typeof defaultValue === "function")
      ? Array.from(new Set([
          ...Object.keys(defaultValue),
          ...Object.getOwnPropertyNames(defaultValue),
        ]))
      : [];

  return `top-level keys: ${topLevelKeys.join(", ") || "(none)"}; default keys: ${
    defaultKeys.join(", ") || "(none)"
  }`;
}

async function loadPGliteConstructor() {
  const loadErrors = [];
  if (typeof document !== "undefined") {
    try {
      const url = new URL(`${process.env.PUBLIC_URL || "."}/pglite/${pgliteVersion}/index.js`, document.baseURI);
      const moduleExports = await import(/* webpackIgnore: true */ url.href);
      return moduleExports.PGlite;
    } catch (error) {
      loadErrors.push(`native browser runtime: ${error.message}`);
    }
  }

  try {
    // Node tools use CommonJS; browsers load the native ESM runtime above.
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const requiredModule = require("@electric-sql/pglite/dist/index.cjs");
    const requiredConstructor = resolvePGliteConstructor(requiredModule);
    if (requiredConstructor) {
      return requiredConstructor;
    }
    loadErrors.push(`require(@electric-sql/pglite/dist/index.cjs): ${describeModuleShape(requiredModule)}`);
  } catch (error) {
    loadErrors.push(
      `require(@electric-sql/pglite/dist/index.cjs): ${
        error && error.message ? error.message : String(error)
      }`
    );
  }

  try {
    const moduleExports = await import("@electric-sql/pglite/dist/index.cjs");
    const importedConstructor = resolvePGliteConstructor(moduleExports);
    if (importedConstructor) {
      return importedConstructor;
    }
    loadErrors.push(`import(@electric-sql/pglite/dist/index.cjs): ${describeModuleShape(moduleExports)}`);
  } catch (error) {
    loadErrors.push(
      `import(@electric-sql/pglite/dist/index.cjs): ${
        error && error.message ? error.message : String(error)
      }`
    );
  }

  throw new Error(
    `PGlite could not be loaded in this browser. ${loadErrors.join(" | ")}`
  );
}

function safeJsonParse(value, fallbackValue) {
  if (!value || typeof value !== "string") {
    return fallbackValue;
  }

  try {
    return JSON.parse(value);
  } catch (_error) {
    return fallbackValue;
  }
}

function normalizeAlternateAlgs(value = []) {
  let source = value;
  if (typeof source === "string") {
    const parsed = safeJsonParse(source, null);
    source = Array.isArray(parsed) ? parsed : source.split(/\r?\n/);
  }

  if (!Array.isArray(source)) {
    source = [];
  }

  const seen = new Set();
  const alternates = [];
  source.forEach((alg) => {
    const text = String(alg || "").trim().replace(/\s+/g, " ");
    if (!text || seen.has(text)) {
      return;
    }
    seen.add(text);
    alternates.push(text);
  });

  return alternates;
}

// JSON snapshots and SQL rows already contain the user's ordered choices.
// Only old plain-text lists need parsing and deduplication.
function storedAlternates(value) {
  const parsed = typeof value === "string" ? safeJsonParse(value, null) : value;
  return Array.isArray(parsed) ? [...parsed] : normalizeAlternateAlgs(value);
}

function hasWindowStorage() {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function readLocalJson(key, fallbackValue) {
  if (!hasWindowStorage()) {
    return fallbackValue;
  }

  try {
    const rawValue = window.localStorage.getItem(key);
    return rawValue === null ? fallbackValue : safeJsonParse(rawValue, fallbackValue);
  } catch (_error) {
    return fallbackValue;
  }
}

function writeLocalJson(key, value) {
  if (!hasWindowStorage()) {
    return;
  }

  window.localStorage.setItem(key, JSON.stringify(value));
}

function normalizeAlgLibraryEntry(entry = {}) {
  const pieceType = entry.piece_type || entry.pieceType || "unknown";
  const caseCode = entry.case_code || entry.caseCode || "";
  const rowIndex = entry.row_index ?? entry.rowIndex;
  const lastSeenAt = toIsoDate(
    entry.last_seen_at || entry.lastSeenAt || entry.lastSeen,
    DEFAULT_ALG_LAST_SEEN_AT
  );
  return {
    id: String(entry.id || ""),
    piece_type: pieceType === "corner_memo" ? "corner" : pieceType === "edge_memo" ? "edge" : pieceType,
    sheet_name: entry.sheet_name ?? entry.sheetName ?? null,
    row_index: rowIndex != null && Number.isFinite(Number(rowIndex)) ? Number(rowIndex) : null,
    case_code: caseCode,
    description: entry.description ?? entry.notation ?? entry.comm_notation ?? "",
    alg: entry.alg ?? entry.expandedAlg ?? entry.expanded_alg ?? "",
    memo_word: entry.memo_word !== undefined ? entry.memo_word : entry.memoWord ?? entry.memo ?? null,
    category: entry.category ?? null,
    notes: entry.notes ?? null,
    alternate_algs: storedAlternates(entry.alternate_algs ?? entry.alternateAlgs),
    last_seen_at: lastSeenAt,
    updated_at: entry.updated_at ?? entry.updatedAt ?? new Date().toISOString(),
  };
}

function isDetachedMemoEntry(entry = {}) {
  const pieceType = entry.piece_type || entry.pieceType || "";
  return pieceType === "corner_memo" || pieceType === "edge_memo";
}

function buildAlgLibraryCaseKey(entry = {}) {
  return `${entry.piece_type || entry.pieceType || "unknown"}:${entry.case_code || entry.caseCode || ""}`;
}

function mergeAlgLibraryEntries(entries = []) {
  const mergedEntries = new Map();
  const detachedMemoByKey = new Map();

  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    if (!entry) {
      return;
    }

    if (isDetachedMemoEntry(entry)) {
      const normalizedEntry = normalizeAlgLibraryEntry(entry);
      const caseKey = buildAlgLibraryCaseKey(normalizedEntry);
      const memoWord = normalizedEntry.memo_word || normalizedEntry.description || null;
      if (memoWord) {
        detachedMemoByKey.set(caseKey, memoWord);
      }
      return;
    }

    // Apply historical corrections only to legacy imports and seed data.
    // Never "repair" a user's choice while reading the current library.
    const normalizedEntry = normalizeAlgLibraryEntry(entry);
    const { piece_type, case_code, description, alg } = normalizedEntry;
    Object.assign(normalizedEntry, repairStoredLibraryCase(piece_type, case_code, description, alg));
    normalizedEntry.memo_word ||= getDefaultAlgLibraryMemoWord(piece_type, case_code) || null;
    const caseKey = buildAlgLibraryCaseKey(normalizedEntry);
    const existingEntry = mergedEntries.get(caseKey);
    const existingLastSeenAt = existingEntry ? normalizeAlgLibraryEntry(existingEntry).last_seen_at : null;
    const alternateAlgs = normalizeAlternateAlgs([
      ...normalizeAlternateAlgs(existingEntry && existingEntry.alternate_algs),
      ...normalizeAlternateAlgs(normalizedEntry.alternate_algs),
    ]);
    mergedEntries.set(caseKey, {
      ...existingEntry,
      ...normalizedEntry,
      id:
        normalizedEntry.id ||
        (existingEntry && existingEntry.id) ||
        `${normalizedEntry.piece_type}-${String(normalizedEntry.case_code || "").toLowerCase()}`,
      memo_word:
        normalizedEntry.memo_word ||
        (existingEntry && existingEntry.memo_word) ||
        detachedMemoByKey.get(caseKey) ||
        null,
      last_seen_at:
        existingLastSeenAt && existingLastSeenAt > normalizedEntry.last_seen_at
          ? existingLastSeenAt
          : normalizedEntry.last_seen_at,
      alternate_algs: alternateAlgs,
    });
  });

  detachedMemoByKey.forEach((memoWord, caseKey) => {
    const existingEntry = mergedEntries.get(caseKey);
    if (existingEntry && !existingEntry.memo_word) {
      mergedEntries.set(caseKey, {
        ...existingEntry,
        memo_word: memoWord,
      });
    }
  });

  return sortAlgLibraryEntries([...mergedEntries.values()]);
}

function readFallbackAppMeta() {
  return readLocalJson(LOCAL_APP_META_KEY, {});
}

function writeFallbackAppMeta(meta) {
  writeLocalJson(LOCAL_APP_META_KEY, meta);
}

function readFallbackAlgLibraryEntries() {
  const entries = readLocalJson(LOCAL_ALG_LIBRARY_KEY, []);
  return mergeAlgLibraryEntries(Array.isArray(entries) ? entries : []);
}

function writeFallbackAlgLibraryEntries(entries) {
  writeLocalJson(
    LOCAL_ALG_LIBRARY_KEY,
    mergeAlgLibraryEntries(Array.isArray(entries) ? entries : [])
  );
}

function sortAlgLibraryEntries(entries = []) {
  return [...entries].sort((a, b) => {
    const pieceCompare = String(a.piece_type || "").localeCompare(String(b.piece_type || ""));
    if (pieceCompare !== 0) {
      return pieceCompare;
    }

    const caseCompare = String(a.case_code || "").localeCompare(String(b.case_code || ""));
    if (caseCompare !== 0) {
      return caseCompare;
    }

    return (Number(a.row_index) || 0) - (Number(b.row_index) || 0);
  });
}

function filterAlgLibraryEntries(entries = [], { pieceType = "all", search = "", limit = 200 } = {}) {
  const normalizedSearch = String(search || "").trim().toLowerCase();
  const searchNeedles = getAlgLibrarySearchNeedles(normalizedSearch);
  const filteredEntries = (Array.isArray(entries) ? entries : []).filter((entry) => {
    if (pieceType !== "all" && entry.piece_type !== pieceType) {
      return false;
    }

    if (!normalizedSearch) {
      return true;
    }

    const aliases = getAlgLibrarySearchAliases(entry).map((value) => value.toLowerCase());
    return searchNeedles.length
      ? aliases.some((alias) => searchNeedles.some((needle) => alias.includes(needle)))
      : aliases.some((alias) => alias.includes(normalizedSearch));
  });

  return sortAlgLibraryEntries(filteredEntries).slice(0, Math.max(1, Number(limit) || 200));
}

function splitMoves(algText = "") {
  return String(algText)
    .trim()
    .split(/\s+/)
    .map((move) => move.trim())
    .filter(Boolean);
}

function toIsoDate(value, fallback = new Date().toISOString()) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? fallback : parsed.toISOString();
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  return fallback;
}

function toTimestamp(value, fallback = Date.now()) {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.getTime();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.getTime();
    }
  }

  return fallback;
}

function quoteSqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function optionalNumber(value) {
  return value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
}

// Older imported comms can have malformed offsets. Keep the reconstruction
// verbatim, and only index values representable in a PostgreSQL integer.
function positiveIndex(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
}

function summarizeSpecialCounts(commStats) {
  return (Array.isArray(commStats) ? commStats : []).reduce(
    (acc, comm) => {
      if (comm && comm.phase === "parity") {
        acc.parity += 1;
      }
      if (comm && comm.special_type === "flip") {
        acc.flip += 1;
      }
      if (comm && (comm.special_type === "twist" || comm.special_type === "rotation")) {
        acc.twist += 1;
      }
      return acc;
    },
    { parity: 0, flip: 0, twist: 0 }
  );
}

function buildSolveRow(solve, sessionId) {
  const moveTimeline = Array.isArray(solve && solve.move_timeline) ? solve.move_timeline : [];
  const commStats = Array.isArray(solve && solve.comm_stats) ? solve.comm_stats : [];
  const solveAlg = solve && solve.solve ? solve.solve : "";
  const moveCount = moveTimeline.length || splitMoves(solveAlg).length;
  const execTime = optionalNumber(solve.exe_time);
  const specialCounts = summarizeSpecialCounts(commStats);

  return {
    id: String(solve.id),
    session_id: String(sessionId),
    recorded_at: toIsoDate(solve && solve.date),
    updated_at: toIsoDate((solve && solve.updatedAt) || (solve && solve.date)),
    time_total: Number(solve && solve.time_solve) || 0,
    time_memo: optionalNumber(solve.memo_time),
    time_exec: execTime,
    fluidness: optionalNumber(solve.fluidness),
    move_count: moveCount,
    alg_count: commStats.filter((comm) => comm && comm.phase !== "unknown").length,
    tps: Number.isFinite(execTime) && execTime > 0 ? Number((moveCount / execTime).toFixed(3)) : null,
    success: !isDnfValue(solve && solve.DNF),
    dnf: isDnfValue(solve && solve.DNF),
    scramble: solve && solve.scramble ? solve.scramble : "",
    solve_alg: solveAlg,
    txt_solve: solve && solve.txt_solve ? solve.txt_solve : "",
    link: solve && solve.link ? solve.link : null,
    cube_orientation: solve && solve.cube_orientation ? solve.cube_orientation : null,
    parse_error: solve && solve.parseError ? solve.parseError : null,
    parse_version: solve.recordingContext?.parserVersion || "local-v1",
    parity_count: specialCounts.parity,
    flip_count: specialCounts.flip,
    twist_count: specialCounts.twist,
    result_json: JSON.stringify({
      recordingContext: solve.recordingContext,
      recommendationOverrides: solve.recommendationOverrides,
      manualResult: solve.manualResult,
      dnf_confirmation: solve.dnf_confirmation,
      dnf_reason: solve.dnf_reason || "",
      result_penalty: Number(solve.result_penalty) === 2 ? 2 : 0,
      unpenalized_time: solve.unpenalized_time ?? null,
    }),
    comm_stats_json: JSON.stringify(commStats),
    move_timeline_json: JSON.stringify(moveTimeline),
  };
}

function buildCommRows(solve) {
  const commStats = Array.isArray(solve && solve.comm_stats) ? solve.comm_stats : [];
  const solveId = String(solve.id);

  return commStats.map((comm, index) => {
    const caseKey = buildCaseKey(comm, solve.recordingContext?.settings || {});
    const caseId = `case-${caseKey}`;
    return {
      id: `${solveId}-comm-${index + 1}`,
      solve_id: solveId,
      comm_index: positiveIndex(comm?.comm_index) || index + 1,
      case_id: caseId,
      phase: comm && comm.phase ? comm.phase : "unknown",
      special_type: comm?.special_type === "rotation" ? "twist" : comm?.special_type || null,
      buffer_target: comm && comm.buffer_target ? comm.buffer_target : null,
      target_a: comm && comm.target_a ? comm.target_a : null,
      target_b: comm && comm.target_b ? comm.target_b : null,
      alg_used_text: comm && comm.alg ? comm.alg : "",
      alg_length: positiveIndex(comm?.alg_length) || splitMoves(comm?.alg).length,
      // The timeline starts at the first turn, so the first pause was never measured.
      recog_time: index === 0 ? null : optionalNumber(comm?.recog_time),
      exec_time: optionalNumber(comm?.exec_time),
      move_start_index: positiveIndex(comm?.move_start_index),
      move_end_index: positiveIndex(comm?.move_end_index),
      was_best_alg: null,
      is_recognized: Boolean(comm?.phase && comm.phase !== "unknown"),
      is_success: null, // A recognised move window alone does not prove the intended case.
      raw_comm_json: JSON.stringify(comm && comm.raw_comm ? comm.raw_comm : []),
      canonical_key: caseKey,
    };
  });
}

function buildCaseRows(commRows) {
  const casesById = new Map();

  commRows.forEach((commRow) => {
    if (!commRow || !commRow.case_id) {
      return;
    }

    if (!casesById.has(commRow.case_id)) {
      casesById.set(commRow.case_id, {
        id: commRow.case_id,
        canonical_key: commRow.canonical_key,
        piece_type: commRow.phase,
        buffer: commRow.buffer_target || null,
        canonical_label: [commRow.buffer_target, commRow.target_a, commRow.target_b]
          .filter(Boolean)
          .join(", "),
        special_type: commRow.special_type || null,
        raw_example_json: commRow.raw_comm_json || "[]",
      });
    }
  });

  return [...casesById.values()];
}

function fromSolveRow(row) {
  return {
    id: row.id,
    date: toTimestamp(row.recorded_at),
    updatedAt: toTimestamp(row.updated_at),
    time_solve: row.time_total,
    memo_time: row.time_memo,
    exe_time: row.time_exec,
    fluidness: row.fluidness,
    ...safeJsonParse(row.result_json, {}),
    DNF: Boolean(row.dnf),
    scramble: row.scramble || "",
    solve: row.solve_alg || "",
    txt_solve: row.txt_solve || "",
    link: row.link || null,
    cube_orientation: row.cube_orientation || null,
    comm_stats: safeJsonParse(row.comm_stats_json, []),
    move_timeline: safeJsonParse(row.move_timeline_json, []),
    parseError: row.parse_error || null,
  };
}

function fromSessionRow(row) {
  return {
    id: row.id,
    name: row.name || "Session",
    tags: safeJsonParse(row.tags_json, []),
    archived: Boolean(row.archived),
    puzzleType: row.puzzle_type || "3x3 BLD",
    scrambleType: row.scramble_type || "3x3",
    createdAt: toTimestamp(row.created_at),
    updatedAt: toTimestamp(row.updated_at),
    solves: [],
  };
}

function databaseError(error, stage) {
  // Preserve native DOMException names and PostgreSQL error codes for
  // diagnostics. Some browser exceptions are read-only.
  if (error && typeof error === "object" && Object.isExtensible(error)) {
    error.jbldStage = stage;
    return error;
  }
  const wrapped = new Error(error?.message || String(error));
  wrapped.name = error?.name || "Error";
  wrapped.code = error?.code;
  wrapped.cause = error;
  wrapped.jbldStage = stage;
  return wrapped;
}

async function getDatabase() {
  if (!dbPromise) {
    let stage = "runtime";
    dbPromise = Promise.resolve().then(async () => {
      const PGlite = await loadPGliteConstructor();
      stage = "open";
      const db = new PGlite(DATABASE_PATH);
      await db.waitReady;
      return db;
    }).catch((error) => {
      // A transient open failure should not poison every later save in this tab.
      dbPromise = null;
      throw databaseError(error, stage);
    });
  }

  const db = await dbPromise;
  if (!migrationPromise) {
    migrationPromise = runMigrations(db).catch((error) => {
      migrationPromise = null;
      throw databaseError(error, "migration");
    });
  }
  await migrationPromise;
  return db;
}

// PGlite receives each query result as a single byte buffer. A cursor bounds
// both that buffer and the unparsed JSON strings retained during hydration.
// The caller owns the transaction so its reads see one consistent history.
async function readHistoryPages(tx, select, consume) {
  await tx.exec(`DECLARE jbld_history NO SCROLL CURSOR FOR ${select}`);
  for (;;) {
    const { rows } = await tx.query(`FETCH FORWARD ${HISTORY_PAGE_SIZE} FROM jbld_history`);
    if (rows.length) await consume(rows);
    if (rows.length < HISTORY_PAGE_SIZE) break;
  }
  await tx.exec("CLOSE jbld_history");
}

async function upgradeSchema(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      puzzle_type TEXT NOT NULL DEFAULT '3x3 BLD',
      scramble_type TEXT NOT NULL DEFAULT '3x3',
      created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
    );

    ALTER TABLE sessions ADD COLUMN IF NOT EXISTS tags_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE sessions ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT false;

    CREATE TABLE IF NOT EXISTS solves (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      recorded_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
      time_total DOUBLE PRECISION,
      time_memo DOUBLE PRECISION,
      time_exec DOUBLE PRECISION,
      fluidness DOUBLE PRECISION,
      move_count INTEGER NOT NULL DEFAULT 0,
      alg_count INTEGER NOT NULL DEFAULT 0,
      tps DOUBLE PRECISION,
      success BOOLEAN NOT NULL DEFAULT true,
      dnf BOOLEAN NOT NULL DEFAULT false,
      scramble TEXT,
      solve_alg TEXT,
      txt_solve TEXT,
      link TEXT,
      cube_orientation TEXT,
      parse_error TEXT,
      parse_version TEXT,
      parity_count INTEGER NOT NULL DEFAULT 0,
      flip_count INTEGER NOT NULL DEFAULT 0,
      twist_count INTEGER NOT NULL DEFAULT 0,
      comm_stats_json TEXT NOT NULL DEFAULT '[]',
      move_timeline_json TEXT NOT NULL DEFAULT '[]'
    );

    ALTER TABLE solves ADD COLUMN IF NOT EXISTS result_json TEXT NOT NULL DEFAULT '{}';

    CREATE TABLE IF NOT EXISTS comm_cases (
      id TEXT PRIMARY KEY,
      canonical_key TEXT NOT NULL UNIQUE,
      piece_type TEXT NOT NULL,
      buffer TEXT,
      canonical_label TEXT,
      special_type TEXT,
      raw_example_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS practice_solves (
      id TEXT PRIMARY KEY,
      position INTEGER NOT NULL,
      record_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS solve_comms (
      id TEXT PRIMARY KEY,
      solve_id TEXT NOT NULL REFERENCES solves(id) ON DELETE CASCADE,
      comm_index INTEGER NOT NULL,
      case_id TEXT REFERENCES comm_cases(id) ON DELETE SET NULL,
      phase TEXT NOT NULL,
      special_type TEXT,
      buffer_target TEXT,
      target_a TEXT,
      target_b TEXT,
      alg_used_text TEXT,
      alg_length INTEGER,
      recog_time DOUBLE PRECISION,
      exec_time DOUBLE PRECISION,
      move_start_index INTEGER,
      move_end_index INTEGER,
      was_best_alg BOOLEAN,
      is_recognized BOOLEAN NOT NULL DEFAULT false,
      is_success BOOLEAN,
      raw_comm_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS alg_library_entries (
      id TEXT PRIMARY KEY,
      piece_type TEXT NOT NULL,
      sheet_name TEXT,
      row_index INTEGER,
      case_code TEXT NOT NULL,
      comm_notation TEXT NOT NULL,
      expanded_alg TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      alg TEXT NOT NULL DEFAULT '',
      memo_word TEXT,
      category TEXT,
      notes TEXT,
      alternate_algs TEXT NOT NULL DEFAULT '[]',
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
      created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
    );

    CREATE INDEX IF NOT EXISTS solves_session_id_idx
      ON solves (session_id, recorded_at DESC);

    CREATE INDEX IF NOT EXISTS solve_comms_solve_id_idx
      ON solve_comms (solve_id, comm_index);

    CREATE INDEX IF NOT EXISTS solve_comms_case_id_idx
      ON solve_comms (case_id, phase);

    CREATE INDEX IF NOT EXISTS alg_library_entries_piece_type_idx
      ON alg_library_entries (piece_type, case_code);

    ALTER TABLE IF EXISTS alg_library_entries
      ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
    ALTER TABLE IF EXISTS alg_library_entries
      ADD COLUMN IF NOT EXISTS alg TEXT NOT NULL DEFAULT '';
    ALTER TABLE IF EXISTS alg_library_entries
      ADD COLUMN IF NOT EXISTS memo_word TEXT;
    ALTER TABLE IF EXISTS alg_library_entries
      ADD COLUMN IF NOT EXISTS category TEXT;
    ALTER TABLE IF EXISTS alg_library_entries
      ADD COLUMN IF NOT EXISTS notes TEXT;
    ALTER TABLE IF EXISTS alg_library_entries
      ADD COLUMN IF NOT EXISTS alternate_algs TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE IF EXISTS alg_library_entries
      ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

    UPDATE alg_library_entries
    SET last_seen_at = '2026-01-01T00:00:00.000Z'
    WHERE last_seen_at IS NULL;

    UPDATE alg_library_entries
    SET
      description = CASE
        WHEN description IS NULL OR description = '' THEN comm_notation
        ELSE description
      END,
      alg = CASE
        WHEN alg IS NULL OR alg = '' THEN expanded_alg
        ELSE alg
      END
    WHERE
      (description IS NULL OR description = '')
      OR (alg IS NULL OR alg = '');

    UPDATE alg_library_entries AS primary_entry
    SET memo_word = CASE
      WHEN primary_entry.memo_word IS NULL OR primary_entry.memo_word = '' THEN memo_entry.description
      ELSE primary_entry.memo_word
    END
    FROM alg_library_entries AS memo_entry
    WHERE primary_entry.case_code = memo_entry.case_code
      AND (
        (primary_entry.piece_type = 'corner' AND memo_entry.piece_type = 'corner_memo')
        OR (primary_entry.piece_type = 'edge' AND memo_entry.piece_type = 'edge_memo')
      );

    DELETE FROM alg_library_entries
    WHERE piece_type IN ('corner_memo', 'edge_memo');

    INSERT INTO app_meta (key, value_json)
    VALUES ('schema_version', ${quoteSqlString(JSON.stringify(SCHEMA_VERSION))})
    ON CONFLICT (key) DO UPDATE
      SET value_json = EXCLUDED.value_json,
          updated_at = timezone('utc', now());
  `);
}

async function runMigrations(db) {
  const projectionKey = "comm_projection_v2";
  const repairKey = "repaired_library_algorithms_v2";
  const markers = await db.transaction(async (tx) => {
    const exists = await tx.query("SELECT to_regclass('app_meta') IS NOT NULL AS present");
    if (!exists.rows[0].present) return new Map();
    const { rows } = await tx.query("SELECT key, value_json FROM app_meta WHERE key = ANY($1::text[])",
      [["schema_version", projectionKey, repairKey, LIBRARY_MODE_KEY]]);
    return new Map(rows.map((row) => [row.key, row.value_json]));
  });
  const version = Number(markers.get("schema_version"));
  if (version === 9 && markers.has(projectionKey)) {
    // The v9 projection ran after the last library migration. Reusing that
    // work avoids refilling intentionally cleared fields from older aliases.
    await db.query("UPDATE app_meta SET value_json = $1, updated_at = now() WHERE key = 'schema_version'",
      [JSON.stringify(SCHEMA_VERSION)]);
  } else if (!Number.isFinite(version) || version < SCHEMA_VERSION) {
    await upgradeSchema(db);
  }

  // Reindex existing comms from their untouched reconstruction JSON. The old
  // side tables mixed display letters into identities and counted twists as zero.
  if (!markers.has(projectionKey)) {
    await persistTransaction(db, async (tx) => {
      await tx.exec(`
        ALTER TABLE solve_comms ADD COLUMN IF NOT EXISTS is_recognized BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE solve_comms ALTER COLUMN is_success DROP NOT NULL;
        ALTER TABLE solve_comms ALTER COLUMN is_success DROP DEFAULT;
        DELETE FROM solve_comms;
        DELETE FROM comm_cases;
      `);
      await readHistoryPages(tx, "SELECT id, comm_stats_json, result_json FROM solves", async (rows) => {
        const comms = rows.flatMap((row) => buildCommRows({
          id: row.id,
          comm_stats: safeJsonParse(row.comm_stats_json, []),
          recordingContext: safeJsonParse(row.result_json, {})?.recordingContext,
        }));
        await insertCommRows(tx, comms);
      });
      await tx.exec(`
        UPDATE solves SET twist_count = counts.n
        FROM (SELECT solve_id, COUNT(*)::int AS n FROM solve_comms
              WHERE special_type = 'twist' GROUP BY solve_id) AS counts
        WHERE solves.id = counts.solve_id AND solves.twist_count <> counts.n;
      `);
      await tx.query("INSERT INTO app_meta (key, value_json) VALUES ($1, 'true') ON CONFLICT DO NOTHING", [projectionKey]);
    });
  }

  if (!markers.has(repairKey) && !markers.has(LIBRARY_MODE_KEY)) {
    await persistTransaction(db, async (tx) => {
      const { rows } = await tx.query("SELECT id, piece_type, case_code, description, alg FROM alg_library_entries");
      for (const row of rows) {
        const repaired = repairStoredLibraryCase(row.piece_type, row.case_code, row.description, row.alg);
        if (repaired.alg !== row.alg || repaired.description !== row.description) {
          await tx.query(
            `UPDATE alg_library_entries SET alg = $1, expanded_alg = $1, description = $2, comm_notation = $2
             WHERE id = $3 AND description = $4 AND alg = $5`,
            [repaired.alg, repaired.description, row.id, row.description, row.alg]
          );
        }
      }
      await tx.query("INSERT INTO app_meta (key, value_json) VALUES ($1, 'true') ON CONFLICT DO NOTHING", [repairKey]);
    });
  }
}

export async function loadDatasetFromDatabase() {
  const db = await getDatabase();
  return db.transaction(async (tx) => {
    const result = await tx.query("SELECT * FROM sessions ORDER BY created_at ASC");
    const sessions = result.rows.map(fromSessionRow);
    const byId = new Map(sessions.map((session) => [session.id, session]));
    await readHistoryPages(tx, `
      SELECT id, session_id, recorded_at, updated_at, time_total, time_memo, time_exec, fluidness,
             result_json, dnf, scramble, solve_alg, txt_solve, link, cube_orientation,
             comm_stats_json, move_timeline_json, parse_error
      FROM solves ORDER BY recorded_at ASC
    `, (rows) => {
      for (const row of rows) byId.get(row.session_id).solves.push(fromSolveRow(row));
    });
    const meta = await tx.query("SELECT value_json FROM app_meta WHERE key = $1", ["active_session_id"]);
    const activeSessionId = safeJsonParse(meta.rows[0]?.value_json, null);
    return { sessions, activeSessionId: activeSessionId || sessions[0]?.id || null };
  });
}

// PGlite 0.5.2 commits transaction() with its in-transaction flag still set,
// skipping the IndexedDB sync that ordinary queries await. Finish that sync
// before exposing success or removing the browser recovery copy.
async function persistTransaction(db, write) {
  await db.transaction(write);
  await db.runExclusive(() => db.syncToFs());
}

// Each batch is one parameterized statement. PostgreSQL uses the table's own
// column types when reading the JSON, including timestamps and text fields.
async function insertRows(tx, table, columns, rows, onConflict = "") {
  const fields = columns.join(", ");
  for (let start = 0; start < rows.length; start += 128) {
    await tx.query(
      `INSERT INTO ${table} (${fields})
       SELECT ${fields} FROM json_populate_recordset(NULL::${table}, $1::json)
       ${onConflict}`,
      [JSON.stringify(rows.slice(start, start + 128))]
    );
  }
}

function buildSessionRow(session, id = String(session.id)) {
  return {
    id,
    name: session.name || "Session",
    tags_json: JSON.stringify(Array.isArray(session.tags) ? session.tags : []),
    archived: session.archived === true,
    puzzle_type: session.puzzleType || "3x3 BLD",
    scramble_type: session.scrambleType || "3x3",
    created_at: toIsoDate(session.createdAt),
    updated_at: toIsoDate(session.updatedAt || session.createdAt),
  };
}

async function writeActiveSessionId(tx, activeSessionId) {
  await tx.query(
    `INSERT INTO app_meta (key, value_json, updated_at) VALUES ($1, $2, timezone('utc', now()))
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = EXCLUDED.updated_at`,
    ["active_session_id", JSON.stringify(activeSessionId ?? null)]
  );
}

async function insertCommRows(tx, commRows) {
  await insertRows(tx, "comm_cases", [
    "id", "canonical_key", "piece_type", "buffer", "canonical_label", "special_type", "raw_example_json",
  ], buildCaseRows(commRows), "ON CONFLICT (id) DO NOTHING");
  await insertRows(tx, "solve_comms", [
    "id", "solve_id", "comm_index", "case_id", "phase", "special_type", "buffer_target", "target_a", "target_b",
    "alg_used_text", "alg_length", "recog_time", "exec_time", "move_start_index", "move_end_index",
    "was_best_alg", "is_recognized", "is_success", "raw_comm_json",
  ], commRows);
}

async function insertHistoryRows(tx, sessionRows, solveRows, commRows, upsert = false) {
  const write = (table, columns, rows) => {
    const onConflict = upsert
      ? "ON CONFLICT (id) DO UPDATE SET " + columns.slice(1).map((name) => `${name} = EXCLUDED.${name}`).join(", ")
      : "";
    return insertRows(tx, table, columns, rows, onConflict);
  };
  await write("sessions", ["id", "name", "tags_json", "archived", "puzzle_type", "scramble_type", "created_at", "updated_at"], sessionRows);
  await write("solves", [
    "id", "session_id", "recorded_at", "updated_at", "time_total", "time_memo", "time_exec", "fluidness",
    "move_count", "alg_count", "tps", "success", "dnf", "scramble", "solve_alg", "txt_solve", "link",
    "cube_orientation", "parse_error", "parse_version", "parity_count", "flip_count", "twist_count",
    "comm_stats_json", "move_timeline_json", "result_json",
  ], solveRows);
  await insertCommRows(tx, commRows);
}

function isIncompleteSession(session) {
  return session.incomplete || session.solveCount > (session.solves || []).length;
}

// Only initial import and an explicit restore replace the complete history.
async function writeDataset(tx, { sessions, activeSessionId }) {
  if (sessions.some(isIncompleteSession)) throw new Error("Session summary has incomplete history.");
  const sessionRows = sessions.map((session, index) =>
    buildSessionRow(session, String(session.id ?? `session-restored-${index}`)));
  await tx.exec(`
    DELETE FROM solve_comms;
    DELETE FROM solves;
    DELETE FROM comm_cases;
    DELETE FROM sessions;
  `);
  await insertHistoryRows(tx, sessionRows, [], []);
  // Serialize one batch of recordings and their derived comms at a time.
  // The calling transaction still covers the entire backup.
  const solves = [];
  const flush = async () => {
    await insertHistoryRows(tx, [], solves.map(({ solve, sessionId }) => buildSolveRow(solve, sessionId)),
      solves.flatMap(({ solve }) => buildCommRows(solve)));
    solves.length = 0;
  };
  for (const [sessionIndex, session] of sessions.entries()) {
    const sessionId = sessionRows[sessionIndex].id;
    for (const [index, solve] of (session.solves || []).entries()) {
      const record = solve.id == null || solve.id === ""
        ? { ...solve, id: `solve-restored-${sessionId}-${index}` }
        : solve;
      solves.push({ solve: record, sessionId });
      if (solves.length === HISTORY_PAGE_SIZE) await flush();
    }
  }
  if (solves.length) await flush();
  await writeActiveSessionId(tx, activeSessionId);
}

export async function persistSessionChangesToDatabase(changes) {
  const db = await getDatabase();
  await persistTransaction(db, async (tx) => {
    for (const change of changes) {
      const { sessions, solves, deletedSessionIds, deletedSolveIds, activeSessionId, movedSolves = [] } = change;
      if (deletedSolveIds.length) await tx.query("DELETE FROM solves WHERE id = ANY($1::text[])", [deletedSolveIds]);
      if (sessions.length || solves.length) {
        const solveRows = solves.map(({ sessionId, solve }) => buildSolveRow(solve, sessionId));
        if (solveRows.length) {
          await tx.query("DELETE FROM solve_comms WHERE solve_id = ANY($1::text[])", [solveRows.map((row) => row.id)]);
        }
        await insertHistoryRows(tx, sessions.map((session) => buildSessionRow(session)), solveRows,
          solves.flatMap(({ solve }) => buildCommRows(solve)), true);
      }
      // Splitting history changes ownership only. Keep the recordings and
      // comm projections intact, even when replaying an already committed split.
      for (let start = 0; start < movedSolves.length; start += 512) {
        await tx.query(`
          UPDATE solves SET session_id = moved."sessionId"
          FROM json_to_recordset($1::json) AS moved(id text, "sessionId" text)
          WHERE solves.id = moved.id AND solves.session_id <> moved."sessionId"
        `, [JSON.stringify(movedSolves.slice(start, start + 512))]);
      }
      // Session deletes cascade, so move retained solves first.
      if (deletedSessionIds.length) await tx.query("DELETE FROM sessions WHERE id = ANY($1::text[])", [deletedSessionIds]);
      if (deletedSessionIds.length || deletedSolveIds.length) {
        await tx.exec("DELETE FROM comm_cases WHERE NOT EXISTS (SELECT 1 FROM solve_comms WHERE case_id = comm_cases.id)");
      }
      if (activeSessionId !== undefined) await writeActiveSessionId(tx, activeSessionId);
    }
  });
}

export async function persistDatasetToDatabase({ sessions, activeSessionId }) {
  const db = await getDatabase();
  await persistTransaction(db, (tx) => writeDataset(tx, { sessions: Array.isArray(sessions) ? sessions : [], activeSessionId }));
}

// Recover result annotations dropped by older schemas and newer edits made
// just before an interrupted save. Avoid fetching every recording twice.
async function recoverLegacyResults(db, sessions) {
  const candidates = new Map();
  for (const session of sessions) {
    for (const solve of session.solves || []) {
      if (!solve?.id || !("dnf_reason" in solve || "result_penalty" in solve)) continue;
      candidates.set(String(solve.id), solve);
    }
  }
  if (!candidates.size) return;
  const ids = [...candidates.keys()];
  await persistTransaction(db, async (tx) => {
    for (let start = 0; start < ids.length; start += HISTORY_PAGE_SIZE) {
      const page = ids.slice(start, start + HISTORY_PAGE_SIZE);
      const dates = page.map((id) => {
        const solve = candidates.get(id);
        return toIsoDate(solve.updatedAt || solve.date, null);
      });
      const { rows } = await tx.query(
        `SELECT s.id, s.result_json, s.updated_at FROM solves s
         JOIN unnest($1::text[], $2::timestamptz[]) AS old(id, edited_at) ON s.id = old.id
         WHERE s.result_json = '{}' OR s.updated_at < old.edited_at`,
        [page, dates]
      );
      for (const stored of rows) {
        const solve = candidates.get(stored.id);
        const previous = safeJsonParse(stored.result_json, {}) || {};
        await tx.query(
          `UPDATE solves SET result_json = $2,
             time_total = CASE WHEN updated_at < $5::timestamptz THEN $3 ELSE time_total END,
             dnf = CASE WHEN updated_at < $5::timestamptz THEN $4 ELSE dnf END,
             success = CASE WHEN updated_at < $5::timestamptz THEN NOT $4 ELSE success END,
             updated_at = GREATEST(updated_at, $5::timestamptz)
           WHERE id = $1 AND (result_json = '{}' OR updated_at < $5::timestamptz)`,
          [String(solve.id), JSON.stringify({
            ...previous,
            recordingContext: solve.recordingContext ?? previous.recordingContext,
            recommendationOverrides: solve.recommendationOverrides ?? previous.recommendationOverrides,
            manualResult: solve.manualResult ?? previous.manualResult,
            dnf_confirmation: solve.dnf_confirmation,
            dnf_reason: solve.dnf_reason || "",
            result_penalty: Number(solve.result_penalty) === 2 ? 2 : 0,
            unpenalized_time: solve.unpenalized_time ?? null,
          }), Number(solve.time_solve) || 0, isDnfValue(solve.DNF), toIsoDate(solve.updatedAt || solve.date, stored.updated_at)]
        );
      }
    }
  });
}

export async function bootstrapLegacyStorageIntoDatabase({ sessions = [], activeSessionId }) {
  const db = await getDatabase();
  const existing = await db.query("SELECT 1 FROM sessions LIMIT 1");
  if (existing.rows.length) {
    await recoverLegacyResults(db, sessions);
  } else {
    if (sessions.some(isIncompleteSession)) {
      // The database opened, but the preview lacks the actual solves. Let
      // the caller offer a confirmed restore without seeding empty sessions.
      const error = new Error("Session summary has incomplete history.");
      error.code = "INCOMPLETE_SESSION_PREVIEW";
      throw databaseError(error, "session-import");
    }
    await persistDatasetToDatabase({ sessions, activeSessionId });
  }
  return loadDatasetFromDatabase();
}

// Practice records, like normal solves, are replaced rather than mutated in
// place. Keep references only to the last successful snapshot of this database.
let practiceSnapshot = null;

export async function loadPracticeSolvesFromDatabase() {
  const db = await getDatabase();
  const next = new Map();
  await db.transaction((tx) => readHistoryPages(tx,
    "SELECT id, position, record_json FROM practice_solves ORDER BY position ASC", (rows) => {
      for (const row of rows) next.set(row.id, { position: row.position, solve: JSON.parse(row.record_json) });
    }));
  practiceSnapshot = next;
  return [...practiceSnapshot.values()].map(({ solve }) => solve);
}

async function writePracticeSolves(tx, practiceSolves, previous = null) {
  // Restore, recovery, reset and a retry after a failed commit use the full
  // snapshot. Only a successful ordinary save can re-enable incremental writes.
  practiceSnapshot = null;
  const next = new Map();
  const changed = [];
  let position = -1;
  for (const [index, solve] of practiceSolves.entries()) {
    const id = String(solve.id || `practice-${solve.date || 0}-${index}`);
    if (next.has(id)) throw new Error("Duplicate practice solve ID.");
    const old = previous?.get(id);
    // Leave gaps on deletion so later solves retain their positions.
    position = Math.max(position + 1, old?.position ?? 0);
    next.set(id, { solve: id === solve.id ? solve : { ...solve, id }, position });
    if (!old || old.solve !== solve || old.position !== position) {
      changed.push(id);
    }
  }
  if (previous?.size && next.size) {
    const removed = [...previous.keys()].filter((id) => !next.has(id));
    if (removed.length) await tx.query("DELETE FROM practice_solves WHERE id = ANY($1::text[])", [removed]);
  } else {
    await tx.exec("DELETE FROM practice_solves");
    await tx.query(
      `INSERT INTO app_meta (key, value_json) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json`,
      ["practice_storage_migrated", "true"]
    );
  }
  for (let offset = 0; offset < changed.length; offset += HISTORY_PAGE_SIZE) {
    const page = changed.slice(offset, offset + HISTORY_PAGE_SIZE).map((id) => {
      const { solve, position } = next.get(id);
      return { id, position, record_json: JSON.stringify(solve) };
    });
    await insertRows(tx, "practice_solves", ["id", "position", "record_json"], page,
      `ON CONFLICT (id) DO UPDATE SET position = EXCLUDED.position, record_json = EXCLUDED.record_json
       WHERE practice_solves.position <> EXCLUDED.position OR practice_solves.record_json <> EXCLUDED.record_json`);
  }
  return next;
}

export async function persistPracticeSolvesToDatabase(practiceSolves) {
  const db = await getDatabase();
  let next;
  await persistTransaction(db, async (tx) => {
    next = await writePracticeSolves(tx, practiceSolves, practiceSnapshot);
  });
  practiceSnapshot = next;
}

export async function bootstrapPracticeStorageIntoDatabase(legacySolves = [], recovery = null) {
  const db = await getDatabase();
  const migrated = await db.query("SELECT value_json FROM app_meta WHERE key = $1", [
    "practice_storage_migrated",
  ]);
  const firstImport = !migrated.rows.length;
  if (firstImport || recovery) {
    const storedSolves = recovery?.complete ? [] : await loadPracticeSolvesFromDatabase();
    // Import legacy history once. On subsequent starts the preview can contain
    // stale edits or deleted attempts, so only apply the pending operations.
    const base = firstImport ? applyPracticeRecovery(storedSolves, { solves: legacySolves }) : storedSolves;
    const pending = recovery && { ...recovery, solves: recovery.solves ?? legacySolves };
    const recoveredSolves = applyPracticeRecovery(base, pending);
    const previous = firstImport || pending?.complete ? null : practiceSnapshot;
    let next;
    await persistTransaction(db, async (tx) => {
      next = await writePracticeSolves(tx, recoveredSolves, previous);
    });
    // The snapshot now contains the same IDs and order as the committed rows.
    // Avoid a second full read while the original history is still in memory.
    practiceSnapshot = next;
    return [...next.values()].map(({ solve }) => solve);
  }
  return loadPracticeSolvesFromDatabase();
}

export async function queryLocalDatabase(sql, params = []) {
  const db = await getDatabase();
  return db.query(sql, Array.isArray(params) ? params : []);
}

export async function getLocalDatabaseSummary() {
  const db = await getDatabase();
  const [sessions, solves, comms, cases] = await Promise.all([
    db.query("SELECT COUNT(*)::int AS count FROM sessions"),
    db.query("SELECT COUNT(*)::int AS count FROM solves"),
    db.query("SELECT COUNT(*)::int AS count FROM solve_comms"),
    db.query("SELECT COUNT(*)::int AS count FROM comm_cases"),
  ]);

  return {
    sessions: Number(sessions.rows[0] && sessions.rows[0].count) || 0,
    solves: Number(solves.rows[0] && solves.rows[0].count) || 0,
    solveComms: Number(comms.rows[0] && comms.rows[0].count) || 0,
    commCases: Number(cases.rows[0] && cases.rows[0].count) || 0,
  };
}

const libraryColumns = [
  "id", "piece_type", "sheet_name", "row_index", "case_code", "comm_notation", "expanded_alg",
  "description", "alg", "memo_word", "category", "notes", "alternate_algs", "last_seen_at",
];

async function writeAlgLibraryEntries(tx, normalizedEntries, sourceEntries, { preserveUpdated = false } = {}) {
  // Some workbook and older backup IDs differ from the bundled ID for the same case.
  const { rows: existing } = await tx.query("SELECT id, piece_type, case_code, alternate_algs FROM alg_library_entries");
  const byCase = new Map(existing.map((entry) => [buildAlgLibraryCaseKey(entry), entry]));
  const casesWithAlternates = new Set(sourceEntries.filter((entry) =>
    entry && (entry.alternate_algs !== undefined || entry.alternateAlgs !== undefined)
  ).map(buildAlgLibraryCaseKey));
  const rows = normalizedEntries.map((entry) => {
    const key = buildAlgLibraryCaseKey(entry);
    const current = byCase.get(key);
    return {
      ...entry,
      id: current?.id || entry.id || `${entry.piece_type}-${String(entry.case_code).toLowerCase()}`,
      comm_notation: entry.description,
      expanded_alg: entry.alg,
      // Legacy or blank workbook columns preserve device alternates. JSON
      // backups can explicitly clear them.
      alternate_algs: current && !casesWithAlternates.has(key)
        ? current.alternate_algs
        : JSON.stringify(entry.alternate_algs),
    };
  });
  const columns = preserveUpdated ? [...libraryColumns, "updated_at"] : libraryColumns;
  await insertRows(tx, "alg_library_entries", columns, rows, `ON CONFLICT (id) DO UPDATE SET
    piece_type = EXCLUDED.piece_type,
    sheet_name = EXCLUDED.sheet_name,
    row_index = EXCLUDED.row_index,
    case_code = EXCLUDED.case_code,
    comm_notation = EXCLUDED.comm_notation,
    expanded_alg = EXCLUDED.expanded_alg,
    description = EXCLUDED.description,
    alg = EXCLUDED.alg,
    memo_word = EXCLUDED.memo_word,
    category = EXCLUDED.category,
    notes = EXCLUDED.notes,
    alternate_algs = EXCLUDED.alternate_algs,
    last_seen_at = GREATEST(alg_library_entries.last_seen_at, EXCLUDED.last_seen_at),
    updated_at = timezone('utc', now())`);
}

// "restored" protects a v4 snapshot from automatic seeding. "pinned" also
// blocks explicit resets. Neither relies on a row's historical sheet name.
async function libraryMode(tx) {
  const { rows } = await tx.query("SELECT value_json FROM app_meta WHERE key = $1", [LIBRARY_MODE_KEY]);
  return safeJsonParse(rows[0]?.value_json, null);
}

async function setLibraryMode(tx, mode) {
  await tx.query(`INSERT INTO app_meta (key, value_json) VALUES ($1, $2)
    ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = now()`,
    [LIBRARY_MODE_KEY, JSON.stringify(mode)]);
}

export async function getPersonalLibraryStatus() {
  const db = await getDatabase();
  const { rows } = await db.query(`SELECT COUNT(*)::int AS count,
    EXISTS (SELECT 1 FROM app_meta WHERE key = $1 AND value_json = $2) AS pinned
    FROM alg_library_entries`, [LIBRARY_MODE_KEY, JSON.stringify("pinned")]);
  return rows[0];
}

function personalLibraryEntries(entries) {
  const invalid = () => Object.assign(new Error("Invalid or duplicate personal library entries."), {
    code: "INVALID_PERSONAL_LIBRARY",
  });
  if (!Array.isArray(entries) || !entries.length) throw invalid();
  const ids = new Set();
  const cases = new Set();
  return entries.map((entry) => {
    const identity = [entry?.id, entry?.piece_type ?? entry?.pieceType, entry?.case_code ?? entry?.caseCode];
    if (!identity.every((value) => typeof value === "string" && value.trim()) || isDetachedMemoEntry(entry)) throw invalid();
    const alternates = entry?.alternate_algs ?? entry?.alternateAlgs ?? [];
    if (typeof (entry.alg ?? entry.expandedAlg ?? entry.expanded_alg) !== "string" ||
        !Array.isArray(alternates) || alternates.some((value) => typeof value !== "string")) throw invalid();
    const row = normalizeAlgLibraryEntry(entry);
    if ([row.description, row.sheet_name, row.memo_word, row.category, row.notes].some(
      (value) => value != null && typeof value !== "string"
    )) throw invalid();
    const key = buildAlgLibraryCaseKey(row);
    if (ids.has(row.id) || cases.has(key)) throw invalid();
    ids.add(row.id);
    cases.add(key);
    return row;
  });
}

// Compare every authored field. Review dates and edit timestamps need not
// match when pinning the snapshot on the device that originally exported it.
function matchesLibrary(rows, entries) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const fields = ["piece_type", "case_code", "sheet_name", "row_index", "description", "alg", "memo_word", "category", "notes"];
  return rows.every((row) => {
    const entry = byId.get(row.id);
    return entry && fields.every((field) => row[field] === entry[field]) &&
      JSON.stringify(storedAlternates(row.alternate_algs)) === JSON.stringify(entry.alternate_algs);
  });
}

export async function pinPersonalLibrary(entries, { requireMatch = false } = {}) {
  const personal = personalLibraryEntries(entries);
  const db = await getDatabase();
  await persistTransaction(db, async (tx) => {
    const mode = await libraryMode(tx);
    const { rows } = await tx.query("SELECT * FROM alg_library_entries");
    if (rows.length !== personal.length || !matchesLibrary(rows, personal)) {
      if (requireMatch || mode === "pinned" ||
          (rows.length && !matchesLibrary(rows, mergeAlgLibraryEntries(getBundledAlgLibraryEntries())))) {
        throw Object.assign(new Error("This device has a different personal library. No entries were replaced."), {
          code: "PERSONAL_LIBRARY_EXISTS",
        });
      }
      await tx.exec("DELETE FROM alg_library_entries");
      await writeAlgLibraryEntries(tx, personal, personal, { preserveUpdated: true });
    }
    if (mode !== "pinned") await setLibraryMode(tx, "pinned");
  });
  return { pinned: true, count: personal.length };
}

// A failed restore must keep the original sessions, practice and algorithms together.
export async function restoreBackupToDatabase({
  sessions, activeSessionId, practiceSolves, algLibraryEntries, legacyBundle, onlyIfNoSessions = false,
}, onProgress = () => {}) {
  const db = await getDatabase();
  await persistTransaction(db, async (tx) => {
    if (onlyIfNoSessions && (await tx.query("SELECT 1 FROM sessions LIMIT 1")).rows.length) {
      throw new Error("Session history is available again. Reopen JBLD before restoring a backup.");
    }
    onProgress("Restoring solves…");
    // Recovery can run before the normal startup pairing check. A restored
    // history never inherits an earlier device's automatic upload consent.
    await tx.query("DELETE FROM app_meta WHERE key = $1", [HOME_BACKUP_DEVICE_KEY]);
    await writeDataset(tx, { sessions, activeSessionId });
    if (practiceSolves !== undefined) await writePracticeSolves(tx, practiceSolves);
    if (algLibraryEntries?.length) {
      onProgress("Restoring algorithms…");
      const saved = legacyBundle === false
        ? algLibraryEntries.map(normalizeAlgLibraryEntry)
        : mergeAlgLibraryEntries(algLibraryEntries);
      const restored = legacyBundle ? repairLegacyBundle(saved) : saved;
      await writeAlgLibraryEntries(tx, restored, algLibraryEntries);
      if (legacyBundle === false && await libraryMode(tx) !== "pinned") await setLibraryMode(tx, "restored");
    }
  });
}

export async function importAlgLibraryEntries(entries = [], { strict = false } = {}) {
  const normalizedEntries = mergeAlgLibraryEntries(Array.isArray(entries) ? entries.filter(Boolean) : []);
  try {
    const db = await getDatabase();
    await persistTransaction(db, (tx) => writeAlgLibraryEntries(tx, normalizedEntries, entries));
  } catch (error) {
    if (strict) throw error;
    const currentEntries = readFallbackAlgLibraryEntries();
    const entriesById = new Map(currentEntries.map((entry) => [entry.id, entry]));
    normalizedEntries.forEach((entry) => {
      const normalizedEntry = normalizeAlgLibraryEntry(entry);
      if (normalizedEntry.id) {
        const existingEntry = entriesById.get(normalizedEntry.id);
        const existingLastSeenAt = existingEntry
          ? normalizeAlgLibraryEntry(existingEntry).last_seen_at
          : null;
        entriesById.set(normalizedEntry.id, {
          ...normalizedEntry,
          alternate_algs: normalizeAlternateAlgs([
            ...normalizeAlternateAlgs(existingEntry && existingEntry.alternate_algs),
            ...normalizeAlternateAlgs(normalizedEntry.alternate_algs),
          ]),
          last_seen_at:
            existingLastSeenAt && existingLastSeenAt > normalizedEntry.last_seen_at
              ? existingLastSeenAt
              : normalizedEntry.last_seen_at,
        });
      }
    });
    writeFallbackAlgLibraryEntries([...entriesById.values()]);
  }
}

const isBundled = (entry) => String(entry.sheet_name || "").startsWith("bundled-");

// Older builds used the localStorage fallback when CRA could not load PGlite.
// Restore those edits after seeding defaults, once, without deleting the cache.
export async function bootstrapFallbackAlgLibrary() {
  const db = await getDatabase();
  const key = "fallback_alg_library_migrated";
  if ((await db.query("SELECT 1 FROM app_meta WHERE (key = $1 AND value_json = 'true') OR key = $2",
    [key, LIBRARY_MODE_KEY])).rows.length) return;
  const raw = readLocalJson(LOCAL_ALG_LIBRARY_KEY, []);
  const source = Array.isArray(raw) ? raw.filter(Boolean) : [];
  const entries = mergeAlgLibraryEntries(source);
  const version = readFallbackAppMeta()?.alg_library_seed_version;
  const restored = !version || version === "2026-06-19-v5" ? repairLegacyBundle(entries) : entries;
  await persistTransaction(db, async (tx) => {
    if (await libraryMode(tx)) return;
    if (restored.length) {
      // The old cache can outlive a workbook import or an interrupted
      // migration. Only an explicit, newer timestamp can supersede an edit.
      const { rows } = await tx.query(
        "SELECT *, updated_at > created_at AS edited FROM alg_library_entries"
      );
      const byCase = new Map(rows.map((entry) => [buildAlgLibraryCaseKey(entry), entry]));
      const ids = new Set(rows.map((entry) => entry.id));
      const dates = new Map(source.map((entry) => [buildAlgLibraryCaseKey(entry), toTimestamp(entry.updated_at, 0)]));
      const defaults = new Map(mergeAlgLibraryEntries(getBundledAlgLibraryEntries())
        .map((entry) => [buildAlgLibraryCaseKey(entry), entry]));
      const applicable = restored.filter((entry) => {
        const caseKey = buildAlgLibraryCaseKey(entry);
        const current = byCase.get(caseKey);
        if (!current) return !ids.has(entry.id);
        if (!isBundled(current)) return false;
        if (!current.edited || dates.get(caseKey) > toTimestamp(current.updated_at)) return true;
        const seed = defaults.get(caseKey);
        return seed && ["description", "alg", "memo_word", "category", "notes"].every(
          (field) => current[field] === seed[field]
        ) && !normalizeAlternateAlgs(current.alternate_algs).length;
      });
      await writeAlgLibraryEntries(tx, applicable, source);
    }
    // Commit the marker and assignments together. Retain the old cache for
    // recovery but never treat it as a destination for a new user edit.
    await tx.query(`INSERT INTO app_meta (key, value_json) VALUES ($1, 'true')
      ON CONFLICT (key) DO UPDATE SET value_json = 'true'`, [key]);
  });
}

function repairLegacyBundle(saved) {
  if (!saved.some(isBundled)) return saved;
  return refreshBundledRows(saved, getBundledAlgLibraryEntries(), getPreviousBundledAlgLibraryEntries(), {
    onlyExisting: true,
  }).rows;
}

// Compare the old seed, the saved case and the incoming seed. If there is no
// known baseline, keep the saved case. An explicit reset is the only exception.
function refreshBundledRows(existing, entries, previousEntries, { reset = false, onlyExisting = false }) {
  const incoming = mergeAlgLibraryEntries(entries);
  const defaults = new Map(mergeAlgLibraryEntries(previousEntries).map((entry) => [buildAlgLibraryCaseKey(entry), entry]));
  const fields = ["description", "alg", "memo_word", "category", "notes"];
  const keys = new Set(incoming.map(buildAlgLibraryCaseKey));
  const byCase = new Map(existing.map((entry) => [buildAlgLibraryCaseKey(entry), entry]));
  const renamed = new Map();
  // The v5 sheet mislabelled GR as RO. Retire an obsolete case only when
  // the old row is untouched and the same row is still present in the seed.
  for (const [key, baseline] of defaults) {
    const current = byCase.get(key);
    if (keys.has(key) || !current || !isBundled(current) || !baseline.row_index) continue;
    if (fields.some((field) => current[field] !== baseline[field]) || normalizeAlternateAlgs(current.alternate_algs).length) continue;
    const replacement = incoming.find((item) => item.sheet_name === baseline.sheet_name && item.row_index === baseline.row_index);
    if (replacement && !byCase.has(buildAlgLibraryCaseKey(replacement))) renamed.set(replacement.id, current);
  }
  const rows = [];
  for (const entry of incoming) {
    const key = buildAlgLibraryCaseKey(entry);
    const current = byCase.get(key);
    if (!current) {
      const old = renamed.get(entry.id);
      if (onlyExisting && !old) continue;
      rows.push(old ? { ...entry, last_seen_at: old.last_seen_at } : entry);
      continue;
    }
    // An imported workbook can own the same case under a different ID.
    if (!isBundled(current)) continue;
    const baseline = defaults.get(key);
    const next = { ...entry, id: current.id, last_seen_at: current.last_seen_at };
    if (!reset) {
      for (const field of fields) {
        if (!baseline || current[field] !== baseline[field]) next[field] = current[field];
      }
    }
    next.alternate_algs = normalizeAlternateAlgs([
      ...entry.alternate_algs, ...normalizeAlternateAlgs(current.alternate_algs),
    ]);
    rows.push(next);
  }
  const retired = [...renamed.values()].map((row) => row.id);
  if (!onlyExisting) return { rows, retired };
  // Older backups can contain a partial library, workbook rows and custom
  // cases. Do not add defaults the backup never included.
  const updated = new Map(existing.map((entry) => [entry.id, entry]));
  for (const id of retired) updated.delete(id);
  for (const row of rows) updated.set(row.id, row);
  return { rows: [...updated.values()], retired };
}

export async function replaceBundledAlgLibraryEntries(entries = [], { previousEntries = [], reset = false } = {}) {
  const merge = (existing) => refreshBundledRows(existing, entries, previousEntries, { reset });
  const db = await getDatabase();
  await persistTransaction(db, async (tx) => {
    const mode = await libraryMode(tx);
    if (mode && !reset) return;
    if (mode === "pinned") {
      throw Object.assign(new Error("This device's personal library is pinned."), { code: "PERSONAL_LIBRARY_PINNED" });
    }
    if (mode) await tx.query("DELETE FROM app_meta WHERE key = $1", [LIBRARY_MODE_KEY]);
    const { rows } = await tx.query("SELECT * FROM alg_library_entries");
    const { rows: merged, retired } = merge(rows);
    if (reset) await tx.query("DELETE FROM alg_library_entries WHERE sheet_name LIKE $1", ["bundled-%"]);
    else if (retired.length) await tx.query("DELETE FROM alg_library_entries WHERE id = ANY($1::text[])", [retired]);
    await writeAlgLibraryEntries(tx, merged, merged);
  });
}

export async function getLocalAppMetaValue(key, fallbackValue = null) {
  try {
    const db = await getDatabase();
    const result = await db.query("SELECT value_json FROM app_meta WHERE key = $1", [key]);
    const row = result.rows && result.rows[0];
    return row ? safeJsonParse(row.value_json, fallbackValue) : fallbackValue;
  } catch (_error) {
    const meta = readFallbackAppMeta();
    return Object.prototype.hasOwnProperty.call(meta, key) ? meta[key] : fallbackValue;
  }
}

export async function setLocalAppMetaValue(key, value) {
  try {
    const db = await getDatabase();
    await db.query(
      `INSERT INTO app_meta (key, value_json, updated_at)
       VALUES ($1, $2, timezone('utc', now()))
       ON CONFLICT (key) DO UPDATE
       SET value_json = EXCLUDED.value_json,
           updated_at = timezone('utc', now())`,
      [key, JSON.stringify(value)]
    );
  } catch (_error) {
    const meta = readFallbackAppMeta();
    meta[key] = value;
    writeFallbackAppMeta(meta);
  }
}

export async function getBackupAlgLibraryEntries() {
  const db = await getDatabase();
  const { rows } = await db.query(
    `SELECT id, piece_type, sheet_name, row_index, case_code, description, alg,
            memo_word, category, notes, alternate_algs, last_seen_at, updated_at
     FROM alg_library_entries ORDER BY id`
  );
  return rows.map((row) => ({ ...row, alternate_algs: storedAlternates(row.alternate_algs) }));
}

export async function getAlgLibraryEntries(options = {}) {
  const pieceType = options.pieceType || "all";
  const rawSearch = typeof options.search === "string" ? options.search.trim() : "";
  const limit = Number.isFinite(Number(options.limit)) ? Math.max(1, Number(options.limit)) : 200;
  const searchPattern = rawSearch ? `%${rawSearch.toLowerCase()}%` : null;
  try {
    const db = await getDatabase();
    if (rawSearch) {
      const allResult = await db.query(
        `SELECT id, piece_type, sheet_name, row_index, case_code, description, alg, memo_word, category, notes, alternate_algs, last_seen_at, updated_at
         FROM alg_library_entries
         WHERE ($1 = 'all' OR piece_type = $1)
         ORDER BY piece_type ASC, case_code ASC, row_index ASC NULLS LAST, updated_at DESC`,
        [pieceType]
      );
      const allEntries = (allResult.rows || []).map(normalizeAlgLibraryEntry);
      const matchingEntries = filterAlgLibraryEntries(allEntries, {
        pieceType: "all",
        search: rawSearch,
        limit: allEntries.length || 1,
      });
      return {
        totalCount: matchingEntries.length,
        entries: matchingEntries.slice(0, limit),
      };
    }

    const params = [pieceType, searchPattern, limit];
    const [countResult, entryResult] = await Promise.all([
      db.query(
        `SELECT COUNT(*)::int AS count
         FROM alg_library_entries
         WHERE ($1 = 'all' OR piece_type = $1)
           AND (
             $2::text IS NULL
             OR LOWER(case_code) LIKE $2
             OR LOWER(description) LIKE $2
             OR LOWER(alg) LIKE $2
             OR LOWER(COALESCE(memo_word, '')) LIKE $2
             OR LOWER(COALESCE(category, '')) LIKE $2
             OR LOWER(COALESCE(notes, '')) LIKE $2
             OR LOWER(COALESCE(alternate_algs, '')) LIKE $2
           )`,
        params.slice(0, 2)
      ),
      db.query(
        `SELECT id, piece_type, sheet_name, row_index, case_code, description, alg, memo_word, category, notes, alternate_algs, last_seen_at, updated_at
         FROM alg_library_entries
         WHERE ($1 = 'all' OR piece_type = $1)
           AND (
             $2::text IS NULL
             OR LOWER(case_code) LIKE $2
             OR LOWER(description) LIKE $2
             OR LOWER(alg) LIKE $2
             OR LOWER(COALESCE(memo_word, '')) LIKE $2
             OR LOWER(COALESCE(category, '')) LIKE $2
             OR LOWER(COALESCE(notes, '')) LIKE $2
             OR LOWER(COALESCE(alternate_algs, '')) LIKE $2
           )
         ORDER BY piece_type ASC, case_code ASC, row_index ASC NULLS LAST, updated_at DESC
         LIMIT $3`,
        params
      ),
    ]);

    return {
      totalCount: Number(countResult.rows[0] && countResult.rows[0].count) || 0,
      entries: (entryResult.rows || []).map(normalizeAlgLibraryEntry),
    };
  } catch (_error) {
    const allEntries = readFallbackAlgLibraryEntries();
    const filteredEntries = filterAlgLibraryEntries(allEntries, {
      pieceType,
      search: rawSearch,
      limit,
    });
    return {
      totalCount: filterAlgLibraryEntries(allEntries, {
        pieceType,
        search: rawSearch,
        limit: allEntries.length || 1,
      }).length,
      entries: filteredEntries,
    };
  }
}

export async function updateAlgLibraryMemo(id, memoWord) {
  return updateAlgLibraryEntry(id, { memoWord: String(memoWord || "").trim() });
}

export async function updateAlgLibraryEntry(id, updates = {}) {
  const normalizedId = String(id || "");
  if (!normalizedId) throw new Error("An alg library entry id is required.");

  // Unspecified fields stay untouched. An explicit empty string clears the
  // field, including its legacy alias, so a later upgrade cannot revive it.
  const text = (value) => typeof value === "string" ? value : null;
  const replaceAlternates = Object.prototype.hasOwnProperty.call(updates, "alternateAlgs") ||
    Object.prototype.hasOwnProperty.call(updates, "alternate_algs");
  // Editing an obsolete fallback copy would report success but lose the edit
  // on reopen. Only acknowledge updates returned by the primary database.
  const db = await getDatabase();
  const result = await db.query(
    `UPDATE alg_library_entries
     SET description = COALESCE($2, description),
         comm_notation = COALESCE($2, comm_notation),
         alg = COALESCE($3, alg),
         expanded_alg = COALESCE($3, expanded_alg),
         memo_word = CASE WHEN $4::text IS NULL THEN memo_word ELSE NULLIF($4, '') END,
         category = CASE WHEN $5::text IS NULL THEN category ELSE NULLIF($5, '') END,
         notes = CASE WHEN $6::text IS NULL THEN notes ELSE NULLIF($6, '') END,
         alternate_algs = COALESCE($7, alternate_algs),
         updated_at = timezone('utc', now())
     WHERE id = $1
     RETURNING id, piece_type, sheet_name, row_index, case_code, description, alg,
               memo_word, category, notes, alternate_algs, last_seen_at, updated_at`,
    [
      normalizedId, text(updates.description), text(updates.alg), text(updates.memoWord ?? updates.memo_word),
      text(updates.category), text(updates.notes),
      replaceAlternates ? JSON.stringify(storedAlternates(updates.alternateAlgs ?? updates.alternate_algs)) : null,
    ]
  );
  if (!result.rows.length) throw new Error("The selected alg library entry could not be found.");
  return normalizeAlgLibraryEntry(result.rows[0]);
}

function normalizeAlgLibraryCaseRefs(caseRefs = []) {
  return Array.isArray(caseRefs)
    ? caseRefs
        .filter((entry) => entry && entry.caseCode && entry.pieceType)
        .map((entry) => ({
          pieceType: String(entry.pieceType),
          caseCode: String(entry.caseCode),
        }))
    : [];
}

function expandAlgLibraryCaseRefsForLookup(caseRefs = []) {
  const refs = [];
  const seenKeys = new Set();

  normalizeAlgLibraryCaseRefs(caseRefs).forEach((entry) => {
    getAlgLibraryCaseLookupCodes(entry.pieceType, entry.caseCode).forEach((caseCode) => {
      const key = `${entry.pieceType}:${caseCode}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        refs.push({ pieceType: entry.pieceType, caseCode });
      }
    });
  });

  return refs;
}

export async function getAlgLibraryEntriesForCases(caseRefs = []) {
  const normalizedRefs = expandAlgLibraryCaseRefsForLookup(caseRefs);

  if (!normalizedRefs.length) {
    return [];
  }
  try {
    const db = await getDatabase();
    const conditions = [];
    const params = [];
    normalizedRefs.forEach((entry, index) => {
      const base = index * 2;
      conditions.push(`(piece_type = $${base + 1} AND case_code = $${base + 2})`);
      params.push(entry.pieceType, entry.caseCode);
    });

    const result = await db.query(
      `SELECT id, piece_type, sheet_name, row_index, case_code, description, alg, memo_word, category, notes, alternate_algs, last_seen_at, updated_at
       FROM alg_library_entries
       WHERE ${conditions.join(" OR ")}`,
      params
    );

    return (result.rows || []).map(normalizeAlgLibraryEntry);
  } catch (_error) {
    const keys = new Set(normalizedRefs.map((entry) => `${entry.pieceType}:${entry.caseCode}`));
    return readFallbackAlgLibraryEntries().filter((entry) =>
      keys.has(`${entry.piece_type}:${entry.case_code}`)
    );
  }
}

export async function markAlgLibraryEntriesSeen(caseRefs = [], seenAt = Date.now()) {
  const normalizedRefs = expandAlgLibraryCaseRefsForLookup(caseRefs);
  const uniqueRefs = [];
  const seenKeys = new Set();
  normalizedRefs.forEach((entry) => {
    const key = `${entry.pieceType}:${entry.caseCode}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      uniqueRefs.push(entry);
    }
  });

  if (!uniqueRefs.length) {
    return [];
  }

  const seenAtIso = toIsoDate(seenAt, new Date().toISOString());
  const db = await getDatabase();
  const conditions = [];
  const params = [seenAtIso];
  uniqueRefs.forEach((entry, index) => {
    const base = index * 2 + 2;
    conditions.push(`(piece_type = $${base} AND case_code = $${base + 1})`);
    params.push(entry.pieceType, entry.caseCode);
  });

  const result = await db.query(
    `UPDATE alg_library_entries
     SET last_seen_at = GREATEST(last_seen_at, $1)
     WHERE ${conditions.join(" OR ")}
     RETURNING id, piece_type, sheet_name, row_index, case_code, description, alg, memo_word, category, notes, alternate_algs, last_seen_at, updated_at`,
    params
  );

  return (result.rows || []).map(normalizeAlgLibraryEntry);
}

export async function getAlgLibrarySummary(limit = 6) {
  try {
    const db = await getDatabase();
    const [countResult, recentResult, memoCountResult] = await Promise.all([
      db.query(
        `SELECT piece_type, COUNT(*)::int AS count
         FROM alg_library_entries
         GROUP BY piece_type
         ORDER BY piece_type ASC`
      ),
      db.query(
        `SELECT id, piece_type, case_code, description, alg, memo_word, category, notes, alternate_algs, last_seen_at, updated_at
         FROM alg_library_entries
         ORDER BY updated_at DESC
         LIMIT $1`,
        [limit]
      ),
      db.query(
        `SELECT piece_type, COUNT(*)::int AS count
         FROM alg_library_entries
         WHERE COALESCE(memo_word, '') <> ''
         GROUP BY piece_type
         ORDER BY piece_type ASC`
      ),
    ]);

    return {
      counts: countResult.rows || [],
      recentEntries: (recentResult.rows || []).map(normalizeAlgLibraryEntry),
      memoCounts: memoCountResult.rows || [],
    };
  } catch (_error) {
    const entries = readFallbackAlgLibraryEntries();
    const countsByPieceType = entries.reduce((acc, entry) => {
      const pieceType = entry.piece_type || "unknown";
      acc[pieceType] = (acc[pieceType] || 0) + 1;
      return acc;
    }, {});
    const memoCountsByPieceType = entries.reduce((acc, entry) => {
      if (!entry.memo_word) {
        return acc;
      }
      const pieceType = entry.piece_type || "unknown";
      acc[pieceType] = (acc[pieceType] || 0) + 1;
      return acc;
    }, {});
    const counts = Object.keys(countsByPieceType)
      .sort((a, b) => a.localeCompare(b))
      .map((pieceType) => ({ piece_type: pieceType, count: countsByPieceType[pieceType] }));
    const memoCounts = Object.keys(memoCountsByPieceType)
      .sort((a, b) => a.localeCompare(b))
      .map((pieceType) => ({ piece_type: pieceType, count: memoCountsByPieceType[pieceType] }));
    const recentEntries = [...entries]
      .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")))
      .slice(0, limit);

    return {
      counts,
      recentEntries,
      memoCounts,
    };
  }
}
