import { checkEdgeBoundary, MIN_COMM_MOVES } from "./localCommParser";

const boundaryCache = new WeakMap();

function boundaryPhase(solve, edge, gap) {
  const last = gap[gap.length - 1];
  const end = Number(last.move_end_index);
  if (solve && Number.isInteger(end)) {
    // The timer renders many times with the same recording.
    const key = [edge.move_end_index, edge.implicit_rotation, end].join("/");
    const cached = boundaryCache.get(solve);
    if (cached?.key !== key) {
      boundaryCache.set(solve, { key, phase: checkEdgeBoundary(solve, edge, end) });
    }
    const { phase } = boundaryCache.get(solve);
    if (phase) return phase;
  }

  // With no conclusive cube state, keep short corrections (including the
  // two face turns of a slice) with edges. A full attempt starts corners.
  const turns = gap.reduce((total, row) => {
    const start = Number(row.move_start_index);
    const end = Number(row.move_end_index);
    if (start > 0 && end >= start) return total + end - start + 1;
    const tokens = typeof row.alg === "string" ? row.alg.match(/\S+/g) : null;
    return total + (Number(row.alg_length || row.moveCount) || tokens?.length || 0);
  }, 0);
  return turns >= MIN_COMM_MOVES ? "corner" : "edge";
}

const phaseOf = (row) => row?.phase === "parity" ? "corner" : row?.phase;

// Only change the display grouping. Unknown attempts must stay out of
// recognised case statistics, including when a phase is clear.
export function assignDisplayPhases(rows, solve) {
  const result = [];
  for (let i = 0; i < rows.length;) {
    const start = i;
    while (rows[i]?.phase === "unknown") i += 1;
    if (i > start) {
      const previous = rows[start - 1];
      const next = phaseOf(rows[i]);
      const gap = rows.slice(start, i);
      const displayPhase = previous?.phase === "edge" && next === "corner"
        ? boundaryPhase(solve, previous, gap)
        : phaseOf(previous) || next || "edge";
      gap.forEach((row) => result.push({ ...row, displayPhase }));
    }
    if (i < rows.length) {
      result.push({ ...rows[i], displayPhase: phaseOf(rows[i]) });
      i += 1;
    }
  }
  return result;
}

export function phaseSeconds(rows) {
  if (!rows.length) return null;
  let total = 0;
  for (const { recogDuration, execDuration } of rows) {
    if (!Number.isFinite(recogDuration) || !Number.isFinite(execDuration)) return null;
    total += recogDuration + execDuration;
  }
  return Math.round(total * 100) / 100;
}
