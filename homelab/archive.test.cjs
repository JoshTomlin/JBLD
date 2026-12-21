"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { gzipSync } = require("node:zlib");
const { inspect, saveSnapshot, readSnapshot, getBaseline, readBaselineLibrary } = require("./archive.cjs");
const { fixture } = require("./fixture.cjs");

const sha = (data) => createHash("sha256").update(data).digest("hex");
const bytes = (data) => Buffer.from(JSON.stringify(data));

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "jbld-test-archive-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return path.join(dir, "new", "private");
}

test("only explicit baseline creation can start the archive", async (t) => {
  const root = await setup(t);
  assert.equal(await getBaseline(root), null);
  await assert.rejects(readBaselineLibrary(root), { code: "BASELINE_REQUIRED" });
  await assert.rejects(saveSnapshot(root, bytes(fixture())), { code: "BASELINE_REQUIRED" });
  await assert.rejects(readSnapshot(root, "a".repeat(64)), { code: "BASELINE_REQUIRED" });
  await assert.rejects(fs.stat(root), { code: "ENOENT" });
});

test("a full v4 export from the app round-trips through its restore reader", async (t) => {
  const { createBackupBlob } = await import("../website/src/utils/backupExport.js");
  const { drillBackup, readSolveBackup } = await import("../website/src/utils/solveBackup.js");
  const root = await setup(t);
  const { algLibrary, drill, ...fields } = fixture();
  // Cross a Blob chunk boundary with a synthetic reconstruction history.
  fields.sessions[0].solves[0].recordingContext.events =
    Array.from({ length: 10000 }, (_, i) => ({ notation: "U", timestamp: i * 200 }));
  const progress = { currentIndex: 0, queue: algLibrary.entries, currentEntry: algLibrary.entries[0] };
  const blob = await createBackupBlob({
    ...fields, drill: drillBackup(drill.attempts, progress), libraryEntries: algLibrary.entries,
  });
  const raw = Buffer.from(await blob.arrayBuffer());
  assert.ok(raw.length > 256 * 1024);
  const { counts, entries } = inspect(raw);
  assert.deepEqual(entries, algLibrary.entries);
  const pin = await saveSnapshot(root, raw, { baseline: true });
  assert.deepEqual(counts, pin.counts);
  const restored = new Blob([await readSnapshot(root, pin.id)]);
  const backup = await readSolveBackup(restored);
  assert.deepEqual(backup.algLibraryEntries, algLibrary.entries);
  assert.deepEqual(backup, await readSolveBackup(blob));
});

test("preserves exact raw bytes and exposes only the pinned library", async (t) => {
  const root = await setup(t);
  const data = fixture();
  const raw = Buffer.from("\ufeff" + JSON.stringify(data, null, 2) + "\r\n");
  const pinned = await saveSnapshot(root, raw, { baseline: true });
  const file = path.join(root, "snapshots", "baseline", pinned.id + ".json.gz");
  assert.deepEqual(pinned, {
    id: sha(raw), bytes: raw.length, compressedBytes: (await fs.stat(file)).size,
    counts: { sessions: 2, solves: 2, practice: 1, algorithms: 3, memoWords: 2, alternates: 2, drills: 1 },
    baseline: true,
  });
  assert.deepEqual(await saveSnapshot(root, raw), pinned);
  assert.deepEqual(await saveSnapshot(root, raw, { baseline: true }), pinned);
  assert.deepEqual(await readSnapshot(root, pinned.id), raw);
  const other = bytes(fixture("edited after baseline"));
  await assert.rejects(saveSnapshot(root, other, { baseline: true }), { code: "BASELINE_LOCKED" });
  const saved = await saveSnapshot(root, other);
  assert.equal(saved.baseline, false);
  assert.equal(saved.id, sha(other));
  assert.deepEqual(await readSnapshot(root, saved.id), other);
  assert.deepEqual(await readBaselineLibrary(root), { version: 1, entries: data.algLibrary.entries });
  assert.deepEqual(await getBaseline(root), pinned);
  for (const name of [root, path.join(root, "snapshots"), path.dirname(file), file,
    path.join(root, "snapshots", saved.id + ".json.gz")]) {
    assert.equal((await fs.stat(name)).mode & 0o077, 0);
  }
});

