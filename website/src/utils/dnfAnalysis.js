import { Move } from "cubing/alg";
import { KPuzzle, combineTransformations, invertTransformation } from "cubing/kpuzzle";
import { experimentalCube3x3x3KPuzzle as cubeDefinition } from "cubing/puzzles";
import { getOrientationData, toCanonicalStickerName } from "./localCommParser";
import { isDnfValue } from "./solveAverages";
import { reidCornerOrder, reidEdgeOrder } from "./solveRecommender";
import { orientTurns, replayTurns } from "./solveReplay";
import { projectToFaceTurns } from "./wideMoveProjection";

const combine = (a, b) => combineTransformations(cubeDefinition, a, b);
const inverse = (a) => invertTransformation(cubeDefinition, a);
const quarterTurns = Array.from("URFDLB").flatMap((face) => [face, face + "'"]);
// Cap independent full replays for highly repetitive inputs. Never call a truncated search unique.
const maxSuggestions = 12;

function replay(moves) {
  const cube = new KPuzzle(cubeDefinition);
  for (const move of moves) cube.applyMove(new Move(move));
  return cube.state;
}

// A plain 3x3 has no markings on its centers. Center positions still matter.
function effect(state) {
  return JSON.stringify([state.EDGES.permutation, state.EDGES.orientation,
    state.CORNERS.permutation, state.CORNERS.orientation, state.CENTERS.permutation]);
}

