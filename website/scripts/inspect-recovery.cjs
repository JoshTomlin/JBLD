/* eslint-env es2021, node */
// Offline only. Run on a trusted private JBLD capture, never an arbitrary
// PostgreSQL cluster. No app startup, migrations, sync, or database on disk.
// node scripts/inspect-recovery.cjs ARCHIVE.json [--extract NEW-FILE.json]
const { constants } = require("node:fs");
const { open, unlink } = require("node:fs/promises");
const { PGlite } = require("@electric-sql/pglite");

const DB_NAME = "/pglite/jbld-local-db";
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
class CaptureError extends Error {}
function check(ok, message = "Invalid JBLD recovery archive.") {
  if (!ok) throw new CaptureError(message);
}

// PGlite's loadDataDir accepts a tar rooted at PGDATA. Emit only short,
// unambiguous regular files/directories, with no links or extension records.
function tarHeader(name, entry, directory, size) {
  const block = Buffer.alloc(512);
  const octal = (offset, width, value) => block.write(value.toString(8).padStart(width - 1, "0"), offset);
  block.write(name);
  octal(100, 8, entry.mode & 0o777);
  octal(108, 8, 0);
  octal(116, 8, 0);
  octal(124, 12, size);
  octal(136, 12, Math.floor(entry.timestamp / 1000));
  block.fill(32, 148, 156);
  block.write(directory ? "5" : "0", 156);
  block.write("ustar", 257);
  block.write("00", 263);
  octal(148, 7, block.reduce((sum, byte) => sum + byte, 0));
  return block;
}

function dataDirectory(database) {
  check(isObject(database) && database.name === DB_NAME && database.version === 21 &&
    Array.isArray(database.files) && database.files.length <= 100000);
  const paths = new Map();
  const blocks = [];
  let version;
  for (const entry of database.files) {
    check(isObject(entry) && typeof entry.path === "string" && entry.path.startsWith(DB_NAME + "/"));
    const name = entry.path.slice(DB_NAME.length + 1);
    check(name.length <= 99 && name.split("/").every((part) => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(part)) &&
      !paths.has(name), "Invalid or duplicate database path.");
    check(Number.isSafeInteger(entry.timestamp) && entry.timestamp >= 0 && entry.timestamp < 8e12 &&
      Number.isInteger(entry.mode) && entry.mode >= 0 && entry.mode <= 0xffff);
    const directory = (entry.mode & 0o170000) === 0o040000;
    check(directory ? entry.contents === undefined :
      (entry.mode & 0o170000) === 0o100000 && typeof entry.contents === "string");
    const data = Buffer.from(entry.contents || "", "base64");
    check(directory || data.toString("base64") === entry.contents, "Invalid base64 database file.");
    paths.set(name, directory);
    if (name === "PG_VERSION") version = data.toString("utf8").trim();
    blocks.push(tarHeader(name, entry, directory, data.length), data);
    if (data.length % 512) blocks.push(Buffer.alloc(512 - data.length % 512));
  }
  for (const name of paths.keys()) {
    const slash = name.lastIndexOf("/");
    if (slash >= 0) check(paths.get(name.slice(0, slash)) === true, "Missing database directory.");
  }
  check(version === "18" && paths.get("global/pg_control") === false && paths.get("base") === true,
    "Incomplete or incompatible PostgreSQL capture. The original files were left untouched.");
  blocks.push(Buffer.alloc(1024));
  return new Blob(blocks, { type: "application/x-tar" });
}

// Counts from the cache, journals and database overlap. Never sum them or
// assume all cached records, including deleted attempts, should be restored.
function browserCounts(storage) {
  if (storage === undefined) {
    return { cache: null, pending: null, fallback: null, unreadableStorageEntries: null };
  }
  let unreadable = 0;
  const read = (key, valid, fallback) => {
    if (Object.hasOwn(storage, key)) {
      try {
        const value = JSON.parse(storage[key]);
        if (valid(value)) return value;
      } catch { /* Retain counts from the other keys. */ }
      unreadable++;
    }
    return fallback;
  };
  const array = (key) => read(key, Array.isArray, []);
  const length = (rows) => Array.isArray(rows) ? rows.length : 0;
  const sum = (rows, field) => rows.reduce((n, row) => n + length(row?.[field]), 0);
  const sessions = array("sessions");
  const changes = array("sessionChangesPending");
  const practice = read("practiceSolvesPending", (value) => Array.isArray(value?.solves), null);
  const result = {
    cache: {
      sessions: sessions.length,
      solves: sum(sessions, "solves"),
      summaryOnlySolves: sessions.reduce((n, row) =>
        n + (row?.incomplete && Number.isSafeInteger(row.solveCount) ? row.solveCount : 0), 0),
      practiceSolves: array("practiceSolves").length,
    },
    pending: {
      sessionBatches: changes.length,
      solveWrites: sum(changes, "solves"),
      solveDeletes: sum(changes, "deletedSolveIds"),
      sessionDeletes: sum(changes, "deletedSessionIds"),
      practiceWrites: practice?.complete ? 0 : length(practice?.solves),
      practiceReplacementRows: practice?.complete ? practice.solves.length : null,
      practiceDeletes: length(practice?.deletedIds),
      resultDrafts: read("pendingResult", isObject, null) ? 1 : 0,
      parseDrafts: Object.keys(storage).filter((key) => key.startsWith("pendingParse:")).length,
    },
    fallback: {
      legacyActiveSessionSolves: array("solves").length,
      algorithms: array("jbld-local-alg-library").length,
      drillAttempts: array("algReviewAttemptRecords").length,
    },
    unreadableStorageEntries: unreadable,
  };
  return result;
}