test("a competing initial pin never leaves an alternative baseline or unacknowledged snapshot", async (t) => {
  const root = await setup(t);
  const candidates = Array.from({ length: 12 }, (_, i) => bytes(fixture("initial-" + (i % 3))));
  const results = await Promise.allSettled(candidates.map((raw) => saveSnapshot(root, raw, { baseline: true })));
  const pin = await getBaseline(root);
  assert(pin);
  for (const [index, result] of results.entries()) {
    if (sha(candidates[index]) === pin.id) {
      assert.deepEqual(result, { status: "fulfilled", value: pin });
    } else {
      assert.equal(result.status, "rejected");
      assert.equal(result.reason.code, "BASELINE_LOCKED");
    }
  }
  assert.deepEqual(await fs.readdir(path.join(root, "snapshots")), ["baseline"]);
  assert.deepEqual(await readSnapshot(root, pin.id), candidates.find((raw) => sha(raw) === pin.id));
});

test("concurrent retries leave one immutable file per distinct snapshot", async (t) => {
  const root = await setup(t);
  const pin = await saveSnapshot(root, bytes(fixture()), { baseline: true });
  const candidates = Array.from({ length: 15 }, (_, i) => bytes(fixture("next-" + (i % 3))));
  const results = await Promise.all(candidates.map((raw) => saveSnapshot(root, raw)));
  const store = path.join(root, "snapshots");
  assert.equal((await fs.readdir(store)).length, 4);
  for (const [index, result] of results.entries()) {
    assert.equal(result.id, sha(candidates[index]));
    assert.deepEqual(await readSnapshot(root, result.id), candidates[index]);
  }
  const file = path.join(store, results[0].id + ".json.gz");
  const before = await fs.stat(file);
  assert.deepEqual(await saveSnapshot(root, candidates[0]), results[0]);
  assert.equal((await fs.stat(file)).ino, before.ino);
  assert.deepEqual(await getBaseline(root), pin);
});

test("invalid formats, truncated history, duplicate records and incomplete libraries cannot be pinned", async (t) => {
  const root = await setup(t);
  const invalid = [
    (d) => { d.version = 3; }, (d) => { d.sessions = []; },
    (d) => { d.activeSessionId = ["session"]; },
    (d) => { d.sessions[0].incomplete = true; }, (d) => { d.sessions[0].solveCount = 9; },
    (d) => { d.sessions[0].archived = true; }, (d) => { d.sessions[0].solves = [null]; },
    (d) => { d.sessions[1].id = d.sessions[0].id; }, (d) => { d.sessions[1].solves[0].id = "1"; },
    (d) => { delete d.practiceSolves; }, (d) => { d.practiceSolves.push(d.practiceSolves[0]); },
    (d) => { d.practiceSolves[0].practice_type = "invalid"; },
    (d) => { delete d.parseSettings; }, (d) => { delete d.libraryPreferences; },
    (d) => { delete d.memoReviews; }, (d) => { delete d.drill; },
    (d) => { d.drill.attempts.push(d.drill.attempts[0]); },
    (d) => { d.drill.progress = { queue: [], currentIndex: 0 }; },
    (d) => { d.algLibrary.totalCount++; }, (d) => { d.algLibrary.entries = []; d.algLibrary.totalCount = 0; },
    (d) => { d.algLibrary.entries[0].id = "corner-bd"; },
    (d) => { delete d.algLibrary.entries[1].id; }, (d) => { delete d.algLibrary.entries[1].alg; },
    (d) => { d.algLibrary.entries[1].piece_type = "corner_memo"; },
    (d) => { d.algLibrary.entries[2].case_code = "ab"; },
    (d) => { d.algLibrary.entries.forEach((entry) => { entry.memo_word = "  "; }); },
    (d) => { d.algLibrary.entries.forEach((entry) => { entry.alg = ""; }); },
    (d) => { d.algLibrary.entries[0].alternate_algs = [1]; },
  ];
  for (const invalidate of invalid) {
    const data = fixture();
    invalidate(data);
    await assert.rejects(saveSnapshot(root, bytes(data), { baseline: true }), { code: "INVALID_BACKUP" }, String(invalidate));
  }
  for (const raw of [Buffer.from("{"), Buffer.from([255]), bytes(null), bytes(fixture().algLibrary)]) {
    await assert.rejects(saveSnapshot(root, raw, { baseline: true }), { code: "INVALID_BACKUP" });
  }
  assert.equal(await getBaseline(root), null);
});

