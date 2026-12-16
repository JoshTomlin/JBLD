Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
require("cubing/dist/bundle-global/cubing.bundle-global.js");
jest.mock("cubing/alg", () => global.cubing.alg);
jest.mock("cubing/kpuzzle", () => global.cubing.kpuzzle);
jest.mock("cubing/puzzles", () => global.cubing.puzzles);

const { captureMove, finishRecording, replayFacelets } = require("./recording");
const { buildLocalSolveResult } = require("./localSolveParser");

const attempt = {
  startedAt: 10000, settings: { CUBE_OREINTATION: "white-green" }, id: "attempt-1",
  sessionId: "original", practiceType: null, plannedScramble: "F R", firstSolveIndex: 2, gan: true,
};
const moves = ["F", "R", "R'", "F'"];
const times = [8000, 9000, 13000, 13100];
const events = moves.map((move, i) => captureMove(move, { serial: (254 + i) % 256 }, times[i], i).event);

it("checks the GAN facelet order for a nontrivial scramble and wraps serials", () => {
  const facelets = "UUFUUFLLFUUURRRRRRFFRFFDFFDRRBDDBDDBLLDLLDLLDLBBUBBUBB";
  expect(replayFacelets(["F", "R"])).toBe(facelets);
  const setting = finishRecording({
    ...attempt, startState: { facelets, serial: 255, index: 2 },
    endState: { facelets: replayFacelets([]), serial: 1, index: 4 },
  }, moves, times, events, 13150);
  expect(setting.RECORDING.warnings).toEqual([]);
  expect(setting).toMatchObject({ TIME_SOLVE: "3.10", SOLVE: "R' F'", LOCAL_SESSION_ID: "original", MEMO: "3" });
  expect(setting.RECORDING).toMatchObject({ timingSource: "last-cube-turn", timedMoves: 2, longestGap: 0.1 });
});

it("retains original half turns and both clocks, including missed notifications", () => {
  const turn = captureMove("R2", { serial: 6, cubeTimestamp: 777, localTimestamp: null }, 13000, 2);
  expect(turn.turns).toEqual(["R", "R"]);
  expect(turn.event).toMatchObject({ turnCount: 2, startIndex: 2, cubeTimestamp: 777, recovered: true });
  const setting = finishRecording({ ...attempt, startState: { facelets: replayFacelets([]), serial: 255, index: 2 } },
    ["F", "R", ...turn.turns], [8000, 9000, 13000, 13000], [...events.slice(0, 2), turn.event], 13150);
  expect(setting.RECORDING.warnings.join(" ")).toMatch(/gap.*recovered.*disagrees/);
});

it("checks the finish against the measured start without repeating a prior mismatch", () => {
  const startState = { facelets: replayFacelets(["B", "F", "R"]), serial: 255, index: 2 };
  const endState = { facelets: replayFacelets(["B"]), serial: 1, index: 4 };
  const result = finishRecording({ ...attempt, startState, endState }, moves, times, events, 13150);
  expect(result.RECORDING.warnings).toEqual(["The start cube state disagrees with the recorded turns."]);
  const wrongFinish = { ...endState, facelets: replayFacelets([]) };
  const changed = finishRecording({ ...attempt, startState, endState: wrongFinish }, moves, times, events, 13150);
  expect(changed.RECORDING.warnings.join(" ")).toMatch(/finish cube state disagrees/);
});

it("keeps a recovered scramble event without questioning the solve timing", () => {
  const recovered = [{ ...events[0], recovered: true }, ...events.slice(1)];
  const result = finishRecording(attempt, moves, times, recovered, 13150);
  expect(result.RECORDING.events[0].recovered).toBe(true);
  expect(result.RECORDING.warnings).toEqual([]);
});

it("preserves null timestamp positions and a DNF in both exported titles", () => {
  const setting = finishRecording(attempt, [...moves, "U"], [...times.slice(0, 3), null, 13300], events, 13400);
  expect(JSON.parse(setting.SOLVE_TIME_MOVES)).toEqual([0, null, 0.3]);
  const result = buildLocalSolveResult(setting, (time) => time.toFixed(2));
  expect(result.moveTimeline.map((move) => move.time_offset)).toEqual([0, null, 0.3]);
  expect(result.stats.timedMoves).toBe(2);
  expect(result.txt).toMatch(/^DNF/);
  expect(new URL(result.cubedb).searchParams.get("title")).toBe(result.txt.split("\n")[0]);
});

it("leaves both splits unknown when the first turn has no timestamp", () => {
  const setting = finishRecording(attempt, moves, [8000, 9000, null, 13100], events, 13150);
  expect(setting.MEMO).toBeNull();
  expect(setting.RECORDING.warnings.join(" ")).toMatch(/no timestamp/);
  const result = buildLocalSolveResult(setting, (time) => time.toFixed(2));
  expect(result.txt.split("\n")[0]).toBe("3.10");
  expect(result.fluidness).toBeNull();
});

it("keeps the manual timer and planned scramble without inventing splits", () => {
  const setting = finishRecording({ ...attempt, gan: false, firstSolveIndex: 0 }, [], [], [], 20540);
  expect(setting).toMatchObject({ SCRAMBLE: "F R", SOLVE: "", MEMO: null, TIME_SOLVE: "10.54" });
  expect(setting.RECORDING.recordedScramble).toBe("");
});
