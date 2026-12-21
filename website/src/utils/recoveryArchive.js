// Shared with the standalone recovery page. No app imports, SQL, writes,
// network access or worker changes. A second PGlite could sync an empty
// filesystem over the first tab's files, even if only used to run SELECT.
const DATABASE = "/pglite/jbld-local-db";
const STORE = "FILE_DATA";
const keys = [
  "sessions", "sessionsCompacted", "activeSessionId", "solves", "averages",
  "sessionChangesPending", "practiceSolves", "practiceSolvesPending", "pendingResult",
  "setting", "jbld-local-alg-library", "jbld-local-app-meta", "jbld-library-preferences",
  "algReviewProgress", "algReviewAttemptRecords", "memoDrillReviews",
];

function readStorage() {
  const storage = {};
  const drafts = Object.keys(window.localStorage).filter(key => key.startsWith("pendingParse:")).sort();
  for (const key of [...keys, ...drafts]) {
    const value = window.localStorage.getItem(key);
    if (value !== null) storage[key] = value;
  }
  return storage;
}

// A WAL segment alone can exceed 16 MB. Encode bounded chunks (multiples
// of three to prevent padding in the middle) and let the browser spool blobs.
function addFile(parts, path, { timestamp, mode, contents }) {
  const time = Number(timestamp);
  if (typeof path !== "string" || !Number.isFinite(time) || !Number.isInteger(mode)) {
    throw new Error("Unknown database record.");
  }
  const meta = JSON.stringify({ path, mode, timestamp: time });
  if (contents === undefined) {
    parts.push(meta);
    return;
  }
  // Emscripten uses signed views for some updated PostgreSQL pages.
  if (!(contents instanceof Uint8Array || contents instanceof Int8Array)) {
    throw new Error("Unknown database file.");
  }
  const bytes = new Uint8Array(contents.buffer, contents.byteOffset, contents.byteLength);
  parts.push(meta.slice(0, -1), ',"contents":"');
  const chunkSize = 3 * 65536;
  for (let start = 0; start < bytes.length; start += chunkSize) {
    const chunk = bytes.subarray(start, start + chunkSize);
    if (typeof chunk.toBase64 === "function") {
      parts.push(new Blob([chunk.toBase64()]));
    } else {
      let raw = "";
      for (let i = 0; i < chunk.length; i += 8192) {
        raw += String.fromCharCode(...chunk.subarray(i, i + 8192));
      }
      parts.push(new Blob([window.btoa(raw)]));
    }
  }
  parts.push('"}');
}

async function copyDatabase(onProgress) {
  const factory = window.indexedDB;
  if (factory.databases && !(await factory.databases()).some(db => db.name === DATABASE)) return null;
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE);
    let missing = false;
    let stopped = false;
    const failed = () => {
      stopped = true;
      reject(new Error("Could not copy the local database."));
    };
    // Never create an empty database, including on older browsers and if
    // the database disappeared after enumeration.
    request.onupgradeneeded = () => {
      missing = true;
      request.transaction.abort();
    };
    request.onerror = () => missing ? resolve(null) : failed();
    request.onblocked = failed;
    request.onsuccess = () => {
      const db = request.result;
      if (stopped || !db.objectStoreNames.contains(STORE)) {
        db.close();
        failed();
        return;
      }
      try {
        const tx = db.transaction(STORE, "readonly");
        const cursor = tx.objectStore(STORE).openCursor();
        const parts = [JSON.stringify({ name: DATABASE, version: db.version }).slice(0, -1), ',"files":['];
        let count = 0;
        tx.onabort = failed;
        tx.oncomplete = () => resolve({ count, blob: new Blob([...parts, "]}"]) });
        cursor.onsuccess = () => {
          const file = cursor.result;
          if (!file) return;
          try {
            if (count) parts.push(",");
            addFile(parts, file.key, file.value);
            count++;
            if (count % 100 === 0) onProgress("Copying database files… " + count);
            file.continue();
          } catch {
            tx.abort();
          }
        };
      } catch {
        failed();
      } finally {
        // Existing transactions finish first. Don't hold up upgrades.
        db.close();
      }
    };
  });
}

export async function createRecoveryArchive(onProgress = () => {}, pending = {}) {
  const capturedAt = new Date().toISOString();
  let storage;
  const warnings = [];
  try {
    storage = readStorage();
  } catch {
    warnings.push("Browser records could not be read.");
  }
  let database;
  try {
    database = await copyDatabase(onProgress);
    if (!database?.count) warnings.push("No database files found.");
  } catch {
    warnings.push("The database could not be copied.");
  }
  if (storage) {
    try {
      if (JSON.stringify(storage) !== JSON.stringify(readStorage())) {
        throw new Error();
      }
    } catch {
      throw new Error("JBLD changed during the copy. Leave it idle and try again.");
    }
  }
  // The app can also see edits that exceeded the localStorage quota.
  // Keep them distinct from the last durable journal for offline comparison.
  const unsaved = {};
  for (const key of ["sessionChangesPending", "practiceSolvesPending"]) {
    if (pending[key] && JSON.stringify(pending[key]) !== storage?.[key]) unsaved[key] = pending[key];
  }
  if (Object.keys(unsaved).length) warnings.push("Some changes are only in memory. Keep JBLD open.");
  if (!database?.count && !Object.keys(storage || {}).length && !Object.keys(unsaved).length) {
    throw new Error("No JBLD data could be read. Use the same browser and profile as the app.");
  }
  const header = JSON.stringify({ format: "jbld-recovery-v1", capturedAt, storage, warnings, unsaved });
  const blob = new Blob([header.slice(0, -1), ',"database":', database?.blob || "null", "}"],
    { type: "application/json" });
  return {
    blob, warnings, fileCount: database?.count || 0,
    stillCurrent: () => !warnings.length && JSON.stringify(storage) === JSON.stringify(readStorage()),
    name: "jbld-recovery-" + capturedAt.replace(/[:.]/g, "-") + ".json",
  };
}
