"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const { O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK, O_RDONLY } = require("node:fs").constants;
const path = require("node:path");
const { promisify } = require("node:util");
const zlib = require("node:zlib");

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const validId = (id) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id);
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const text = (v) => typeof v === "string" && v.trim().length > 0;
const failure = (code, message) => Object.assign(new Error(message), { code });
const missing = () => failure("BASELINE_REQUIRED", "Save the personal baseline first.");
const locked = () => failure("BASELINE_LOCKED", "The personal baseline is already pinned.");
const corrupt = () => failure("EIO", "The stored snapshot could not be verified.");

function check(ok) {
  if (!ok) throw failure("INVALID_BACKUP", "Expected a complete JBLD version 4 backup.");
}

function unique(id, seen) {
  check((text(id) || Number.isSafeInteger(id)) && !seen.has(String(id)));
  seen.add(String(id));
}

function checkCase(entry) {
  check(object(entry) && text(entry.piece_type ?? entry.pieceType) && text(entry.case_code ?? entry.caseCode));
}

function checkDrill(drill) {
  check(drill?.version === 1 && Array.isArray(drill.attempts));
  const seen = new Set();
  for (const attempt of drill.attempts) unique(attempt?.id, seen);
  const p = drill.progress;
  if (p === null) return;
  check(object(p) && Array.isArray(p.queue) && Number.isInteger(p.currentIndex) &&
    p.currentIndex >= 0 && p.currentIndex < p.queue.length &&
    (p.reviewEntries == null || Array.isArray(p.reviewEntries)));
  p.queue.forEach(checkCase);
  for (const entry of [p.currentEntry, p.nextEntry, p.lastCommEntry, ...(p.reviewEntries || [])]) {
    if (entry != null) checkCase(entry);
  }
}

// Deliberately stricter than the application's legacy importer. A partial
// export, startup preview or library-only file must never become the baseline.
function inspect(raw) {
  let data;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    check(false);
  }
  check(data?.version === 4 && Array.isArray(data.sessions) && data.sessions.length &&
    (text(data.activeSessionId) || Number.isSafeInteger(data.activeSessionId)) &&
    Array.isArray(data.practiceSolves) && object(data.memoReviews) && object(data.libraryPreferences) &&
    (data.parseSettings === null || object(data.parseSettings)));
  checkDrill(data.drill);

  const sessions = new Set(), solves = new Set(), practice = new Set();
  let active = false;
  for (const session of data.sessions) {
    check(object(session) && !session.incomplete && Array.isArray(session.solves) &&
      (session.solveCount == null || session.solveCount === session.solves.length) &&
      (session.archived == null || typeof session.archived === "boolean") &&
      (session.tags == null || (Array.isArray(session.tags) && session.tags.every((tag) => typeof tag === "string"))));
    unique(session.id, sessions);
    if (!session.archived && String(session.id) === String(data.activeSessionId)) active = true;
    for (const solve of session.solves) unique(solve?.id, solves);
  }
  check(active);
  for (const row of data.practiceSolves) {
    check(row?.practice_type === "edges" || row?.practice_type === "corners");
    unique(row.id, practice);
  }

  const library = data.algLibrary;
  check(library?.version === 1 && Array.isArray(library.entries) && library.entries.length &&
    (library.totalCount === undefined || library.totalCount === library.entries.length));
  const ids = new Set(), cases = new Set();
  let memoWords = 0, alternates = 0, hasMoves = false;
  for (const entry of library.entries) {
    checkCase(entry);
    // Match the app's personal library importer. Old detached memo rows
    // cannot be pinned, but an authored blank algorithm must survive intact.
    check(text(entry.id));
    unique(entry.id, ids);
    const type = (entry.piece_type ?? entry.pieceType).trim().toLowerCase();
    check(type !== "edge_memo" && type !== "corner_memo");
    const code = (entry.case_code ?? entry.caseCode).trim().toUpperCase();
    unique(JSON.stringify([type, code]), cases);
    const alg = entry.alg ?? entry.expandedAlg ?? entry.expanded_alg;
    const word = entry.memo_word !== undefined ? entry.memo_word : entry.memoWord ?? entry.memo;
    const options = entry.alternate_algs ?? entry.alternateAlgs ?? [];
    check(typeof alg === "string" && (word == null || typeof word === "string") &&
      Array.isArray(options) && options.every((a) => typeof a === "string"));
    if (text(alg)) hasMoves = true;
    if (text(word)) memoWords++;
    alternates += options.filter(text).length;
  }
  check(hasMoves && memoWords > 0);

  const counts = {
    sessions: sessions.size, solves: solves.size, practice: practice.size,
    algorithms: library.entries.length, memoWords, alternates, drills: data.drill.attempts.length,
  };
  return { counts, entries: library.entries };
}

