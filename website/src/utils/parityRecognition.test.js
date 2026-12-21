// Use the real cube model to exercise the recorded permutation and orientation.
Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
require("cubing/dist/bundle-global/cubing.bundle-global.js");
jest.mock("cubing/alg", () => global.cubing.alg);
jest.mock("cubing/kpuzzle", () => global.cubing.kpuzzle);
jest.mock("cubing/puzzles", () => global.cubing.puzzles);

const { getBundledAlgLibraryEntries } = require("../data/bundledAlgLibrary");
const { DEFAULT_LETTER_PAIRS } = require("./letterScheme");
const { buildLocalCommAnalysis, getSolveCommStats } = require("./localCommParser");
const { buildCaseKey } = require("./commIdentity");

const reported = "U' L U' F R U' R' U' R U R' F' R U R' U' R' F R F' U L' U";
const scrambled = "R U B' D L F2";
const settings = {
  CUBE_OREINTATION: "white-green", CORNER_BUFFER: "UFR",
  PARSE_TO_LETTER_PAIR: true, LETTER_PAIRS_DICT: JSON.stringify(DEFAULT_LETTER_PAIRS),
};
const parse = (alg, scramble, overrides) => buildLocalCommAnalysis({
  ...settings, ...overrides, SOLVE: alg, SCRAMBLE: scramble,
}).commStats;

it.each(["", scrambled, reported])("identifies the reported N setup from start [%s]", (start) => {
  expect(parse(reported, start)).toEqual([expect.objectContaining({
    phase: "parity", raw_comm: ["UF", "UR", "UFR", "UBR"],
    parity_target_sticker: "RBU", parse_text: "N Parity",
  })]);
});

it("follows the configured buffer sticker, including side stickers", () => {
  expect(parse(reported, scrambled, { CORNER_BUFFER: "RFU" })[0].parse_text).toBe("B Parity");
  expect(parse(reported, scrambled, { CORNER_BUFFER: "FUR" })[0].parse_text).toBe("Q Parity");
});

it("distinguishes every bundled parity, including saved rows with compacted slices", () => {
  const library = getBundledAlgLibraryEntries().filter((row) => row.pieceType === "parity");
  expect(library).toHaveLength(21);
  const keys = new Set();
  for (const { caseCode, alg } of library) {
    const rows = parse(alg, scrambled);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row.parse_text).toBe(caseCode + " Parity");
    expect(DEFAULT_LETTER_PAIRS[row.parity_target_sticker]).toBe(caseCode);
    keys.add(buildCaseKey(row, settings));
    const saved = { ...row, parity_target_sticker: null, parse_text: row.target_b[1] + " Parity" };
    expect(getSolveCommStats({ comm_stats: [saved], recordingContext: { settings } })).toEqual(rows);
  }
  expect(keys.size).toBe(library.length);
});

it("corrects a stale target using the recorded settings without changing the backup", () => {
  const saved = Object.freeze({
    phase: "parity", alg: reported, raw_comm: ["UF", "UR", "UFR", "UBR"],
    parity_target_sticker: "UFR", parse_text: "B Parity", target_b: "CB", exec_time: 4.8,
  });
  const solve = { comm_stats: Object.freeze([saved]) };
  const rows = getSolveCommStats(solve);
  expect(rows[0]).toEqual({ ...saved, parity_target_sticker: "RBU", parse_text: "N Parity" });
  expect(getSolveCommStats(solve)).toBe(rows);
  const withSettings = (overrides) => getSolveCommStats({
    ...solve, recordingContext: { settings: { ...settings, ...overrides } },
  })[0];
  const custom = JSON.stringify({ ...DEFAULT_LETTER_PAIRS, RBU: "Z" });
  expect(withSettings({ LETTER_PAIRS_DICT: custom }).parse_text).toBe("Z Parity");
  expect(withSettings({ PARSE_TO_LETTER_PAIR: false }).parse_text).toBe("RBU Parity");
  expect(solve.comm_stats[0].parse_text).toBe("B Parity");
});

it("leaves unsupported or conflicting historical evidence alone", () => {
  const [row] = parse(reported, scrambled);
  for (const change of [{ alg: "U R" }, { alg: "?" }, { raw_comm: null },
    { raw_comm: ["UF", "UR", "UFR", "UBL"] }]) {
    const saved = { ...row, parse_text: "B Parity", ...change };
    expect(getSolveCommStats({ comm_stats: [saved] })[0]).toBe(saved);
  }
});
