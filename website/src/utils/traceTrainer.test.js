// The trainer constructs legal cube states directly and shares the production
// sticker mapping/tracing functions. These optional cubing ESM imports are used
// only by the solve parser's scramble entry point.
jest.mock("cubing/alg", () => ({}));
jest.mock("cubing/kpuzzle", () => ({}));
jest.mock("cubing/puzzles", () => ({}));

import { DEFAULT_LETTER_PAIRS } from "./letterScheme";
import { toCanonicalStickerName } from "./localCommParser";
import { reidCornerOrder, reidEdgeOrder } from "./solveRecommender";
import { createTraceRound, matchesTraceAnswer } from "./traceTrainer";

const centerFaces = "URFDLB".split("");
const allSlots = [...Object.keys(DEFAULT_LETTER_PAIRS), ...centerFaces].sort();
const orientations = (name) => Array.from(name, (_, i) => toCanonicalStickerName(name.slice(i) + name.slice(0, i)));

function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function checkOrbit(slotMap, pieces) {
  const pieceStickers = pieces.map(orientations);
  const permutation = [];
  let totalOrientation = 0;
  for (const slots of pieceStickers) {
    const first = slotMap[slots[0]];
    const pieceIndex = pieceStickers.findIndex((piece) => piece.includes(first));
    const piece = pieceStickers[pieceIndex];
    const offset = piece.indexOf(first);
    totalOrientation += offset;
    permutation.push(pieceIndex);
    expect(slots.map((slot) => slotMap[slot])).toEqual([...piece.slice(offset), ...piece.slice(0, offset)]);
  }
  expect(totalOrientation % pieces[0].length).toBe(0);
  const inversions = permutation.reduce((total, index, i) => total + permutation.slice(i + 1).filter((later) => index > later).length, 0);
  expect(inversions % 2).toBe(0);
}

it.each(["edge", "corner"])("identifies all 24 %s stickers on a solved cube, including the buffer", (pieceType) => {
  const observed = new Set();
  for (let i = 0; i < 24; i += 1) {
    const { slotMap, targets } = createTraceRound({ mode: "identify", pieceType, random: () => (i + 0.5) / 24 });
    expect(targets).toHaveLength(1);
    const { sticker, source, letter } = targets[0];
    expect(source).toBe(sticker);
    expect(letter).toBe(DEFAULT_LETTER_PAIRS[sticker]);
    expect(allSlots.every((slot) => slotMap[slot] === slot)).toBe(true);
    observed.add(sticker);
  }
  expect(observed.size).toBe(24);
});

it("excludes only the previously marked sticker from the next identification round", () => {
  const round = createTraceRound({ mode: "identify", pieceType: "corner", random: () => 0 });
  const previousSticker = round.targets[0].sticker;
  const available = new Set(Array.from({ length: 23 }, (_, i) => createTraceRound({
    mode: "identify", pieceType: "corner", previousSticker, random: () => (i + 0.5) / 23,
  }).targets[0].sticker));
  expect(available.size).toBe(23);
  expect(available.has(previousSticker)).toBe(false);
});

it.each(["edge", "corner"])("renders the %s trace in buffer-to-target direction with legal orientations and no cycle break or parity", (pieceType) => {
  const random = seededRandom(7036);
  const observedLengths = new Set();
  const buffer = pieceType === "edge" ? "BU" : "RBU";
  const settings = { EDGES_BUFFER: "BU", CORNER_BUFFER: "RBU" };
  const cases = [
    ...Array(5).fill("pair"),
    ...Array(12).fill("chain"),
  ];
  for (const mode of cases) {
    const { slotMap, targets, buffer: roundBuffer } = createTraceRound({ mode, pieceType, settings, random });
    expect(roundBuffer).toBe(buffer);
    expect(Object.keys(slotMap).sort()).toEqual(allSlots);
    expect(Object.values(slotMap).sort()).toEqual(allSlots);
    expect(centerFaces.every((face) => slotMap[face] === face)).toBe(true);
    const offType = Object.keys(DEFAULT_LETTER_PAIRS).filter((sticker) => sticker.length !== buffer.length);
    expect(offType.every((slot) => slotMap[slot] === slot)).toBe(true);
    checkOrbit(slotMap, reidEdgeOrder);
    checkOrbit(slotMap, reidCornerOrder);

    let current = buffer;
    const seenPieces = new Set([buffer.split("").sort().join("")]);
    for (const { source, sticker, letter } of targets) {
      expect(source).toBe(current);
      expect(slotMap[current]).toBe(sticker);
      expect(letter).toBe(DEFAULT_LETTER_PAIRS[sticker]);
      seenPieces.add(sticker.split("").sort().join(""));
      current = sticker;
    }
    expect(seenPieces.size).toBe(targets.length + 1);
    expect(slotMap[current]).toBe(buffer);
    expect(mode === "pair" ? targets.length === 2 : [4, 6].includes(targets.length)).toBe(true);
    observedLengths.add(targets.length);
  }
  expect([...observedLengths].sort()).toEqual([2, 4, 6]);
});

it("grades the actual configured sticker tokens in order, including non-ASCII and multi-character labels", () => {
  const scheme = { BU: "Né", UB: "△", UBL: "Ar", UBR: "Br", UFL: "Du" };
  const settings = { LETTER_PAIRS_DICT: JSON.stringify(scheme), CORNER_BUFFER: "BRU" };
  const { targets, buffer } = createTraceRound({ pieceType: "corner", settings, random: () => 0 });
  expect(buffer).toBe("BUR");
  expect(targets.map(({ letter }) => letter)).toEqual(["Ar", "C"]);
  expect(matchesTraceAnswer("aR", ["Ar"])).toBe(true);
  expect(matchesTraceAnswer("ne\u0301", ["Né"])).toBe(true);
  expect(matchesTraceAnswer("ar c", ["Ar", "C"])).toBe(true);
  expect(matchesTraceAnswer("ArC", ["Ar", "C"])).toBe(true);
  expect(matchesTraceAnswer("A", ["Ar"])).toBe(false);
  expect(matchesTraceAnswer("CAr", ["Ar", "C"])).toBe(false);
  expect(matchesTraceAnswer("", [])).toBe(false);
});

it("falls back to the configured type's standard buffer and lettering on old or malformed settings", () => {
  const round = createTraceRound({ pieceType: "corner", settings: { CORNER_BUFFER: "XYZ", LETTER_PAIRS_DICT: "bad json" }, random: () => 0 });
  expect(round.buffer).toBe("UFR");
  expect(round.targets.map(({ letter }) => letter)).toEqual(["A", "B"]);
});
