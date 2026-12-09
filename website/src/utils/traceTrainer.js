import { getDrillTargetGroups } from "./drillTargets";
import { toCanonicalStickerName } from "./localCommParser";
import {
  buildPieceRecommendation,
  buildSlotStickerMapFromState,
  parseCycleBreakPreference,
  reidCornerOrder,
  reidEdgeOrder,
  traceMemoTargetsFromSlotMap,
} from "./solveRecommender";

function indexStickers(pieces) {
  const result = {};
  pieces.forEach((piece, pieceIndex) => {
    for (let orientation = 0; orientation < piece.length; orientation += 1) {
      const reid = piece.slice(orientation) + piece.slice(0, orientation);
      const sticker = toCanonicalStickerName(reid);
      result[sticker] = { reid, pieceIndex, orientation };
    }
  });
  return result;
}

const edgeStickers = indexStickers(reidEdgeOrder);
const cornerStickers = indexStickers(reidCornerOrder);

function getTraceBuffer(pieceType, settings) {
  const corner = pieceType === "corner";
  const fallback = corner ? "UFR" : "UF";
  const configured = corner ? settings.CORNER_BUFFER : settings.EDGES_BUFFER;
  const id = toCanonicalStickerName(String(configured || fallback).trim().toUpperCase());
  return (corner ? cornerStickers : edgeStickers)[id] ? id : fallback;
}

// Case codes concatenate the user's sticker labels, which can contain several characters.
export function getTracePairs(pieceType, settings = {}) {
  const buffer = getTraceBuffer(pieceType, settings);
  const groups = getDrillTargetGroups(pieceType, settings, { includeBuffer: true })
    .filter((group) => !group.stickers.some(({ id }) => id === buffer));
  const targets = groups.flatMap(({ piece, stickers }) => stickers.map((sticker) => ({ ...sticker, piece })));
  const pairs = new Map();
  for (const first of targets) {
    for (const second of targets) {
      if (first.piece === second.piece) continue;
      const code = (first.letter + second.letter).normalize("NFC").toUpperCase();
      if (!pairs.has(code)) pairs.set(code, [first.id, second.id]);
    }
  }
  return pairs;
}

function solvedOrbit(pieces) {
  return { permutation: pieces.map((_, i) => i), orientation: pieces.map(() => 0) };
}

function canonicalMap(slotMap) {
  return Object.fromEntries(Object.entries(slotMap).map(([slot, home]) => [
    toCanonicalStickerName(slot), toCanonicalStickerName(home),
  ]));
}

function swap(permutation, a, b) {
  [permutation[a], permutation[b]] = [permutation[b], permutation[a]];
}

function randomOrbit(pieces, random) {
  const orbit = solvedOrbit(pieces);
  const { permutation, orientation } = orbit;
  const faces = pieces[0].length;
  let odd = false;
  let total = 0;
  for (let i = pieces.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    if (i !== j) {
      swap(permutation, i, j);
      odd = !odd;
    }
    orientation[i] = Math.floor(random() * faces);
    total += orientation[i];
  }
  orientation[0] = (faces - total % faces) % faces;
  return { orbit, odd };
}

function stickerLetters(groups) {
  return Object.fromEntries(groups.flatMap(({ stickers }) => stickers.map(({ id, letter }) => [id, letter])));
}

function buildTraceSteps(details, pieceType, buffer) {
  let nextSource = buffer;
  return details.map(({ letter, sticker: reid, isCycleBreak }) => {
    const sticker = toCanonicalStickerName(reid);
    // A break selects a new home position. From then on, follow the occupant
    // at the previous target's home on the same scrambled cube.
    const source = isCycleBreak ? sticker : nextSource;
    nextSource = sticker;
    return { pieceType, buffer, source, sticker, letter, isCycleBreak };
  });
}

