// Flush reasonably sized Blob parts so a long reconstruction history doesn't
// require a second, contiguous copy of the whole backup in JS memory.
async function appendRecords(parts, records) {
  parts.push("[");
  let chunk = "";
  for (let index = 0; index < records.length; index++) {
    chunk += (index ? "," : "") + JSON.stringify(records[index]);
    if (chunk.length >= 256 * 1024) {
      parts.push(new Blob([chunk]));
      chunk = "";
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  parts.push(chunk, "]");
}

// The caller supplies the remaining property, whose array is written in batches.
function openObject(fields) {
  const json = JSON.stringify(fields);
  return json === "{}" ? "{" : json.slice(0, -1) + ",";
}

export async function createBackupBlob({ sessions, practiceSolves, libraryEntries, ...metadata }) {
  const parts = [openObject(metadata), '"sessions":['];
  for (const [index, session] of sessions.entries()) {
    const { solves, ...fields } = session;
    if (index) parts.push(",");
    parts.push(openObject(fields), '"solves":');
    await appendRecords(parts, solves);
    parts.push("}");
  }
  parts.push('],"practiceSolves":');
  await appendRecords(parts, practiceSolves);
  parts.push(',"algLibrary":', openObject({
    version: 1, exportedAt: metadata.exportedAt, totalCount: libraryEntries.length,
  }), '"entries":');
  await appendRecords(parts, libraryEntries);
  parts.push("}}");
  return new Blob(parts, { type: "application/json" });
}

// A blocked IndexedDB open can stay pending indefinitely. A timeout only
// stops this backup attempt; a late database response must never trigger reload.
export async function waitForBackupStorage(promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Local storage is taking too long. Close other JBLD windows and try again.")), 60000);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