// Both identifiers and projected columns come exclusively from this list.
// Omit app_meta (contains pairing credentials) and unrelated storage entirely.
const TABLES = {
  sessions: "id name puzzle_type scramble_type created_at updated_at tags_json archived",
  solves: "id session_id recorded_at updated_at time_total time_memo time_exec fluidness move_count alg_count tps success dnf scramble solve_alg txt_solve link cube_orientation parse_error parse_version parity_count flip_count twist_count comm_stats_json move_timeline_json result_json",
  practice_solves: "id position record_json",
  alg_library_entries: "id piece_type sheet_name row_index case_code comm_notation expanded_alg description alg memo_word category notes alternate_algs last_seen_at created_at updated_at",
};

async function inspectTables(tx, output) {
  await tx.exec("SET TRANSACTION READ ONLY; SET LOCAL search_path = pg_catalog; SET LOCAL row_security = off");
  const counts = {};
  if (output) await output.writeFile("{");
  let separator = "";
  for (const [table, fields] of Object.entries(TABLES)) {
    const { rows } = await tx.query(`
      SELECT a.attname FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE n.nspname = 'public' AND c.relname = $1 AND c.relkind = 'r'
        AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
        AND a.atttypid IN ('text'::regtype, 'int4'::regtype, 'float8'::regtype,
                           'timestamptz'::regtype, 'bool'::regtype)
    `, [table]);
    if (!rows.length) {
      counts[table] = null;
      continue;
    }
    const from = " FROM ONLY public." + table;
    counts[table] = (await tx.query("SELECT count(*)::int AS n" + from)).rows[0].n;
    if (!output) continue;
    const columns = fields.split(" ").filter((field) => rows.some((row) => row.attname === field));
    check(columns.includes("id"), "Unrecognized table schema.");
    await output.writeFile(separator + JSON.stringify(table) + ":[");
    await tx.exec("DECLARE records NO SCROLL CURSOR FOR SELECT " + columns.join(",") + from);
    let written = 0;
    for (;;) {
      const { rows: page } = await tx.query("FETCH FORWARD 32 FROM records");
      if (!page.length) break;
      await output.writeFile((written ? "," : "") + JSON.stringify(page).slice(1, -1));
      written += page.length;
    }
    await tx.exec("CLOSE records");
    check(written === counts[table], "Extraction count mismatch.");
    await output.writeFile("]");
    separator = ",";
  }
  if (output) await output.writeFile("}\n");
  return counts;
}

async function inspectDatabase(database, extract) {
  const loadDataDir = dataDirectory(database);
  // No dataDir argument means MemoryFS. The original capture is never mounted.
  const db = await PGlite.create({ loadDataDir });
  try {
    const output = extract ? await open(extract, "wx", 0o600) : null;
    try {
      return await db.transaction((tx) => inspectTables(tx, output));
    } catch (error) {
      if (output) await unlink(extract).catch(() => {});
      throw error;
    } finally {
      if (output) await output.close();
    }
  } finally {
    await db.close();
  }
}

async function inspectCapture(capture, extract) {
  check(isObject(capture) && capture.format === "jbld-recovery-v1" &&
    typeof capture.capturedAt === "string" && /^\d{4}-\d{2}-\d{2}T/.test(capture.capturedAt) &&
    Number.isFinite(Date.parse(capture.capturedAt)) &&
    ((isObject(capture.storage) && Object.values(capture.storage).every((value) => typeof value === "string")) ||
      (capture.storage === undefined && (isObject(capture.database) || isObject(capture.unsaved)) && Array.isArray(capture.warnings) &&
       capture.warnings.length > 0)));
  const counts = { database: null, ...browserCounts(capture.storage) };
  if (isObject(capture.unsaved) && Object.keys(capture.unsaved).length) {
    const memory = {};
    for (const key of ["sessionChangesPending", "practiceSolvesPending"]) {
      if (Object.hasOwn(capture.unsaved, key)) memory[key] = JSON.stringify(capture.unsaved[key]);
    }
    counts.inMemory = browserCounts(memory).pending;
  }
  if (Array.isArray(capture.warnings)) counts.captureWarnings = capture.warnings.length;
  try {
    if (capture.database !== null) counts.database = await inspectDatabase(capture.database, extract);
    else check(!extract, "No database in capture. No extraction created.");
    return counts;
  } catch (error) {
    // A partial PG filesystem can still accompany good browser journals.
    error.browserReport = counts;
    throw error;
  }
}

async function main(args) {
  check((args.length === 1 || (args.length === 3 && args[1] === "--extract")) && !args[0].startsWith("--"),
    "Usage: node scripts/inspect-recovery.cjs ARCHIVE.json [--extract NEW-FILE.json]");
  const file = await open(args[0], constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let capture;
  try {
    const stat = await file.stat();
    check(stat.isFile() && stat.size < 512 * 1024 * 1024, "Expected a regular recovery file under 512 MiB.");
    capture = JSON.parse(await file.readFile("utf8"));
  } finally {
    await file.close();
  }
  console.log(JSON.stringify(await inspectCapture(capture, args[2]), null, 2));
}

if (require.main === module) main(process.argv.slice(2)).catch((error) => {
  // Never print file paths, database error details or malformed JSON fragments.
  if (error.browserReport) console.log(JSON.stringify(error.browserReport, null, 2));
  console.error(error instanceof CaptureError ? error.message : error.code === "EEXIST"
    ? "Extraction destination already exists." : "Recovery inspection failed. The original archive was not changed.");
  process.exitCode = 1;
});

module.exports = { inspectCapture, browserCounts };
