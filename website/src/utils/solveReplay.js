import { expandCommNotation } from "./commNotation";
import { getOrientationData, normalizeForOrientation } from "./localCommParser";

// Keep recorded indices intact until the comm boundaries have been resolved.
function moveText(value) {
  if (!Array.isArray(value)) return String(value ?? "");
  return value.some((part) => part && typeof part === "object")
    ? value.find((part) => typeof part === "string") || "" : value.join(" ");
}

function turns(value) {
  const text = moveText(value)
    .replace(/2([URFDLB])w/gi, "$1w").replace(/([URFDLB])w/gi, (_, face) => face.toLowerCase())
    .replace(/([URFDLBMESxyzurfdlb]2?)-(?=\s|$)/g, "$1'");
  try {
    return expandCommNotation(text, { simplify: false }).split(/\s+/).filter(Boolean)
      .map((move) => move.replace(/2'$/, "2"));
  } catch {
    return null;
  }
}

function readCubeDb(link) {
  try {
    const url = new URL(link);
    if (!/(^|\.)cubedb\.net$/i.test(url.hostname)) return null;
    return url.searchParams;
  } catch {
    return null;
  }
}

function readReconstruction(text) {
  if (!text) return null;
  const rows = [];
  let setup = [];
  let phase = "unknown";
  const lines = text.trim().split(/\r?\n/);
  for (const line of lines) {
    const [alg, comment = ""] = line.split("//").map((part) => part.trim());
    const heading = (alg || comment).match(/^(edges?|corners?|parity)$/i);
    if (heading) {
      phase = heading[1].toLowerCase().replace(/s$/, "");
      continue;
    }
    if (!alg) continue;
    const moves = turns(alg);
    if (!moves) return null;
    if (!moves.length) continue;
    const onlyRotations = moves.every((move) => /^[xyz]/.test(move));
    // JBLD's plain CubeDB link puts its viewing orientation on a separate first line.
    if (!rows.length && onlyRotations && (/^memo$/i.test(comment) || (!comment && lines.length > 1))) {
      setup = setup.concat(moves);
      continue;
    }
    const label = comment.replace(/\s+\d+(?:\/\d+|\.\d+).*$/, "").trim();
    rows.push({ alg, moves, label, phase });
  }
  return rows.length ? { rows, setup } : null;
}

// Move the same physical layers after rotating the entire scrambled cube into the solver's view.
const faceCycles = { x: "FUBD", y: "RFLB", z: "URDL" };
const sliceFaces = { M: "L", E: "D", S: "F" };
const rotationFaces = { x: "R", y: "U", z: "F" };
const sliceOnFace = { L: "M", R: "M'", D: "E", U: "E'", F: "S", B: "S'" };
const rotationOnFace = { R: "x", L: "x'", U: "y", D: "y'", F: "z", B: "z'" };

function orientTurns(moves, rotations) {
  if (!rotations.length) return moves;
  return moves.map((move) => {
    const base = move[0];
    let face = sliceFaces[base] || rotationFaces[base] || base.toUpperCase();
    for (const rotation of rotations) {
      const cycle = faceCycles[rotation[0]];
      const index = cycle.indexOf(face);
      const amount = rotation.endsWith("'") ? 3 : rotation.endsWith("2") ? 2 : 1;
      if (index !== -1) face = cycle[(index + amount) % 4];
    }
    const mapped = sliceFaces[base] ? sliceOnFace[face] : rotationFaces[base] ? rotationOnFace[face]
      : base === base.toLowerCase() ? face.toLowerCase() : face;
    const suffix = move.endsWith("2") ? "2" : move.endsWith("'") !== mapped.endsWith("'") ? "'" : "";
    return mapped[0] + suffix;
  });
}

function positiveIndex(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function numberOrNull(value) {
  return value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
}

function segment(start, end, row = {}) {
  return {
    start, end,
    label: row.label || row.parse_text || [row.target_a, row.target_b].filter(Boolean).join("") || "?",
    phase: row.displayPhase || row.phase || "unknown",
    recogDuration: numberOrNull(row.recogDuration ?? row.recog_time),
    execDuration: numberOrNull(row.execDuration ?? row.exec_time ?? row.alg_time),
  };
}

function matchesAt(moves, start, expected) {
  return expected.every((turn, offset) => moves[start + offset] === turn);
}

// Older backups can have slice notation but no sensor indices. A captured
// quarter slice takes two face turns. Confirm the entire run before using it.
function findRecordedRun(moves, next, printed) {
  if (!printed?.length) return null;
  const hasSlices = printed.some((move) => /^[MES]/.test(move));
  const sensorLength = printed.reduce((length, move) => {
    const layers = /^[MES]/.test(move) ? 2 : 1;
    return length + layers * (move.endsWith("2") ? 2 : 1);
  }, 0);
  const compact = expandCommNotation(printed.join(" "));
  for (let start = next; start <= moves.length - printed.length; start++) {
    if (matchesAt(moves, start, printed)) return { start, end: start + printed.length };
    if (sensorLength === printed.length) continue;
    let end = start;
    let count = 0;
    while (end < moves.length && count < sensorLength) {
      count += moves[end].endsWith("2") ? 2 : 1;
      end++;
    }
    if (count !== sensorLength) continue;
    const raw = moves.slice(start, end).join(" ");
    const alg = hasSlices ? normalizeForOrientation("", raw, "white-green").solveTokens.join(" ") : raw;
    if (expandCommNotation(alg) === compact) return { start, end };
  }
  return null;
}

function recordedRanges(moves, rows, timeline) {
  const spans = new Map();
  timeline.forEach((event, index) => {
    const id = event?.comm_index;
    if (id == null) return;
    const span = spans.get(id);
    spans.set(id, { start: span ? span.start : index, end: index + 1 });
  });
  let next = 0;
  const ranges = [];
  rows.forEach((row, index) => {
    const timelineSpan = spans.get(row.comm_index ?? row.index ?? index + 1);
    const explicitStart = positiveIndex(row.move_start_index);
    const explicitEnd = positiveIndex(row.move_end_index);
    const printed = turns(row.alg || row.moves);
    const length = positiveIndex(row.alg_length || row.moveCount) || printed?.length || 0;
    let start, end;
    if (explicitStart || explicitEnd || timelineSpan) {
      start = explicitStart ? explicitStart - 1 : timelineSpan?.start ?? (explicitEnd && length ? explicitEnd - length : next);
      end = explicitEnd ?? timelineSpan?.end ?? (start + length);
    } else {
      // Legacy lengths can be compressed display counts. Only attach a name to an identifiable run.
      const match = findRecordedRun(moves, next, printed);
      if (!match) return;
      start = match.start;
      end = match.end;
    }
    next = end;
    ranges.push({ row, start, end });
  });
  ranges.sort((a, b) => a.start - b.start);

  const result = [];
  next = 0;
  for (const range of ranges) {
    const start = Math.min(moves.length, Math.max(next, range.start));
    const end = Math.min(moves.length, range.end);
    if (end <= start) continue;
    if (start > next) result.push({ start: next, end: start });
    // An incomplete range can't safely play the whole comm a second time.
    const complete = start === range.start && end === range.end;
    result.push({ start, end, row: complete ? range.row : undefined });
    next = end;
  }
  if (next < moves.length) result.push({ start: next, end: moves.length, row: result.length ? {} : { label: "Moves" } });
  return result;
}

// The parser's indices count sensor turns. One displayed M, E, S or double can
// occupy several of them, so use the displayed sequence for every playback index.
function replayTimeline(scramble, recorded, ranges) {
  const moves = [];
  const segments = [];
  for (const { start, end, row } of ranges) {
    const formatted = row?.displayAlg != null && moveText(row.alg).trim() ? turns(row.displayAlg) : null;
    const stepMoves = formatted ?? recorded.slice(start, end);
    if (!stepMoves.length) continue;
    const first = moves.length;
    moves.push(...stepMoves);
    segments.push(segment(first, moves.length, row));
  }
  return moves.length ? { scramble, moves, segments } : null;
}

export function buildSolveReplay(solve, { rows = solve?.comm_stats, orientation = solve?.cube_orientation } = {}) {
  if (!solve) return null;
  const comms = Array.isArray(rows) ? rows.filter(Boolean) : [];
  const link = readCubeDb(solve.link);
  const text = typeof solve.txt_solve === "string" ? solve.txt_solve : "";
  const textScramble = text.match(/^\s*Scramble:[ \t]*\r?\n([^\r\n]*)/im)?.[1];
  const scramble = solve.scramble?.length ? solve.scramble : link?.get("scramble") ?? textScramble;
  if (scramble == null) return null;
  const setup = turns(Array.isArray(scramble) ? scramble : String(scramble).replace(/_/g, " "));
  if (!setup) return null;

  const savedText = text.split(/^\s*Solve:[ \t]*$/im)[1];
  const linked = readReconstruction(link?.get("alg")?.replace(/_/g, " "));
  const saved = readReconstruction(savedText);
  const reconstruction = linked || saved;
  const linkedLabels = linked?.rows.filter((row) => row.label) || [];
  const annotatedRows = linkedLabels.length ? linkedLabels : saved?.rows.filter((row) => row.label) || [];
  const recordedOrientation = solve.cube_orientation || (!reconstruction && orientation) || "white-green";
  let prefix = reconstruction?.setup.length ? reconstruction.setup
    : turns(getOrientationData(recordedOrientation).rotationPrefix);
  const events = Array.isArray(solve.move_timeline) ? solve.move_timeline : [];
  const raw = turns(solve.solve);
  const timeline = [];
  events.forEach((event, index) => {
    const position = positiveIndex(event?.index ?? event?.move_index) ?? (index + 1);
    if (event && position <= Math.max(events.length, raw?.length || 0)) timeline[position - 1] = event;
  });
  const physical = timeline.length && Array.from(timeline).every((event) => event?.notation);
  const fromTimeline = (physical || (timeline.length && Array.from(timeline).every((event) => event?.move)))
    ? turns(timeline.map((event) => event.notation || event.move)) : null;
  const captured = physical && fromTimeline?.length >= (raw?.length || 0) ? fromTimeline : raw;
  let moves, ranges;
  // Old text-parser timelines store already-oriented reconstructed 'move' tokens; cube events store 'notation'.
  if (captured?.length || fromTimeline?.length) {
    const reconstructedTimeline = !physical && fromTimeline?.length &&
      (!captured?.length || captured.join(" ") === fromTimeline.join(" "));
    moves = reconstructedTimeline ? fromTimeline : orientTurns(captured, prefix);
    // Some imports store comms in the sensor's frame. Keep the scramble and
    // any unparsed turns in that frame when it alone matches the reconstruction.
    if (!reconstructedTimeline && prefix.length && comms.length) {
      const printed = comms.flatMap((row) => turns(row.alg) || []);
      if (matchesAt(captured, 0, printed) && !matchesAt(moves, 0, printed)) {
        prefix = [];
        moves = captured;
      }
    }
    ranges = comms.length ? recordedRanges(moves, comms, timeline) : recordedRanges(moves, annotatedRows, []);
  } else {
    if ((!raw || events.some((event) => event?.notation || event?.move)) && !reconstruction) return null;
    const source = reconstruction?.rows || comms.map((row) => ({ ...row, moves: turns(row.alg) }));
    if (!source.length || source.some((row) => !row.moves?.length)) return null;
    moves = source.flatMap((row) => row.moves);
    let start = 0;
    ranges = source.map((row, index) => {
      const end = start + row.moves.length;
      const savedRow = comms.length === source.length ? comms[index] : null;
      const entry = { start, end, row: { ...row, ...savedRow } };
      start = end;
      return entry;
    });
    if (reconstruction && comms.length && comms.length !== source.length) {
      ranges = recordedRanges(moves, comms, timeline);
    } else if (!comms.length && linked && !linkedLabels.length && annotatedRows.length) {
      ranges = recordedRanges(moves, annotatedRows, []);
    } else if (ranges.length === 1 && !comms.length && !source[0].label) {
      ranges[0].row.label = "Moves";
    }
  }
  return replayTimeline([...setup, ...prefix].join(" "), moves, ranges);
}
