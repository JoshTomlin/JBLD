import { getDrillTargetGroups } from "./drillTargets";
import { toCanonicalStickerName } from "./localCommParser";
import {
  buildSlotStickerMapFromState,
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

export function createTraceRound({ mode = "pair", pieceType = "edge", settings = {}, previousSticker, targetStickers, random = Math.random } = {}) {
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
      targets: [{ source: id, sticker: id, letter }],
    };
  }

  const pool = groups.filter((group) => !group.stickers.some(({ id }) => id === buffer));
  const length = mode === "chain" ? pick([4, 6]) : 2;
  const cycle = [stickers[buffer]];
  for (let i = 0; i < length; i += 1) {
    const index = targetStickers
      ? pool.findIndex((piece) => piece.stickers.some(({ id }) => id === targetStickers[i]))
      : Math.floor(random() * pool.length);
    if (index < 0) return null;
    const [piece] = pool.splice(index, 1);
    cycle.push(stickers[targetStickers ? targetStickers[i] : pick(piece.stickers).id]);
  }

  // Cycle an odd number of cubies to keep permutation parity even. Aligning the
  // chosen stickers, including the return to the buffer, balances all orientations.
  const orbit = corner ? state.CORNERS : state.EDGES;
  const faces = buffer.length;
  cycle.forEach((slot, i) => {
    const occupant = cycle[(i + 1) % cycle.length];
    orbit.permutation[slot.pieceIndex] = occupant.pieceIndex;
    orbit.orientation[slot.pieceIndex] = (occupant.orientation - slot.orientation + faces) % faces;
  });

  const slotMap = buildSlotStickerMapFromState(state);
  const letterPairs = Object.fromEntries(groups.flatMap(({ stickers: group }) =>
    group.map(({ id, letter }) => [id, letter])
  ));
  const trace = traceMemoTargetsFromSlotMap({ slotMap, buffer: stickers[buffer].reid, pieces, letterPairs });
  let source = buffer;
  const targets = trace.targetDetails.map(({ sticker, letter }) => {
    const target = { source, sticker: toCanonicalStickerName(sticker), letter };
    source = target.sticker;
    return target;
  });
  return { mode, pieceType, buffer, slotMap: canonicalMap(slotMap), targets };
}

export function matchesTraceAnswer(input, letters) {
  const normalize = (text) => String(text).trim().normalize("NFC").toUpperCase();
  if (!letters.length || !String(input || "").trim()) return false;
  const answer = normalize(input);
  const expected = letters.map(normalize);
  return answer === expected.join("") || answer === expected.join(" ");
}
