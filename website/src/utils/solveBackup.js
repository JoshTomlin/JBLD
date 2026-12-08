const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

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
  if (!Array.isArray(backup?.sessions) || !backup.sessions.length) {
    throw new Error("Backup file does not contain any sessions.");
  }

  const sessions = backup.sessions.map((session, index) => {
    if (!isRecord(session) || !Array.isArray(session.solves) || session.solves.some((solve) => !isRecord(solve))) {
      throw new Error("Backup contains invalid session history.");
    }
    if (session.solveCount > session.solves.length) {
      throw new Error("This file contains a session summary without its solve records.");
    }
    const id = String(session.id ?? `session-restored-${index}`);
    return {
      ...session,
      id,
      name: session.name || `Session ${index + 1}`,
      solves: session.solves.map((solve, position) => ({
        ...solve,
        id: String(solve.id ?? `solve-restored-${id}-${position}`),
      })),
    };
  });
  const activeSessionId = sessions.find((session) => session.id === String(backup.activeSessionId))?.id || sessions[0].id;
  const { practiceSolves } = backup;
  if (practiceSolves !== undefined && (!Array.isArray(practiceSolves) || practiceSolves.some(
    (solve) => !isRecord(solve) || !["edges", "corners"].includes(solve.practice_type)
  ))) {
    throw new Error("Backup contains invalid practice history.");
  }

  // Version 1 was sessions-only. Later files store the library inside algLibrary,
  // or in algLibraryEntries (older exports can contain both).
  const algLibraryEntries = backup.algLibrary?.entries ?? backup.algLibraryEntries ?? [];
  if (!Array.isArray(algLibraryEntries) || algLibraryEntries.some((entry) => !isRecord(entry) || !(entry.case_code || entry.caseCode))) {
    throw new Error("Backup contains an invalid algorithm library.");
  }

  return {
    sessions, activeSessionId, practiceSolves, algLibraryEntries,
    parseSettings: isRecord(backup.parseSettings) ? backup.parseSettings : null,
    libraryPreferences: backup.libraryPreferences,
    memoReviews: backup.memoReviews,
  };
}
