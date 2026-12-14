Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
require("cubing/dist/bundle-global/cubing.bundle-global.js");
jest.mock("cubing/alg", () => global.cubing.alg);
jest.mock("cubing/kpuzzle", () => global.cubing.kpuzzle);
jest.mock("cubing/puzzles", () => global.cubing.puzzles);

const { getBundledAlgLibraryEntries } = require("../data/bundledAlgLibrary");
const { DEFAULT_LETTER_PAIRS } = require("./letterScheme");
const { buildLocalCommAnalysis } = require("./localCommParser");
const { matchWideMoves } = require("./wideMoveMatching");
const { projectToFaceTurns } = require("./wideMoveProjection");
const { buildSolveReplay, replayTurns } = require("./solveReplay");

const rawOS = "U' L' R B R' F B' D B' D' F' B L U";
const os = "U' r' R U R' E' R U' R' E r U";
const rawDK = "R' F L F' L' R U L' U' L R' R";
const dk = "l' U L U' M U L' U' M' l";
const rawXQ = "R B L B' L R' U L' U' L' R R'";
const xq = "l U L U' M' U L' U' M l'";

function parse(solve) {
  const scramble = solve.split(" ").reverse().map((m) => m.endsWith("'") ? m[0] : m + "'").join(" ");
  const { commStats } = buildLocalCommAnalysis({
    SCRAMBLE: scramble, SOLVE: solve, CUBE_OREINTATION: "white-green",
    LETTER_PAIRS_DICT: JSON.stringify(DEFAULT_LETTER_PAIRS),
  });
  return { solve, scramble, comm_stats: commStats, cube_orientation: "white-green" };
}

function match(solve, algs) {
  return matchWideMoves(solve, solve.comm_stats, "white-green", (row) => algs[row.parse_text] || []);
}

it.each([false, true])("recognises every bundled wide comm through the parser (reverse slice order %s)", (reverse) => {
  const entries = getBundledAlgLibraryEntries().filter((entry) => /[udrlfbw]/.test(entry.alg));
  expect(entries.length).toBeGreaterThanOrEqual(65);
  for (const { alg, caseCode, pieceType } of entries) {
    const tokens = replayTurns(alg);
    const raw = projectToFaceTurns(tokens);
    if (reverse) {
      let i = 0;
      for (const token of tokens) {
        for (let j = 0; j < (token.includes("2") ? 2 : 1); j++) {
          if (/^[MES]/.test(token)) {
            [raw[i], raw[i + 1]] = [raw[i + 1], raw[i]];
            i += 2;
          } else if (!/^[xyz]/.test(token)) i++;
        }
      }
    }
    const solve = parse(raw.join(" "));
    const rows = match(solve, { [caseCode]: [alg] });
    expect(rows.map((r) => [r.phase, r.parse_text, r.wideMatch?.alg, r.move_end_index]))
      .toEqual([[pieceType, caseCode, tokens.join(" "), raw.length]]);
  }
});

it("repairs chained early boundaries, preserves stored data and reindexes the replay", () => {
  const solve = parse([rawDK, rawXQ, rawOS, rawDK].join(" "));
  const original = JSON.stringify(solve);
  const rows = match(solve, { DK: [dk], XQ: [xq], OS: [os] });
  expect(rows.map((row) => [row.move_start_index, row.move_end_index, row.wideMatch?.alg]))
    .toEqual([[1, 12, dk], [13, 24, xq], [25, 38, os], [39, 50, dk]]);
  const replay = buildSolveReplay(solve, { rows: rows.map((row) => ({ ...row, displayAlg: row.wideMatch.alg })) });
  expect(replay.moves.join(" ")).toBe([dk, xq, os, dk].join(" "));
  expect(replay.segments.map((s) => [s.start, s.end])).toEqual([[0, 10], [10, 20], [20, 32], [32, 42]]);
  expect(JSON.stringify(solve)).toBe(original);
});

it("can recognise an alternate without treating it as the preferred execution", () => {
  const solve = parse(rawOS);
  expect(match(solve, { OS: ["R U", "[U' Rw' : [R U R' , E']]"] })[0].wideMatch)
    .toEqual({ alg: os, preferred: false });
  expect(match(solve, { OS: ["R U", os, os.replace("r' R", "M")] })[0].wideMatch).toBeUndefined();
  expect(match(solve, { OS: [os, os.replace("r' R", "M")] })[0].wideMatch.preferred).toBe(true);
});

it("keeps corrections, genuine slices, incomplete ranges and unavailable recordings untouched", () => {
  const original = parse(rawOS);
  const row = original.comm_stats[0];
  const corrected = rawOS.replace("B R'", "B D D' R'");
  for (const solve of [
    { ...original, solve: corrected, comm_stats: [{ ...row, move_end_index: 16 }] },
    { ...original, solve: rawOS.slice(0, -2) },
    { ...original, solve: "" },
    { ...original, solve: row.alg },
    { ...original, move_timeline: rawOS.split(" ").map((move) => ({ move })) },
    { ...original, comm_stats: [{ ...row, implicit_rotation: "x" }] },
  ]) {
    expect(match(solve, { OS: [os] })).toEqual(solve.comm_stats);
  }
  expect(match(original, { OS: [rawOS, os] })).toEqual(original.comm_stats);
  expect(match(original, { OS: ["r ???", "r'"] })).toEqual(original.comm_stats);
});

it("uses a physical timeline and the saved viewing orientation, including old links without indices", () => {
  const solve = parse(rawOS);
  const flipped = rawOS.split(" ").map((m) => ({ U: "D", D: "U", L: "R", R: "L" }[m[0]] || m[0]) + m.slice(1));
  const timeline = flipped.map((notation, i) => ({ index: i + 1, notation, comm_index: 1 }));
  const old = { solve: "", cube_orientation: "yellow-green", move_timeline: timeline.reverse(),
    comm_stats: [{ alg: solve.comm_stats[0].alg, parse_text: "OS", comm_index: 1 }] };
  expect(match(old, { OS: [os] })[0].wideMatch.alg).toBe(os);
  const link = "https://www.cubedb.net/?" + new URLSearchParams({ alg: "z2 // memo\n" + rawOS });
  const linked = { link, solve: flipped.join(" "), comm_stats: old.comm_stats };
  expect(match(linked, { OS: [os] })[0].wideMatch.alg).toBe(os);
});

it("leaves a wrong cancelling pair alone and keeps any moves beyond a matched pair", () => {
  const solve = parse(rawDK);
  const wrong = { ...solve, solve: rawDK.replace(/R' R$/, "F' F") };
  expect(match(wrong, { DK: [dk] })).toEqual(wrong.comm_stats);
  const extra = {
    ...solve, solve: rawDK + " F B",
    comm_stats: [solve.comm_stats[0], { ...solve.comm_stats[1], alg: "R' R F B", move_end_index: 14 }],
  };
  const rows = match(extra, { DK: [dk] });
  expect(rows[0].wideMatch.alg).toBe(dk);
  expect(rows[1]).toMatchObject({ phase: "unknown", alg: "F B", move_start_index: 13, move_end_index: 14 });
});

it("uses indexed sensor turns for an older comm with no saved algorithm text", () => {
  const solve = parse(rawOS);
  delete solve.comm_stats[0].alg;
  const rows = match(solve, { OS: [os] }).map((row) => ({ ...row, displayAlg: row.wideMatch.alg }));
  expect(buildSolveReplay(solve, { rows }).moves.join(" ")).toBe(os);
});
