// PGlite mirrors its IndexedDB files in memory. Two independent instances
// can both commit successfully and the later sync can overwrite the first.
// Claim the journal and the database together, before reading either.
export function startHistoryOwner({ locks, start, waiting, failed }) {
  if (!locks?.request) {
    start();
    return;
  }
  const timer = setTimeout(waiting, 600);
  const report = (error) => {
    clearTimeout(timer);
    failed(error);
  };
  try {
    locks.request("jbld-local-db:history-owner", () => {
      clearTimeout(timer);
      start();
      // Keep ownership for this document's lifetime. Releasing on blur or
      // when the screen locks would let a stale instance resume writing.
      return new Promise(() => {});
    }).catch(report);
  } catch (error) {
    report(error);
  }
}
