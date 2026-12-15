Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
require("cubing/dist/bundle-global/cubing.bundle-global.js");
const { getBundledAlgLibraryEntries } = require("../data/bundledAlgLibrary");
const { faceTurnKey, projectToFaceTurns, restoreSliceFrame } = require("./wideMoveProjection");

function state(alg) {
  const { kpuzzle, puzzles, alg: notation } = global.cubing;
  const cube = new kpuzzle.KPuzzle(puzzles.experimentalCube3x3x3KPuzzle);
  cube.applyAlg(new notation.Alg(alg.replace(/2'/g, "2")));
  return cube.state;
}

it("projects OS into the same physical turns as its equivalent slice opening", () => {
  const os = "U' r' R U R' E' R U' R' E r U";
  const raw = "U' L' R B R' F B' D B' D' F' B L U".split(" ");
  expect(projectToFaceTurns(os.split(" "))).toEqual(raw);
  expect(projectToFaceTurns(os.replace("r' R", "M").split(" "))).toEqual(raw);
  expect(projectToFaceTurns(os.replace(/r/g, "Rw").split(" "))).toEqual(raw);
});

it("preserves all pieces and centre orientations for bundled edge algorithms", () => {
  const entries = getBundledAlgLibraryEntries().filter((row) => row.pieceType === "edge" && row.alg);
  for (const { alg } of entries) {
    const raw = projectToFaceTurns(alg.trim().split(/\s+/));
    expect(raw).not.toBeNull();
    expect(state(raw.join(" "))).toEqual(state(alg));
  }
});

it.each([
  "x y' z2 R F' D z2 y x'",
  "f d2 l' U B l d2' f'",
  "S' E M2 U D' M2 E' S",
])("tracks nested changes in orientation in %s", (alg) => {
  expect(state(projectToFaceTurns(alg.split(" ")).join(" "))).toEqual(state(alg));
});

it("uses the physical back wide layers despite the pinned cube definition's b permutation", () => {
  expect(state(projectToFaceTurns(["b", "L", "b'"]).join(" "))).toEqual(state("B S' L S B'"));
});

it("rejects malformed input and comms leaving the cube rotated", () => {
  for (const input of ["R", null, ["R", null], ["U", "R3"], ["x"], ["r", "R'"], ["M2"]]) {
    expect(projectToFaceTurns(input)).toBeNull();
  }
  expect(faceTurnKey(["M"])).toBeNull();
  expect(faceTurnKey(["R", "r"])).toBeNull();
  expect(faceTurnKey(["U", "???"])).toBeNull();
});

it("allows opposite faces to interleave and half turns to run either way", () => {
  const key = faceTurnKey(["R2", "L'", "U", "D2'"]);
  expect(faceTurnKey(["R'", "L'", "R'", "D", "D", "U"])).toBe(key);
});

it("preserves same-face corrections and the order of noncommuting turns", () => {
  expect(faceTurnKey(["R", "R'", "U"])).not.toBe(faceTurnKey(["U"]));
  expect(faceTurnKey(["R", "L", "R'"])).not.toBe(faceTurnKey(["R'", "L", "R"]));
  expect(faceTurnKey(["R", "U", "L"])).not.toBe(faceTurnKey(["R", "L", "U"]));
});

it.each([
  ["R' U' R U M U' R' U L", "R' U' R U L' R B' R' B L", "r"],
  ["E R E' R' U' R E R' D", "D' U F D U' R' U' R D' U F' D", "u"],
  ["S' B", "B' F B", "f"],
  ["M2 U", "L' R L' R D", "x2"],
  ["M E", "L' R F' B", null],
])("restores the recorded cube, including centres, after %s", (display, raw, ending) => {
  const restored = restoreSliceFrame(display.split(" "), raw.split(" "));
  expect(restored).toBeTruthy();
  if (ending) expect(restored[restored.length - 1]).toBe(ending);
  expect(state(restored.join(" "))).toEqual(state(raw));
});

it("does not infer a regrip from a different recording, deliberate rotation, or balanced slice comm", () => {
  expect(restoreSliceFrame(["M", "L"], ["L'", "R", "D"])).toBeNull();
  expect(restoreSliceFrame(["M", "L"], ["M", "L"])).toBeNull();
  expect(restoreSliceFrame(["M", "x"], ["L'", "R"])).toBeNull();
  expect(restoreSliceFrame(["E", "E'"], ["D'", "U", "D", "U'"])).toBeNull();
});
