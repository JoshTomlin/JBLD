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

function randomFullPermutation(size, random, requiredOdd) {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const permutation = Array.from({ length: size }, (_, slot) => slot);
    let odd = false;
    for (let i = size - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      if (i !== j) {
        swap(permutation, i, j);
        odd = !odd;
      }
    }
    // Check fixed pieces after matching parity; the swap can return a piece home.
    if (requiredOdd !== undefined && odd !== requiredOdd) {
      swap(permutation, 0, 1);
      odd = requiredOdd;
    }
    if (permutation.every((piece, slot) => piece !== slot)) return { permutation, odd };
  }

  // Both orbits have even size. One full cycle is odd; splitting off a
  // two-cycle gives even parity and still moves every piece if draws repeat.
  const permutation = Array.from({ length: size }, (_, slot) => (slot + 1) % size);
  const odd = requiredOdd !== false;
  if (!odd) swap(permutation, 0, 2);
  return { permutation, odd };
}

function randomOrbit(pieces, random, requiredOdd) {
  const { permutation, odd } = randomFullPermutation(pieces.length, random, requiredOdd);
  const faces = pieces[0].length;
  const orientation = [];
  let total = 0;
  for (let i = pieces.length - 1; i > 0; i -= 1) {
    orientation[i] = Math.floor(random() * faces);
    total += orientation[i];
  }
  orientation[0] = (faces - total % faces) % faces;
  return { orbit: { permutation, orientation }, odd };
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
  const edges = randomOrbit(reidEdgeOrder, random, corners.odd);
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

function fullTraceReads(phase, slotMap) {
  const { pieceType, buffer, targets, letters } = phase;
  const index = pieceType === "corner" ? cornerStickers : edgeStickers;
  const cycleStarts = [buffer, ...targets.filter((target) => target.isCycleBreak).map((target) => target.sticker)];
  const reads = [];
  for (const start of cycleStarts) {
    let source = start;
    let closesCycle;
    // Read each occupant until the starting cubie returns, even if its sticker is turned.
    do {
      const sticker = slotMap[source];
      closesCycle = index[sticker].pieceIndex === index[start].pieceIndex;
      reads.push({
        pieceType, buffer, source, sticker, letter: letters[sticker],
        startsAtBreak: source === start && start !== buffer,
        closesCycle, closesBuffer: closesCycle && start === buffer,
      });
      source = sticker;
    } while (!closesCycle);
  }
  return reads;
}

export function startFullTrace(round) {
  const phases = round.phases.map((phase) => ({ ...phase, reads: fullTraceReads(phase, round.slotMap) }));
  return { slotMap: round.slotMap, hasParity: round.hasParity, phases, phaseIndex: 0, readIndex: 0, prompt: phases[0].reads[0] };
}

export function advanceFullTrace(session, sticker) {
  if (!session.prompt || sticker !== session.prompt.sticker) return session;
  let { phaseIndex, readIndex } = session;
  readIndex += 1;
  if (readIndex === session.phases[phaseIndex].reads.length) {
    phaseIndex += 1;
    readIndex = 0;
  }
  const prompt = session.phases[phaseIndex]?.reads[readIndex] || null;
  return { ...session, phaseIndex, readIndex, prompt };
}

export function createTraceRound({
  mode = "pair", pieceType = "edge", settings = {}, previousSticker, targetStickers, focusSticker, chainLength, random = Math.random,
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
    const focus = focusSticker && groups.find((group) => group.stickers.some(({ id }) => id === focusSticker));
    const candidates = focus ? focus.stickers : groups.flatMap(({ stickers: group }) => group);
    // With only two edge stickers, a no-repeat rule would give away every answer.
    const { id, letter } = pick(focus ? candidates : candidates.filter(({ id }) => id !== previousSticker));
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