function createFullRound(settings, random) {
  const corners = randomOrbit(reidCornerOrder, random);
  const edges = randomOrbit(reidEdgeOrder, random);
  if (edges.odd !== corners.odd) swap(edges.orbit.permutation, 0, 1);
  // Orientation-only phases are valid. If the entire cube lacks trace targets,
  // give it a single even cycle so the drill can start without rerolling.
  if ([corners, edges].every(({ orbit }) => orbit.permutation.every((piece, slot) => piece === slot))) {
    const permutation = edges.orbit.permutation;
    [permutation[0], permutation[1], permutation[2]] = [1, 2, 0];
  }
  const rawMap = buildSlotStickerMapFromState({ CORNERS: corners.orbit, EDGES: edges.orbit });
  const slotMap = canonicalMap(rawMap);
  const cycleBreakPreferences = parseCycleBreakPreference(settings);
  const phases = ["corner", "edge"].map((pieceType) => {
    const corner = pieceType === "corner";
    const buffer = getTraceBuffer(pieceType, settings);
    const stickers = corner ? cornerStickers : edgeStickers;
    const letters = stickerLetters(getDrillTargetGroups(pieceType, settings, { includeBuffer: true }));
    const trace = buildPieceRecommendation({
      slotMap: rawMap, pieces: corner ? reidCornerOrder : reidEdgeOrder,
      buffer: stickers[buffer].reid, letterPairs: letters, cycleBreakPreferences,
      type: pieceType,
    });
    const targets = buildTraceSteps(trace.targetDetails, pieceType, buffer);
    return {
      pieceType, buffer, letters, targets, orientationLetters: trace.specialLabels,
      parityLetter: targets.length % 2 ? targets[targets.length - 1].letter : null,
    };
  });
  return { mode: "full", slotMap, targets: phases.flatMap((phase) => phase.targets), phases, hasParity: corners.odd };
}

function followSticker(session, source, cycleStart) {
  const { pieceType, buffer, letters } = session.phases[session.phaseIndex];
  const index = pieceType === "corner" ? cornerStickers : edgeStickers;
  const sticker = session.slotMap[source];
  const closesCycle = index[sticker].pieceIndex === index[cycleStart].pieceIndex;
  return { ...session, cycleStart, prompt: {
    kind: "trace", pieceType, buffer, source, sticker, letter: letters[sticker], choices: [],
    closesCycle, closesBuffer: closesCycle && cycleStart === buffer,
  } };
}

function startTracePhase(session, phaseIndex) {
  const phase = session.phases[phaseIndex];
  const next = { ...session, phaseIndex, prompt: null, cycleStart: null };
  return phase ? followSticker(next, phase.buffer, phase.buffer) : next;
}

export function startFullTrace(round) {
  const phases = round.phases.map((phase) => ({
    ...phase, targetCount: phase.targets.length, targets: [], parityLetter: null,
    recommendedBreaks: phase.targets.filter((target) => target.isCycleBreak).map((target) => target.sticker),
  }));
  return startTracePhase({ slotMap: round.slotMap, hasParity: round.hasParity, phases }, 0);
}

function remainingBreakChoices(slotMap, phase) {
  const index = phase.pieceType === "corner" ? cornerStickers : edgeStickers;
  const visited = new Set(phase.targets.map(({ sticker }) => index[sticker].pieceIndex));
  visited.add(index[phase.buffer].pieceIndex);
  // A cubie already in its own slot is either solved or an orientation-only case.
  return Object.entries(phase.letters)
    .filter(([slot]) => !visited.has(index[slot].pieceIndex) && index[slot].pieceIndex !== index[slotMap[slot]].pieceIndex)
    .map(([sticker, letter]) => ({ sticker, letter }));
}

export function advanceFullTrace(session, sticker) {
  const { prompt, phaseIndex, slotMap } = session;
  if (!prompt) return session;
  const selecting = prompt.kind === "break";
  const accepted = selecting ? prompt.choices.some((choice) => choice.sticker === sticker) : prompt.sticker === sticker;
  if (!accepted) return session;

  let phase = session.phases[phaseIndex];
  let next = session;
  if (!prompt.closesBuffer) {
    // The opening and closing stickers of a disjoint cycle both belong in memo.
    // The buffer's own sticker only confirms the end of its first cycle.
    const target = { pieceType: phase.pieceType, buffer: phase.buffer, source: selecting ? sticker : prompt.source,
      sticker, letter: phase.letters[sticker], isCycleBreak: selecting };
    const targets = [...phase.targets, target];
    phase = { ...phase, targets, parityLetter: targets.length % 2 ? target.letter : null };
    const phases = session.phases.slice();
    phases[phaseIndex] = phase;
    next = { ...session, phases };
  }

  if (!prompt.closesCycle) return followSticker(next, sticker, selecting ? sticker : session.cycleStart);
  const choices = remainingBreakChoices(slotMap, phase);
  if (!choices.length) return startTracePhase(next, phaseIndex + 1);
  const suggestedSticker = phase.recommendedBreaks.find((id) => choices.some((choice) => choice.sticker === id));
  return { ...next, cycleStart: null, prompt: {
    kind: "break", pieceType: phase.pieceType, buffer: phase.buffer, choices,
    suggestedSticker: suggestedSticker || choices[0].sticker,
    source: null, sticker: null, letter: null, closesCycle: false, closesBuffer: false,
  } };
}