function faceTurns(source) {
  if (Array.isArray(source) && source.every((item) => typeof item === "string")) source = source.join(" ");
  if (typeof source !== "string" || source.length > 10000) return null;
  const turns = source.trim().split(/\s+/).filter(Boolean);
  if (!turns.every((turn) => /^[URFDLB]2?'?$/.test(turn))) return null;
  return turns.map((turn) => turn.replace(/2'$/, "2"));
}

function readRecording(solve) {
  const context = solve.recordingContext;
  if (solve.manualResult) return { issue: "Manual timing has no recorded turns to check." };
  if (context?.warnings?.length) return { issue: "Recording uncertain. " + context.warnings.join(" ") };
  const setup = faceTurns(context?.recordedScramble ?? solve.scramble);
  if (!setup?.length) return { issue: "The recorded scramble is missing or unsupported." };
  const events = solve.move_timeline;
  const raw = faceTurns(solve.solve);
  if (events?.length && (!Array.isArray(events) || events.some((event, i) =>
    !event?.notation || (event.index != null && Number(event.index) !== i + 1)))) {
    return { issue: "The move timeline is incomplete or contains reconstructed moves." };
  }
  const timeline = events?.length ? faceTurns(events.map((event) => event.notation)) : null;
  if ((events?.length && !timeline) || (solve.solve?.length && !raw) ||
      (timeline && raw?.length && timeline.join(" ") !== raw.join(" "))) {
    return { issue: "The recorded turns could not be reconciled with the timeline." };
  }
  const source = timeline || raw;
  if (!source?.length || (!timeline && !context?.recordedScramble)) {
    return { issue: "No physical move recording is available for this solve." };
  }
  const planned = faceTurns(context?.plannedScramble);
  if (context?.plannedScramble?.length && (!planned || effect(replay(planned)) !== effect(replay(setup)))) {
    return { issue: "The displayed and recorded scrambles lead to different cube states." };
  }

  const view = solve.cube_orientation || context?.settings?.CUBE_OREINTATION || "white-green";
  const { rotationPrefix } = getOrientationData(view);
  if (!rotationPrefix && view !== "white-green") return { issue: "The recorded orientation is unknown." };
  const rotations = rotationPrefix.split(/\s+/).filter(Boolean);
  // Search in the solver's frame. Keep the physical scramble and its rotation for replay colors.
  const offsets = [0], moves = [];
  for (const token of orientTurns(source, rotations)) {
    if (token.endsWith("2")) moves.push(token[0], token[0]);
    else moves.push(token);
    offsets.push(moves.length);
  }
  if (moves.length > 1500) return { issue: "This recording is too long for interactive turn analysis." };
  const spans = [];
  for (const row of Array.isArray(solve.comm_stats) ? solve.comm_stats : []) {
    const start = offsets[Number(row?.move_start_index) - 1], end = offsets[Number(row?.move_end_index)];
    if (end > start && row.phase !== "unknown") spans.push({ start, end });
  }
  return {
    view, start: orientTurns(setup, rotations), scramble: [...setup, ...rotations].join(" "),
    moves, spans, legacy: !context,
  };
}

// permutation[slot] gives its occupant. Invert it to follow pieces from home to their finish.
function residual(orbit, order) {
  const destination = [], seen = new Set(), cycles = [], flipped = [], twisted = [];
  orbit.permutation.forEach((piece, slot) => { destination[piece] = slot; });
  order.forEach((piece, i) => {
    if (seen.has(i)) return;
    if (destination[i] === i) {
      const amount = orbit.orientation[i];
      if (!amount) return;
      if (piece.length === 2) flipped.push(piece);
      else twisted.push({ piece: toCanonicalStickerName(piece), direction: amount === 1 ? "clockwise" : "counterclockwise" });
      return;
    }
    // Track the reference sticker through the cycle, retaining any flip or twist on closure.
    const cycle = [toCanonicalStickerName(piece)];
    let slot = i, side = 0;
    do {
      seen.add(slot);
      slot = destination[slot];
      side = (side + piece.length - orbit.orientation[slot]) % piece.length;
      const next = order[slot];
      cycle.push(toCanonicalStickerName(next.slice(side) + next.slice(0, side)));
    } while (slot !== i);
    cycles.push(cycle);
  });
  return { cycles, flipped, twisted };
}

// The UI can feed this index a batch at a time, yielding between batches on mobile.
export function indexDnfCases(entries, index = new Map()) {
  const turn = new Map(quarterTurns.map((token) => [token, replay([token])]));
  for (const entry of entries) {
    const pieceType = entry?.piece_type || entry?.pieceType;
    const caseCode = entry?.case_code || entry?.caseCode;
    if (typeof caseCode !== "string" || !caseCode || !["edge", "corner", "flip", "twist", "parity"].includes(pieceType)) continue;
    const alternates = Array.isArray(entry.alternate_algs) ? entry.alternate_algs : [];
    for (const alg of [entry.alg, ...alternates]) {
      if (typeof alg !== "string" || !alg || alg.length > 1024) continue;
      const parsed = replayTurns(alg);
      if (!parsed?.length || parsed.length > 100) continue;
      const turns = projectToFaceTurns(parsed);
      if (!turns?.length) continue;
      const key = effect(turns.reduce((state, token) => combine(state, turn.get(token)), replay([])));
      if (!index.has(key)) index.set(key, new Map());
      const cases = index.get(key);
      const id = pieceType + "/" + caseCode;
      if (!cases.has(id)) cases.set(id, { turns, caseRef: { pieceType, caseCode } });
    }
  }
  return index;
}

export function editedTurns(moves, { at, remove, insert }) {
  return [...moves.slice(0, at), ...insert, ...moves.slice(at + remove.length)];
}

function search(recording, library) {
  const { moves, start, spans } = recording;
  const turn = new Map(quarterTurns.map((token) => [token, replay([token])]));
  const identity = replay([]), solved = effect(identity);
  const prefix = [replay(start)], target = Array(moves.length + 1);
  for (const move of moves) prefix.push(combine(prefix[prefix.length - 1], turn.get(move)));
  const finish = prefix[moves.length];
  if (effect(finish) === solved) return { solved: true, suggestions: [] };
  const edges = residual(finish.EDGES, reidEdgeOrder);
  const corners = residual(finish.CORNERS, reidCornerOrder);
  // target[i] is the state the untouched suffix from i would take to solved.
  target[moves.length] = identity;
  for (let i = moves.length - 1; i >= 0; i--) {
    target[i] = combine(target[i + 1], inverse(turn.get(moves[i])));
  }

  const suggestions = [];
  let truncated = false;
  function verify(at, end, insert, caseRef) {
    const edit = { at, remove: moves.slice(at, end), insert, caseRef };
    if (suggestions.length >= maxSuggestions) {
      truncated = true;
      return;
    }
    if (effect(replay(start.concat(editedTurns(moves, edit)))) === solved) suggestions.push(edit);
  }
  // Replacing [i,j) requires exactly inverse(prefix[i]) * target[j].
  const required = (i, j) => effect(combine(inverse(prefix[i]), target[j]));
  const actions = new Map([...turn].map(([token, state]) => [effect(state), [token]]));
  actions.set(solved, []);
  for (let i = 0; i <= moves.length && !truncated; i++) {
    const insertion = actions.get(required(i, i));
    if (insertion?.length) verify(i, i, insertion);
    if (i < moves.length) {
      const change = actions.get(required(i, i + 1));
      if (change) verify(i, i + 1, change);
    }
  }

  if (!suggestions.length && library) {
    const gaps = new Set([0, moves.length, ...spans.flatMap((span) => [span.start, span.end])]);
    const tryCases = (at, end) => {
      const matches = library.get(required(at, end));
      if (matches) {
        for (const { turns, caseRef } of matches.values()) verify(at, end, turns, caseRef);
      }
    };
    for (const gap of gaps) tryCases(gap, gap);
    for (const { start: at, end } of spans) {
      if (required(at, end) === solved) verify(at, end, []);
      else tryCases(at, end);
    }
  }
  return { edges, corners, suggestions, truncated };
}

export function analyzeDnf(solve, library = null) {
  if (!isDnfValue(solve?.DNF)) return null;
  try {
    const recording = readRecording(solve);
    if (recording.issue) return recording;
    return { recording, ...search(recording, library) };
  } catch {
    // Older and externally supplied records can contain unsupported cube data.
    return { issue: "The saved recording could not be replayed reliably." };
  }
}
