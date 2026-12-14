// Compare orientations using the real 3×3 transformations.
Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
require("cubing/dist/bundle-global/cubing.bundle-global.js");
jest.mock("cubing/alg", () => global.cubing.alg);
jest.mock("cubing/kpuzzle", () => global.cubing.kpuzzle);
jest.mock("cubing/puzzles", () => global.cubing.puzzles);

const { KPuzzle } = require("cubing/kpuzzle");
const { Alg } = require("cubing/alg");
const { experimentalCube3x3x3KPuzzle } = require("cubing/puzzles");
const { getOrientationData } = require("./localCommParser");
const { buildSolveReplay } = require("./solveReplay");

function state(sequence) {
  const cube = new KPuzzle(experimentalCube3x3x3KPuzzle);
  // The pinned cube definition's 'b' permutation differs from the physical B and inverse S layers.
  cube.applyAlg(new Alg(sequence.replace(/\bb(2|')?(?=\s|$)/g, (_, suffix) => suffix === "2" ? "B2 S2" : suffix ? "B' S" : "B S'")));
  return cube.state;
}
function cubeDb(scramble, alg) {
  return "https://www.cubedb.net/?" + new URLSearchParams({ alg, scramble });
}
const intervals = (result) => result.segments.map(({ start, end, label }) => [start, end, label]);

it("uses physical boundaries for compacted slices, repeated turns and unidentified gaps", () => {
  const moves = ["D'", "U", "R", "R", "B", "B'", "F'"];
  const result = buildSolveReplay({
    scramble: ["B", "D"], solve: moves,
    move_timeline: moves.map((notation, index) => ({ index: index + 1, notation })),
    comm_stats: [
      { alg: "E", parse_text: "AB", move_start_index: 1, move_end_index: 2, recog_time: "0.15", implicit_rotation: "y" },
      { alg: "R2", parse_text: "CD", move_start_index: 3, move_end_index: 4, exec_time: "0.7" },
      { alg: "F'", parse_text: "EF", move_start_index: 7, move_end_index: 7 },
    ],
  });
  expect(result.scramble).toBe("B D");
  expect(result.moves).toEqual(moves);
  expect(intervals(result)).toEqual([[0, 2, "AB"], [2, 4, "CD"], [4, 6, "?"], [6, 7, "EF"]]);
  expect(result.segments[0].recogDuration).toBe(0.15);
  expect(result.segments[1].execDuration).toBe(0.7);
});

it("reindexes comms around a cancelled row and retains timing and unparsed turns", () => {
  const solve = { scramble: "U", solve: "R R F F' D L R' U U R L'" };
  const rows = [
    { alg: "R R", displayAlg: "R2", label: "AB", move_start_index: 1, move_end_index: 2 },
    { alg: "F F'", displayAlg: "", label: "?", move_start_index: 3, move_end_index: 4 },
    { alg: "M' B B M", displayAlg: "M' B2 M", label: "CD", move_start_index: 6, move_end_index: 11, execDuration: 1.2 },
  ];
  const replay = buildSolveReplay(solve, { rows });
  expect(replay.moves).toEqual(["R2", "D", "M'", "B2", "M"]);
  expect(intervals(replay)).toEqual([[0, 1, "AB"], [1, 2, "?"], [2, 5, "CD"]]);
  expect(replay.segments[2].execDuration).toBe(1.2);
  expect(state(replay.moves.join(" "))).toEqual(state(solve.solve));
});

it("aligns saved slice comms to older recordings without boundary indices", () => {
  const solve = { scramble: "B", solve: "F L' R L' R F F L' R L' R L R' U U R L' U" };
  const rows = [
    { alg: "M2 B2 M2", displayAlg: "M2 B2 M2", label: "AB" },
    { alg: "M' B2 M", displayAlg: "M' B2 M", label: "CD" },
  ];
  const replay = buildSolveReplay(solve, { rows });
  expect(replay.moves).toEqual(["F", "M2", "B2", "M2", "M'", "B2", "M", "U"]);
  expect(intervals(replay)).toEqual([[0, 1, "?"], [1, 4, "AB"], [4, 7, "CD"], [7, 8, "?"]]);
  expect(state(replay.moves.join(" "))).toEqual(state(solve.solve));
});

it("keeps a legacy scramble in the same frame as its stored comms", () => {
  const rows = [{ alg: "R' R'", displayAlg: "R2", move_start_index: 1, move_end_index: 2 }];
  const replay = buildSolveReplay({ scramble: "R2", solve: "R' R' F" }, { rows, orientation: "yellow-green" });
  expect(replay.scramble).toBe("R2");
  expect(replay.moves).toEqual(["R2", "F"]);
});

it.each(["yellow-green", "white-red", "blue-white", "green-orange", "orange-blue"])(
  "preserves every physical turn in the %s viewing orientation", (orientation) => {
    const scramble = "R' F U2 L B";
    const solve = "x y' z2 Fw M2 E' S L2' U d B' R";
    const result = buildSolveReplay({ scramble, solve, cube_orientation: orientation });
    const prefix = getOrientationData(orientation).rotationPrefix;
    expect(result.scramble).toBe(scramble + " " + prefix);
    const physical = solve.replace("L2'", "L2").split(" ");
    for (let i = 0; i <= physical.length; i++) {
      expect(state([result.scramble, ...result.moves.slice(0, i)].join(" "))).toEqual(
        state([scramble, ...physical.slice(0, i), prefix].join(" "))
      );
    }
  }
);

it("reads older CubeDB annotations and separates the initial memo rotation from the execution", () => {
  const replay = buildSolveReplay({
    link: cubeDb("L-_U2_", "z2 // memo\n// edges\n[R, U] // AB  4/4  1.2\n// corners\n(B2 F')2 // CD"),
  });
  expect(replay.scramble).toBe("L' U2 z2");
  expect(replay.moves).toEqual(["R", "U", "R'", "U'", "B2", "F'", "B2", "F'"]);
  expect(intervals(replay)).toEqual([[0, 4, "AB"], [4, 8, "CD"]]);
  expect(replay.segments.map(({ phase }) => phase)).toEqual(["edge", "corner"]);
});

it("uses older text-parser timelines without rotating their turns again", () => {
  const events = ["U", "x", "L"].map((move, index) => ({
    move, comm_index: index === 2 ? 2 : 1, move_index: index + 1, move_in_comm: index === 1 ? 2 : 1,
  }));
  const result = buildSolveReplay({
    scramble: "B", cube_orientation: "yellow-green", solve: "U x L", move_timeline: events,
    comm_stats: [{ comm_index: 1, alg: "U x", alg_length: 1 }, { comm_index: 2, alg: "L" }],
  });
  expect(result.moves).toEqual(["U", "x", "L"]);
  expect(intervals(result)).toEqual([[0, 2, "?"], [2, 3, "?"]]);
});

it("recovers stored text or row algorithms, including tagged alg tuples, without applying an inferred rotation", () => {
  const fromText = buildSolveReplay({ txt_solve: "0:57.45\nScramble:\nU R\n\nSolve:\nx2 // memo\nR U // BA\nL' // CD" });
  expect(fromText.scramble).toBe("U R x2");
  expect(fromText.moves).toEqual(["R", "U", "L'"]);
  expect(intervals(fromText)).toEqual([[0, 2, "BA"], [2, 3, "CD"]]);
  const comms = [{ alg: ["U L", { corner: true }], implicit_rotation: "x", label: "SM", move_start_index: 1, move_end_index: 3 }, { alg: "B", label: "BN" }];
  const fromComms = buildSolveReplay({ scramble: "B", comm_stats: comms });
  expect(fromComms.moves).toEqual(["U", "L", "B"]);
  expect(intervals(fromComms)).toEqual([[0, 2, "SM"], [2, 3, "BN"]]);
});

it("retains uncategorized turns when unreliable or incomplete comm data cannot be matched", () => {
  const replay = buildSolveReplay({ link: cubeDb("R", "F2 D L R"), comm_stats: [{ alg: "D L", label: "BA" }, { alg: "B", label: "CD" }] });
  expect(intervals(replay)).toEqual([[0, 1, "?"], [1, 3, "BA"], [3, 4, "?"]]);
  const only = buildSolveReplay({ scramble: "B", solve: "L U", comm_stats: [{ alg_length: 1, label: "XX", alg: "D" }] });
  expect(intervals(only)).toEqual([[0, 2, "Moves"]]);
});

it.each([false, true])("recovers matching text labels behind a plain CubeDB link (physical recording: %s)", (captured) => {
  const result = buildSolveReplay({
    link: cubeDb("U D", "R U L B D"),
    txt_solve: "Solve:\n// edges\nR U // FA\nF2 // XY\n// corners\nB D // BC",
    move_timeline: captured ? ["R", "U", "F", "B", "D"].map((notation) => ({ notation, comm_index: 2 })) : [],
  });
  expect(result.moves).toEqual(["R", "U", captured ? "F" : "L", "B", "D"]);
  expect(intervals(result)).toEqual([[0, 2, "FA"], [2, 3, "?"], [3, 5, "BC"]]);
  expect(result.segments.map(({ phase }) => phase)).toEqual(["edge", "unknown", "corner"]);
});

it("distinguishes an explicitly solved setup from missing, invalid or unplayable data", () => {
  expect(buildSolveReplay({ link: cubeDb("", "R R'") }).moves).toEqual(["R", "R'"]);
  expect(buildSolveReplay({ solve: "R" })).toBeNull();
  expect(buildSolveReplay({ link: "https://other.com/?scramble=R&alg=R'" })).toBeNull();
  expect(buildSolveReplay({ scramble: "??", solve: "R" })).toBeNull();
  expect(buildSolveReplay({ scramble: "R", solve: "U ?? F", comm_stats: [{ alg: "U" }] })).toBeNull();
  expect(buildSolveReplay({ scramble: "R" })).toBeNull();
});
