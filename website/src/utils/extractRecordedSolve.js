export function extractRecordedSolveData({
  moves = [],
  moveTimes = [],
  timeStart = null,
  timeFinish = null,
  firstSolveIndex: recordedBoundary,
}) {
  const safeMoves = Array.isArray(moves) ? moves : [];
  const safeMoveTimes = Array.isArray(moveTimes) ? moveTimes : [];
  const hasValidTimeStart = Number.isFinite(timeStart);
  const hasValidTimeFinish = Number.isFinite(timeFinish);
  const normalizedFinish = hasValidTimeFinish ? timeFinish : Number.POSITIVE_INFINITY;

  let firstSolveIndex = Number.isInteger(recordedBoundary)
    ? Math.max(0, Math.min(recordedBoundary, safeMoves.length))
    : safeMoveTimes.findIndex(
      (timestamp) => hasValidTimeStart && Number.isFinite(timestamp) && timestamp >= timeStart
    );

  if (firstSolveIndex === -1) {
    firstSolveIndex = safeMoves.length;
  }

  const scramble = [];
  const solve = [];
  const solveMoveTimes = [];
  let memoTime = null;

  for (let index = 0; index < safeMoves.length; index += 1) {
    const move = safeMoves[index];
    const timestamp = safeMoveTimes[index];

    if (index < firstSolveIndex) {
      scramble.push(move);
      continue;
    }

    if (!Number.isFinite(timestamp) || timestamp <= normalizedFinish) {
      if (memoTime === null && Number.isFinite(timestamp) && hasValidTimeStart) {
        memoTime = Math.max((timestamp - timeStart) / 1000, 0);
      }
      solve.push(move);
      solveMoveTimes.push(timestamp);
    }
  }

  const first = solveMoveTimes[0];
  const solveMoveOffsets = solveMoveTimes.map((timestamp) =>
    Number.isFinite(first) && Number.isFinite(timestamp)
      ? Number(((timestamp - first) / 1000).toFixed(2))
      : null
  );

  return {
    scramble,
    solve,
    memoTime: memoTime === null ? 0 : memoTime,
    solveMoveOffsets,
    firstSolveIndex,
  };
}