async function syncDirectory(dir) {
  const handle = await fs.open(dir, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}

async function privateDirectory(dir) {
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || (stat.mode & 0o077)) throw corrupt();
}

async function prepare(root) {
  const store = path.join(root, "snapshots");
  const first = await fs.mkdir(store, { recursive: true, mode: 0o700 });
  await privateDirectory(store);
  // Persist each new directory entry, including a newly created archive root.
  if (first) {
    let dir = path.resolve(store);
    for (;;) {
      await syncDirectory(path.dirname(dir));
      if (dir === path.resolve(first)) break;
      dir = path.dirname(dir);
    }
  }
  return store;
}

async function baselineId(store) {
  const dir = path.join(store, "baseline");
  try {
    await privateDirectory(store);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  try {
    await privateDirectory(dir);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    // If a disk was only partially restored, don't establish a new pin over
    // an existing history. Another writer may have just published its pin.
    const names = await fs.readdir(store);
    if (!names.includes("baseline")) {
      if (names.some((name) => name.endsWith(".json.gz"))) throw corrupt();
      return null;
    }
    await privateDirectory(dir);
  }
  const names = await fs.readdir(dir);
  const id = names[0]?.split(".")[0];
  if (names.length !== 1 || !validId(id) || names[0] !== id + ".json.gz") throw corrupt();
  return id;
}

async function verified(file, id) {
  const handle = await fs.open(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  let bytes;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || (stat.mode & 0o077)) throw corrupt();
    bytes = await handle.readFile();
  } finally {
    await handle.close();
  }
  let raw;
  try { raw = await gunzip(bytes); } catch { throw corrupt(); }
  if (digest(raw) !== id) throw corrupt();
  return { raw, compressedBytes: bytes.length };
}

async function loadBaseline(root) {
  const store = path.join(root, "snapshots");
  const id = await baselineId(store);
  if (!id) return null;
  const { raw, compressedBytes } = await verified(path.join(store, "baseline", id + ".json.gz"), id);
  const { entries, counts } = inspect(raw);
  return { info: { id, bytes: raw.length, compressedBytes, counts, baseline: true }, entries };
}

async function getBaseline(root) {
  return (await loadBaseline(root))?.info ?? null;
}

async function readBaselineLibrary(root) {
  const pin = await loadBaseline(root);
  if (!pin) throw missing();
  return { version: 1, entries: pin.entries };
}

async function readSnapshot(root, id) {
  check(validId(id));
  const store = path.join(root, "snapshots");
  const pin = await baselineId(store);
  if (!pin) throw missing();
  const directory = pin === id ? path.join(store, "baseline") : store;
  const { raw } = await verified(path.join(directory, id + ".json.gz"), id);
  return raw;
}

// Publish only complete, fsynced and re-read snapshots. A nonempty directory
// rename elects exactly one baseline across processes, even if they pin
// different content. An ordinary hard link never replaces an existing inode.
async function saveSnapshot(root, rawBuffer, { baseline = false } = {}) {
  check(Buffer.isBuffer(rawBuffer) && typeof baseline === "boolean");
  const raw = Buffer.from(rawBuffer);
  const { counts } = inspect(raw);
  const id = digest(raw);
  const pin = await getBaseline(root);
  if (!pin && !baseline) throw missing();
  if (pin?.id === id) {
    // A racing writer may have just renamed its stage without syncing yet.
    await syncDirectory(path.join(root, "snapshots"));
    return pin;
  }
  if (pin && baseline) throw locked();

  const store = await prepare(root);
  const stage = await fs.mkdtemp(path.join(store, ".pending-"));
  const file = path.join(stage, id + ".json.gz");
  let moved = false;
  try {
    const handle = await fs.open(file, "wx", 0o600);
    try {
      await handle.writeFile(await gzip(raw));
      await handle.sync();
    } finally {
      await handle.close();
    }
    let { compressedBytes } = await verified(file, id);
    if (baseline) {
      await syncDirectory(stage);
      try {
        await fs.rename(stage, path.join(store, "baseline"));
        moved = true;
      } catch (error) {
        if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") throw error;
        const winner = await getBaseline(root);
        if (winner?.id !== id) throw locked();
        compressedBytes = winner.compressedBytes;
      }
    } else {
      const target = path.join(store, id + ".json.gz");
      try {
        await fs.link(file, target);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        ({ compressedBytes } = await verified(target, id));
      }
    }
    return { id, bytes: raw.length, compressedBytes, counts, baseline };
  } finally {
    if (!moved) {
      await fs.rm(file, { force: true });
      await fs.rmdir(stage);
    }
    await syncDirectory(store);
  }
}

module.exports = { inspect, saveSnapshot, readSnapshot, getBaseline, readBaselineLibrary };