export function createTraceRound({
  mode = "pair", pieceType = "edge", settings = {}, previousSticker, targetStickers, chainLength, random = Math.random,
} = {}) {
  if (mode === "full") return createFullRound(settings, random);
  const corner = pieceType === "corner";
  const stickers = corner ? cornerStickers : edgeStickers;
  const pieces = corner ? reidCornerOrder : reidEdgeOrder;
  const buffer = getTraceBuffer(pieceType, settings);
  const groups = getDrillTargetGroups(pieceType, settings, { includeBuffer: true });
  const pick = (items) => items[Math.floor(random() * items.length)];
  const state = { EDGES: solvedOrbit(reidEdgeOrder), CORNERS: solvedOrbit(reidCornerOrder) };
  if (targetStickers && (mode !== "pair" || !Array.isArray(targetStickers) || targetStickers.length !== 2)) return null;

  if (mode === "identify") {
    const candidates = groups.flatMap(({ stickers: group }) => group);
    const { id, letter } = pick(candidates.filter(({ id }) => id !== previousSticker));
    return {
      mode, pieceType, buffer,
      slotMap: canonicalMap(buildSlotStickerMapFromState(state)),
      targets: [{ pieceType, buffer, source: id, sticker: id, letter, isCycleBreak: false }],
    };
  }

  const pool = groups.filter((group) => !group.stickers.some(({ id }) => id === buffer));
  let length = 2;
  if (mode === "chain") {
    length = Number.isInteger(chainLength) ? Math.max(1, Math.min(6, chainLength)) : pick([4, 6]);
  }
  const cycle = [stickers[buffer]];
  for (let i = 0; i < length; i += 1) {
    const index = targetStickers
      ? pool.findIndex((piece) => piece.stickers.some(({ id }) => id === targetStickers[i]))
      : Math.floor(random() * pool.length);
    if (index < 0) return null;
    const [piece] = pool.splice(index, 1);
    cycle.push(stickers[targetStickers ? targetStickers[i] : pick(piece.stickers).id]);
  }

  // Aligning the chosen stickers all the way back to the buffer balances orientations.
  const orbit = corner ? state.CORNERS : state.EDGES;
  const faces = buffer.length;
  cycle.forEach((slot, i) => {
    const occupant = cycle[(i + 1) % cycle.length];
    orbit.permutation[slot.pieceIndex] = occupant.pieceIndex;
    orbit.orientation[slot.pieceIndex] = (occupant.orientation - slot.orientation + faces) % faces;
  });

  if (length % 2) {
    // An odd target count makes the cycle odd. Match it with a transposition
    // in the other orbit; the active buffer cycle still has exactly this many targets.
    const other = corner ? state.EDGES.permutation : state.CORNERS.permutation;
    const first = Math.floor(random() * other.length);
    const second = (first + 1 + Math.floor(random() * (other.length - 1))) % other.length;
    swap(other, first, second);
  }

  const slotMap = buildSlotStickerMapFromState(state);
  const letterPairs = stickerLetters(groups);
  const trace = traceMemoTargetsFromSlotMap({ slotMap, buffer: stickers[buffer].reid, pieces, letterPairs });
  const targets = buildTraceSteps(trace.targetDetails, pieceType, buffer);
  return { mode, pieceType, buffer, slotMap: canonicalMap(slotMap), targets };
}

export function matchesTraceAnswer(input, letters) {
  const normalize = (text) => String(text).trim().normalize("NFC").toUpperCase();
  if (!letters.length || !String(input || "").trim()) return false;
  const answer = normalize(input);
  const expected = letters.map(normalize);
  return answer === expected.join("") || answer === expected.join(" ");
}
