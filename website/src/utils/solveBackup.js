const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function uniqueId(value, fallback, ids) {
  const id = value ?? fallback;
  if (!["string", "number"].includes(typeof id) || !String(id).trim() || ids.has(String(id))) {
    throw new Error("The backup contains a duplicate or invalid record ID.");
  }
  ids.add(String(id));
  return String(id);
}

function entryRef(entry) {
  if (!entry) return null;
  const piece_type = entry.piece_type || entry.pieceType;
  const case_code = entry.case_code || entry.caseCode;
  if (typeof piece_type !== "string" || typeof case_code !== "string" || !case_code || !piece_type) {
    throw new Error("A paused review contains an invalid case.");
  }
  return { id: entry.id, piece_type, case_code };
}

// Rehydrate cases from the restored library, including any later edits.
// Never resume an old copy of the global attempt history.
export function drillBackup(attempts, progress) {
  if (!Array.isArray(attempts) || attempts.some((row) => !isRecord(row))) {
    throw new Error("Backup contains invalid drill history.");
  }
  const ids = new Set();
  for (const row of attempts) uniqueId(row.id, null, ids);
  if (progress == null) return { version: 1, attempts, progress: null };
  if (!isRecord(progress) || !Array.isArray(progress.queue) || !progress.queue.length ||
      !Number.isInteger(progress.currentIndex) || progress.currentIndex < 0 ||
      progress.currentIndex >= progress.queue.length || progress.queue.some((entry) => !entry) ||
      (progress.reviewEntries != null && !Array.isArray(progress.reviewEntries))) {
    throw new Error("Backup contains invalid paused review progress.");
  }
  const { attemptRecords, ...cursor } = progress;
  return {
    version: 1, attempts,
    progress: {
      ...cursor,
      queue: progress.queue.map(entryRef),
      currentEntry: entryRef(progress.currentEntry),
      nextEntry: entryRef(progress.nextEntry),
      lastCommEntry: entryRef(progress.lastCommEntry),
      reviewEntries: (progress.reviewEntries || []).map(entryRef),
    },
  };
}

function readFile(file) {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("This file could not be read."));
    reader.readAsText(file);
  });
}

export async function readSolveBackup(file) {
  const text = await readFile(file);
  let backup;
  try {
    backup = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (_error) {
    throw new Error("This file is not a valid JBLD JSON backup.");
  }
  if (backup?.format === "jbld-recovery-v1") {
    throw new Error("Keep this recovery file for offline inspection. Restore requires a full JBLD backup.");
  }
  if (!Array.isArray(backup?.sessions) || !backup.sessions.length) {
    throw new Error("Backup file does not contain any sessions.");
  }

  const sessionIds = new Set();
  const solveIds = new Set();
  const sessions = backup.sessions.map((session, index) => {
    if (!isRecord(session) || !Array.isArray(session.solves) || session.solves.some((solve) => !isRecord(solve))) {
      throw new Error("Backup contains invalid session history.");
    }
    if (session.incomplete || session.solveCount > session.solves.length) {
      throw new Error("This file contains a session summary without its solve records.");
    }
    if ((session.tags != null && (!Array.isArray(session.tags) || session.tags.some((tag) => typeof tag !== "string"))) ||
        (session.archived != null && typeof session.archived !== "boolean")) {
      throw new Error("Invalid session tags or archive status.");
    }
    const id = uniqueId(session.id, `session-restored-${index}`, sessionIds);
    return {
      ...session,
      id,
      name: session.name || `Session ${index + 1}`,
      solves: session.solves.map((solve, position) => ({
        ...solve,
        id: uniqueId(solve.id, `solve-restored-${id}-${position}`, solveIds),
      })),
    };
  });
  const openSessions = sessions.filter((session) => !session.archived);
  if (!openSessions.length) throw new Error("Backup has no active sessions.");
  const activeSessionId = openSessions.find((session) => session.id === String(backup.activeSessionId))?.id || openSessions[0].id;
  const { practiceSolves } = backup;
  if (practiceSolves !== undefined && (!Array.isArray(practiceSolves) || practiceSolves.some(
    (solve) => !isRecord(solve) || !["edges", "corners"].includes(solve.practice_type)
  ))) {
    throw new Error("Backup contains invalid practice history.");
  }

  const practiceIds = new Set();
  const practice = practiceSolves?.map((solve, i) => ({
    ...solve, id: uniqueId(solve.id, `practice-restored-${i}`, practiceIds),
  }));
  if (backup.drill !== undefined && (backup.drill?.version !== 1 || !("progress" in backup.drill))) {
    throw new Error("Unrecognized drill backup format.");
  }

  // Version 1 was sessions-only. Later files store the library inside algLibrary,
  // or in algLibraryEntries (older exports can contain both).
  const algLibraryEntries = backup.algLibrary?.entries ?? backup.algLibraryEntries ?? [];
  if (!Array.isArray(algLibraryEntries) || algLibraryEntries.some((entry) => !isRecord(entry) || !(entry.case_code || entry.caseCode))) {
    throw new Error("Backup contains an invalid algorithm library.");
  }

  return {
    sessions, activeSessionId, practiceSolves: practice, algLibraryEntries,
    legacyBundle: (backup.version ?? 1) < 4,
    drill: backup.drill === undefined ? undefined : drillBackup(backup.drill.attempts, backup.drill.progress),
    parseSettings: isRecord(backup.parseSettings) ? backup.parseSettings : null,
    libraryPreferences: backup.libraryPreferences,
    memoReviews: backup.memoReviews,
  };
}
