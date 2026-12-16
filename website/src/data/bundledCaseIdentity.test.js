// The browser bundle exposes the real cube engine to Jest, which loads CommonJS.
Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
require("cubing/dist/bundle-global/cubing.bundle-global.js");
jest.mock("cubing/alg", () => global.cubing.alg);
jest.mock("cubing/kpuzzle", () => global.cubing.kpuzzle);
jest.mock("cubing/puzzles", () => global.cubing.puzzles);

const { Alg } = require("cubing/alg");
const { KPuzzle } = require("cubing/kpuzzle");
const { experimentalCube3x3x3KPuzzle: cubeDefinition } = require("cubing/puzzles");
const { expandCommNotation } = require("../utils/commNotation");
const { toCanonicalStickerName } = require("../utils/localCommParser");
const { DEFAULT_LETTER_PAIRS } = require("../utils/letterScheme");
const { buildSlotStickerMapFromState } = require("../utils/solveRecommender");
const { getBundledAlgLibraryEntries } = require("./bundledAlgLibrary");

const solved = new KPuzzle(cubeDefinition).state;
const solvedStickers = buildSlotStickerMapFromState(solved);

function expectedCycle(buffer, first, second) {
  const expected = { ...solvedStickers };
  const cycle = [buffer, first, second];
  for (let i = 0; i < cycle.length; i++) {
    const source = cycle[i];
    const destination = cycle[(i + 1) % cycle.length];
    for (let j = 0; j < buffer.length; j++) {
      const slot = destination.slice(j) + destination.slice(0, j);
      expected[slot] = source.slice(j) + source.slice(0, j);
    }
  }
  return expected;
}

it.each([["edge", "UF", 440], ["corner", "UFR", 378]])(
  "every bundled %s comm and expanded alg performs its labelled three-cycle",
  (pieceType, buffer, count) => {
    const entries = getBundledAlgLibraryEntries().filter((entry) => entry.pieceType === pieceType);
    expect(new Set(entries.map((entry) => entry.caseCode)).size).toBe(count);
    const stickers = Object.fromEntries(Object.keys(solvedStickers)
      .filter((slot) => slot.length === buffer.length)
      .map((slot) => [DEFAULT_LETTER_PAIRS[toCanonicalStickerName(slot)], slot]));
    const mismatches = [];
    for (const entry of entries) {
      const [first, second] = entry.caseCode;
      const expected = expectedCycle(buffer, stickers[first], stickers[second]);
      for (const [field, moves] of [["comm", expandCommNotation(entry.description)], ["alg", entry.alg]]) {
        const cube = new KPuzzle(cubeDefinition);
        for (const move of Alg.fromString(moves).experimentalLeafMoves()) cube.applyMove(move);
        const actual = buildSlotStickerMapFromState(cube.state);
        const wrongStickers = Object.keys(expected).filter((slot) => actual[slot] !== expected[slot]);
        const movedCenters = cube.state.CENTERS.permutation.some((piece, index) => piece !== index);
        if (wrongStickers.length || movedCenters) {
          mismatches.push({ caseCode: entry.caseCode, field, wrongStickers, movedCenters });
        }
      }
    }
    expect(mismatches).toEqual([]);
  }
);

it("each special case has a unique ID and exactly its intended sticker effect", () => {
  const entries = getBundledAlgLibraryEntries().filter((row) => ["parity", "twist", "flip"].includes(row.pieceType));
  expect(entries).toHaveLength(185);
  expect(new Set(entries.map((row) => row.id)).size).toBe(entries.length);
  const stickers = (length) => Object.fromEntries(Object.keys(solvedStickers)
    .filter((slot) => slot.length === length)
    .map((slot) => [DEFAULT_LETTER_PAIRS[toCanonicalStickerName(slot)], slot]));
  const corners = stickers(3);
  const edges = stickers(2);
  const rotate = (slot, n) => slot.slice(n) + slot.slice(0, n);
  for (const { id, pieceType, caseCode, alg } of entries) {
    const expected = { ...solvedStickers };
    const place = (slot, target) => {
      for (let i = 0; i < slot.length; i++) expected[rotate(slot, i)] = rotate(target, i);
    };
    if (pieceType === "parity") {
      place("UF", "UR");
      place("UR", "UF");
      place("UFR", corners[caseCode]);
      place(corners[caseCode], "UFR");
    } else if (pieceType === "flip") {
      for (const code of caseCode) place(edges[code], rotate(edges[code], 1));
    } else {
      let total = 0;
      for (const code of caseCode) {
        const slot = corners[code];
        const amount = slot.search(/[UD]/);
        place(slot, rotate(slot, amount));
        total += amount;
      }
      place("UFR", rotate("UFR", (3 - total % 3) % 3));
    }
    const cube = new KPuzzle(cubeDefinition);
    cube.applyAlg(Alg.fromString(alg).invert());
    expect({ [id]: buildSlotStickerMapFromState(cube.state) }).toEqual({ [id]: expected });
    expect(cube.state.CENTERS.permutation).toEqual(solved.CENTERS.permutation);
  }
});
