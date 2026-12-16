Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
require("cubing/dist/bundle-global/cubing.bundle-global.js");
jest.mock("cubing/alg", () => global.cubing.alg);
jest.mock("cubing/kpuzzle", () => global.cubing.kpuzzle);
jest.mock("cubing/puzzles", () => global.cubing.puzzles);

const { Alg } = require("cubing/alg");
const { KPuzzle } = require("cubing/kpuzzle");
const { experimentalCube3x3x3KPuzzle } = require("cubing/puzzles");
const { getBundledAlgLibraryEntries } = require("../data/bundledAlgLibrary");
const { analyzeDnf, editedTurns, indexDnfCases } = require("./dnfAnalysis");
const { projectToFaceTurns } = require("./wideMoveProjection");

const library = getBundledAlgLibraryEntries();
const algFor = (id) => library.find((entry) => entry.id === id).alg;
const inverse = (alg) => Alg.fromString(alg).invert().toString();
function recorded(scramble, solve) {
  return {
    DNF: true, scramble, solve, cube_orientation: "white-green",
    move_timeline: solve.split(" ").map((notation, index) => ({ notation, index: index + 1 })),
  };
}

function assertSolves(analysis) {
  for (const edit of analysis.suggestions) {
    const cube = new KPuzzle(experimentalCube3x3x3KPuzzle);
    const turns = editedTurns(analysis.recording.moves, edit);
    cube.applyAlg(Alg.fromString(analysis.recording.scramble + " " + turns.join(" ")));
    const solved = new KPuzzle(experimentalCube3x3x3KPuzzle);
    solved.applyAlg(Alg.fromString(analysis.recording.scramble.split(" ").filter((m) => /^[xyz]/.test(m)).join(" ")));
    expect(cube.state.EDGES).toEqual(solved.state.EDGES);
    expect(cube.state.CORNERS).toEqual(solved.state.CORNERS);
    expect(cube.state.CENTERS.permutation).toEqual(solved.state.CENTERS.permutation);
  }
}

test("the sample recording distinguishes a unique reversal from three valid insertions", () => {
  const text = require("fs").readFileSync(require("path").resolve(__dirname,
    "../../../server/example_solves/example_smart_cube.txt"), "utf8");
  const [scramble, ...lines] = text.trim().split(/\r?\n/);
  const moves = projectToFaceTurns(lines.join(" ").trim().split(/\s+/));
  expect(moves).toHaveLength(146);
  const clean = recorded(scramble, moves.join(" "));
  expect(analyzeDnf(clean)).toMatchObject({ solved: true, suggestions: [] });
  expect(analyzeDnf({ ...clean, DNF: false })).toBeNull();

  moves[24] = "R'";
  const fault = recorded(scramble, moves.join(" "));
  const before = JSON.stringify(fault);
  const reversal = analyzeDnf(fault);
  expect(reversal.suggestions).toEqual([{ at: 24, remove: ["R'"], insert: ["R"] }]);
  assertSolves(reversal);
  expect(JSON.stringify(fault)).toBe(before);
  moves.splice(24, 1);
  const omission = analyzeDnf(recorded(scramble, moves.join(" ")));
  expect(omission.suggestions).toEqual([0, 12, 24].map((at) => ({ at, remove: [], insert: ["R"] })));
  assertSolves(omission);
});

test.each(["white-green", "red-blue", "yellow-green", "green-red", "orange-white"])(
  "keeps the original scramble and viewing orientation when replaying an extra turn in %s", (view) => {
    const analysis = analyzeDnf({ ...recorded("B2 R", "R' B2 U"), cube_orientation: view });
    expect(analysis.suggestions.some((edit) => edit.at === 3 && !edit.insert.length)).toBe(true);
    assertSolves(analysis);
  }
);

test("ignores ambiguous text, gaps and uncertain capture, and compares setup states instead of text", () => {
  const solve = recorded("R2", "U");
  const context = { recordedScramble: "R R", plannedScramble: "R2" };
  expect(analyzeDnf({ ...solve, recordingContext: context }).issue).toBeUndefined();
  for (const patch of [
    { manualResult: true }, { scramble: "" }, { move_timeline: [] }, { solve: "R" },
    { move_timeline: [{ move: "U" }] }, { move_timeline: [{ index: 2, notation: "U" }] },
    { recordingContext: { ...context, warnings: ["Connection lost"] } },
    { recordingContext: { ...context, plannedScramble: "B" } },
    { solve: "??" }, { cube_orientation: "invalid" },
  ]) {
    const result = analyzeDnf({ ...solve, ...patch });
    expect(result.issue).toBeTruthy();
    expect(result.suggestions).toBeUndefined();
  }
});

test("identifies leftover cycles, flipped edges and the sense of opposite twists", () => {
  const residual = (id) => {
    const scramble = projectToFaceTurns(inverse(algFor(id)).split(" ")).join(" ");
    return analyzeDnf(recorded(scramble, "U U'"));
  };
  expect(residual("corner-ag").corners.cycles).toHaveLength(1);
  expect(residual("flip-ca").edges.flipped).toEqual(["UF", "UB"]);
  const n = residual("twist-n").corners.twisted;
  const q = residual("twist-q").corners.twisted;
  expect(n.map((item) => item.piece)).toEqual(["UFR", "UBR"]);
  expect(n.map((item) => item.direction)).toEqual(q.map((item) => item.direction).reverse());
  expect(n[0].direction).not.toBe(n[1].direction);
});

test("a saved alternate can explain a missing comm at several gaps, with no assumption about intent", () => {
  const alg = algFor("corner-ag");
  const solve = recorded(inverse(alg), "U U'");
  expect(analyzeDnf(solve).suggestions).toEqual([]);
  const result = analyzeDnf(solve, indexDnfCases([{
    piece_type: "corner", case_code: "MY", alg: "??", alternate_algs: [alg, alg],
  }]));
  expect(result.suggestions.map((edit) => edit.at)).toEqual([0, 2]);
  expect(result.suggestions[0].caseRef).toEqual({ pieceType: "corner", caseCode: "MY" });
  assertSolves(result);
});

test("a repeated algorithm can be removed or replaced at known boundaries", () => {
  const alg = algFor("corner-ag");
  const count = alg.split(" ").length;
  const solve = { ...recorded(inverse(alg), alg + " " + alg), comm_stats: [
    { phase: "corner", move_start_index: 1, move_end_index: count },
    { phase: "corner", move_start_index: count + 1, move_end_index: 2 * count },
  ] };
  const result = analyzeDnf(solve, indexDnfCases(library));
  expect(result.suggestions.filter((edit) => !edit.insert.length)).toHaveLength(2);
  assertSolves(result);
});
