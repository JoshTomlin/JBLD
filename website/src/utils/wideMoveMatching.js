import { normalizeForOrientation } from "./localCommParser";
import { recordedCommTurns, replayTurns } from "./solveReplay";
import { faceTurnKey, projectToFaceTurns } from "./wideMoveProjection";

const hasWideTurn = (moves) => moves?.some((move) => /^[urfdlb]/.test(move));

function candidates(algs) {
  const parsed = algs.map(replayTurns);
  if (!parsed.some(hasWideTurn)) return [];
  const result = new Map();
  parsed.forEach((moves, index) => {
    if (!moves?.length) return;
    const alg = moves.join(" ");
    if (result.has(alg)) return;
    const key = faceTurnKey(projectToFaceTurns(moves));
    if (key) result.set(alg, {
      alg, key, preferred: index === 0, wide: hasWideTurn(moves),
    });
  });
  return [...result.values()];
}

function matchRun(options, moves, start, end) {
  const key = faceTurnKey(moves.slice(start, end));
  const matches = options.filter((option) => option.key === key);
  // An explicit preference resolves indistinguishable finger tricks. Two
  // different alternates with the same recording don't tell us which to use.
  if (matches.length > 1 && !matches[0].preferred) return null;
  return matches[0] || null;
}

// The parser sometimes recognises the case two turns early. The last pair
// cancels in the sensor frame and ends up in '?' or at the start of the
// following comm. Reassign it only if the entire extended recording matches.
function canExtend(moves, end, next) {
  if (!next?.row || next.start !== end || next.end < end + 2) return false;
  if (next.end === end + 2 && next.row.phase !== "unknown") return false;
  const a = moves[end], b = moves[end + 1];
  return a + "'" === b || b + "'" === a;
}

function trimPair(row, moves, start, end) {
  const raw = moves.slice(start, end);
  const printed = replayTurns(row.alg);
  // One of the two turns may already have been folded into a slice with
  // the next move. In that case redo the parser's slice conversion.
  const remaining = printed?.length > 2 && printed[0] === moves[start - 2] && printed[1] === moves[start - 1]
    ? printed.slice(2)
    : row.phase === "unknown" ? raw : normalizeForOrientation("", raw.join(" "), "white-green").solveTokens;
  return {
    ...row, move_start_index: start + 1, move_end_index: end,
    alg: remaining.join(" "), alg_length: remaining.length,
  };
}

export function matchWideMoves(solve, rows, orientation, algorithmsForRow) {
  const options = rows.map((row) => row.implicit_rotation ? [] : candidates(algorithmsForRow(row)));
  if (!options.some((list) => list.length)) return rows;
  const recorded = recordedCommTurns(solve, rows, orientation);
  if (!recorded) return rows;

  const { moves, ranges } = recorded;
  const byRow = new Map(ranges.filter((span) => span.row).map((span) => [span.row, span]));
  const result = [];
  let trimNext = false;
  rows.forEach((original, index) => {
    const span = byRow.get(original);
    if (!span) {
      result.push(original);
      return;
    }
    const start = span.start + (trimNext ? 2 : 0);
    trimNext = false;
    let end = span.end;
    if (start === end) return;
    const row = start === span.start ? original : trimPair(original, moves, start, end);
    const choices = options[index];
    if (!choices.length) {
      result.push(row);
      return;
    }
    let match = matchRun(choices, moves, start, end);
    if (!match && canExtend(moves, end, byRow.get(rows[index + 1]))) {
      match = matchRun(choices, moves, start, end + 2);
      if (match?.wide) {
        end += 2;
        trimNext = true;
      }
    }
    result.push(match?.wide ? {
      ...row, move_start_index: start + 1, move_end_index: end,
      wideMatch: { alg: match.alg, preferred: match.preferred },
    } : row);
  });
  return result;
}