test("valid empty histories and a paused drill are preserved, and input is copied before awaiting I/O", async (t) => {
  const root = await setup(t);
  const data = fixture();
  data.sessions = [{ id: "session", solves: [] }];
  data.practiceSolves = [];
  data.drill = { version: 1, attempts: [], progress: { currentIndex: 0, queue: [{ piece_type: "edge", case_code: "AB" }] } };
  const input = bytes(data);
  const saving = saveSnapshot(root, input, { baseline: true });
  input.fill(0);
  const pin = await saving;
  assert.equal(pin.counts.solves, 0);
  assert.deepEqual(await readSnapshot(root, pin.id), bytes(data));
});

test("corruption is detected on read and replay and never overwritten", async (t) => {
  const root = await setup(t);
  const raw = bytes(fixture());
  const pin = await saveSnapshot(root, raw, { baseline: true });
  const later = bytes(fixture("later"));
  const other = await saveSnapshot(root, later);
  const file = path.join(root, "snapshots", other.id + ".json.gz");
  await fs.writeFile(file, gzipSync(raw)); // Valid gzip, wrong uncompressed hash.
  await assert.rejects(readSnapshot(root, other.id), { code: "EIO" });
  await assert.rejects(saveSnapshot(root, later), { code: "EIO" });
  assert.deepEqual(await fs.readFile(file), gzipSync(raw));
  const base = path.join(root, "snapshots", "baseline", pin.id + ".json.gz");
  await fs.writeFile(base, "broken");
  await assert.rejects(readBaselineLibrary(root), { code: "EIO" });
  await assert.rejects(getBaseline(root), { code: "EIO" });
  await assert.rejects(saveSnapshot(root, raw, { baseline: true }), { code: "EIO" });
  await assert.rejects(saveSnapshot(root, later), { code: "EIO" });
  assert.equal(await fs.readFile(base, "utf8"), "broken");
});

test("a partially restored archive cannot be silently repinned", async (t) => {
  const root = await setup(t);
  await saveSnapshot(root, bytes(fixture()), { baseline: true });
  const later = bytes(fixture("later"));
  await saveSnapshot(root, later);
  await fs.rename(path.join(root, "snapshots", "baseline"), path.join(root, "original"));
  await assert.rejects(getBaseline(root), { code: "EIO" });
  await assert.rejects(saveSnapshot(root, later, { baseline: true }), { code: "EIO" });
});

test("untrusted ids, symlinks and files with unsafe permissions are refused", async (t) => {
  const root = await setup(t);
  const pin = await saveSnapshot(root, bytes(fixture()), { baseline: true });
  for (const id of ["../baseline", "a".repeat(63), "A".repeat(64), ["a".repeat(64)]]) {
    await assert.rejects(readSnapshot(root, id), { code: "INVALID_BACKUP" });
  }
  const other = bytes(fixture("later"));
  const dir = path.join(root, "snapshots");
  await fs.symlink(path.join(dir, "baseline", pin.id + ".json.gz"), path.join(dir, sha(other) + ".json.gz"));
  await assert.rejects(readSnapshot(root, sha(other)), { code: "ELOOP" });
  await assert.rejects(saveSnapshot(root, other), { code: "ELOOP" });
  await fs.chmod(path.join(dir, "baseline", pin.id + ".json.gz"), 0o640);
  await assert.rejects(readSnapshot(root, pin.id), { code: "EIO" });
  await assert.rejects(saveSnapshot(root, other), { code: "EIO" });
});
