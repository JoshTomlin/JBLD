"use strict";

// Deliberately local-only. The web service has no route for setting a baseline,
// downloading an entire history or deleting a snapshot.
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { getBaseline, saveSnapshot, readSnapshot } = require("./archive.cjs");

async function pin(root, filename) {
  const source = await fs.readFile(filename);
  const digest = createHash("sha256").update(source).digest("hex");
  const verifier = path.resolve(__dirname, "../website/scripts/verify-phone-backup.cjs");
  // Separate process and a disposable database. A retry after interruption
  // verifies the same bytes again. Never import into a working database.
  const { stdout } = await promisify(execFile)(process.execPath, [verifier, path.resolve(filename)], {
    cwd: path.resolve(__dirname, "../website"), timeout: 10 * 60 * 1000,
  });
  const report = JSON.parse(stdout);
  if (report.id !== digest) throw new Error("Source changed during verification.");
  if (!report.differences?.changedCases) {
    throw new Error("No personal changes detected. Keep the file for manual review.");
  }
  const saved = await saveSnapshot(root, source, { baseline: true });
  const restored = await readSnapshot(root, saved.id);
  if (!restored.equals(source)) throw new Error("Failed final verification.");
  return { ...saved, differences: report.differences };
}

async function run([command, directory, file, destination]) {
  if (!directory) throw new Error("Specify a private storage folder.");
  const root = path.resolve(directory);
  switch (command) {
    case "status": return (await getBaseline(root)) || { baseline: false };
    case "pin": return pin(root, file);
    case "incoming": {
      const known = await getBaseline(root);
      if (known) return known;
      const inbox = path.join(root, "incoming");
      const files = (await fs.readdir(inbox)).filter(name => /^[a-f0-9]{64}\.json$/.test(name));
      if (!files.length) return { waiting: true };
      if (files.length !== 1) throw new Error("Select one source explicitly.");
      return pin(root, path.join(inbox, files[0]));
    }
    case "extract": {
      const id = file === "baseline" ? (await getBaseline(root))?.id : file;
      const bytes = await readSnapshot(root, id);
      const output = await fs.open(destination, "wx", 0o600);
      try { await output.writeFile(bytes); await output.sync(); } finally { await output.close(); }
      if (!(await fs.readFile(destination)).equals(bytes)) throw new Error("Recovery file mismatch.");
      return { id, bytes: bytes.length };
    }
    default: throw new Error("Use status, pin, incoming or extract.");
  }
}

module.exports = { run };
if (require.main === module) {
  process.umask(0o077);
  run(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(error => {
    // Child errors may include user paths, file contents or SQL. Keep those
    // out of the journal, even if a dependency rejects a personal record.
    const reason = ["EEXIST", "ENOENT", "BASELINE_LOCKED", "INVALID_BACKUP"].includes(error.code)
      ? error.code : "Verification or storage failed";
    console.error(reason + ". Keep the source backup. No existing copy was replaced.");
    process.exitCode = 1;
  });
}
