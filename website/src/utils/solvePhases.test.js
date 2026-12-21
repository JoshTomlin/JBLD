Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
require("cubing/dist/bundle-global/cubing.bundle-global.js");
jest.mock("cubing/alg", () => global.cubing.alg);
jest.mock("cubing/kpuzzle", () => global.cubing.kpuzzle);
jest.mock("cubing/puzzles", () => global.cubing.puzzles);

const { Alg } = require("cubing/alg");
const { KPuzzle } = require("cubing/kpuzzle");
const { experimentalCube3x3x3KPuzzle } = require("cubing/puzzles");
const { getBundledAlgLibraryEntries } = require("../data/bundledAlgLibrary");
const { DEFAULT_LETTER_PAIRS } = require("./letterScheme");
const { buildLocalCommAnalysis, checkEdgeBoundary, orientationRotationSequences } = require("./localCommParser");
const { assignDisplayPhases } = require("./solvePhases");

const library = getBundledAlgLibraryEntries();
const alg = (id) => library.find((entry) => entry.id === id).alg.replace(/2'/g, "2");

it("replays a missed first corner after a buffer flip with only the UF/UR swap pending", () => {
  const algorithms = [
    "edge-jb", "edge-dm", "edge-ax", "edge-wh", "edge-lu", "edge-na", "flip-cv",
    "corner-ag", "corner-ka", "corner-wh", "parity-r",
  ].map(alg);
  const scramble = new Alg(algorithms.join(" ")).invert().toString();
  algorithms[7] = "R' D R U2 D' R U2";
  const solve = algorithms.join(" ");
  const { commStats } = buildLocalCommAnalysis({
    SCRAMBLE: scramble, SOLVE: solve, CUBE_OREINTATION: "white-green",
    LETTER_PAIRS_DICT: JSON.stringify(DEFAULT_LETTER_PAIRS),
  });
  const recording = { scramble, solve, cube_orientation: "white-green" };
  expect(checkEdgeBoundary(recording, commStats[6], commStats[7].move_end_index)).toBe("corner");
  const rows = assignDisplayPhases(commStats, recording);
  const labels = (phase) => rows.filter((row) => row.displayPhase === phase).map((row) => row.parse_text);
  expect(labels("edge")).toEqual(["JB", "DM", "AX", "WH", "LU", "NA", "V Flip"]);
  expect(labels("corner")).toEqual(["?", "KA", "WH", "R Parity"]);
  expect(rows[7].phase).toBe("unknown");
});

it("keeps an unrecognised final edge sequence that completes the edge work", () => {
  const solve = "U R U R' U'";
  const recording = { solve, scramble: new Alg(solve).invert().toString(), cube_orientation: "white-green" };
  const rows = [
    { phase: "edge", move_end_index: 1 },
    { phase: "unknown", move_start_index: 2, move_end_index: 5 },
    { phase: "corner" },
  ];
  expect(assignDisplayPhases(rows, recording)[1].displayPhase).toBe("edge");
});

it("respects a recorded UF/UB parity convention", () => {
  const recording = {
    scramble: "F2 U F2 " + alg("parity-b") + " F2 U' F2 L'",
    solve: "L R U", cube_orientation: "white-green",
    recordingContext: { settings: { PARITY_EDGE_PARTNER: "UB" } },
  };
  expect(checkEdgeBoundary(recording, { move_end_index: 1 }, 3)).toBe("corner");
  expect(checkEdgeBoundary({ ...recording, recordingContext: null }, { move_end_index: 1 }, 3)).toBeNull();
});

it("keeps the boundary at the same physical turn in all 24 top/front orientations", () => {
  const colors = ["white", "orange", "green", "red", "blue", "yellow"];
  for (const rotation of orientationRotationSequences) {
    const cube = new KPuzzle(experimentalCube3x3x3KPuzzle);
    cube.applyAlg(new Alg(rotation));
    const centers = cube.state.CENTERS.permutation;
    const physical = (moves) => moves.replace(/[ULFRBD]/g, (face) => "ULFRBD"[centers["ULFRBD".indexOf(face)]]);
    const recording = {
      cube_orientation: colors[centers[0]] + "-" + colors[centers[2]],
      scramble: physical(alg("parity-b") + " U'"),
      solve: physical("U R D R' D'"),
    };
    expect(checkEdgeBoundary(recording, { move_end_index: 1 }, 5)).toBe("corner");
  }
});

it("keeps leading, internal and trailing gaps in order and groups consecutive unknowns before parity", () => {
  const gap = { phase: "unknown", alg_length: 2 };
  const rows = [gap, { phase: "edge" }, gap, { phase: "edge" }, gap, gap, { phase: "parity" }, gap];
  expect(assignDisplayPhases(rows).map((row) => row.displayPhase)).toEqual([
    "edge", "edge", "edge", "edge", "corner", "corner", "corner", "corner",
  ]);
});
