// Never put a SQL query, a recording, or an arbitrary exception message in a
// status banner. Use the operation and the small set of actionable failures.
export function historyFailure(error, kind) {
  const stage = error?.jbldStage || kind;
  if (error?.code === "INCOMPLETE_SESSION_PREVIEW") {
    return { stage, missing: true, message: "Session history is incomplete. Save a recovery file in Backup before restoring." };
  }
  if (error?.name === "QuotaExceededError") {
    return { stage, message: "Device storage is full. Free space without clearing JBLD data." };
  }
  if (error?.name === "SecurityError" || error?.name === "NotAllowedError") {
    return { stage, message: "This browser blocked access to site storage." };
  }
  const messages = {
    runtime: "Couldn’t load the database files. Check your connection.",
    open: "Couldn’t open this device’s database.",
    migration: "Couldn’t upgrade the local database.",
    session: "Couldn’t load full session history.",
    practice: "Couldn’t load practice history.",
    library: "Couldn’t load the algorithm library.",
  };
  return { stage, message: (messages[stage] || messages[kind]) + " Retrying automatically." };
}

// The retry must use the original migration input. New solves can arrive
// during backoff, even if the Web Storage journal is full.
export async function loadHistory(load, active) {
  for (const delay of [0, 500, 2000]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (delay && !active()) throw new Error("JBLD closed during startup.");
    try {
      return await load();
    } catch (error) {
      if (!active() || delay === 2000 || error?.code === "INCOMPLETE_SESSION_PREVIEW") throw error;
    }
  }
}
