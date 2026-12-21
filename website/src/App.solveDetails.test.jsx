jest.mock("./serviceWorkerRegistration", () => ({
  getAppUpdate: jest.fn(),
}));
jest.mock("./utils/recoveryArchive", () => ({ createRecoveryArchive: jest.fn() }));

jest.mock("./utils/bldParser", () => ({
  buildSolveAnalysis: jest.fn(),
}));

jest.mock("./utils/localSolveParser", () => ({
  buildLocalSolveResult: jest.fn(),
}));

jest.mock("./utils/localCommParser", () => ({
  ...jest.requireActual("./utils/localCommParser"),
  buildLocalCommAnalysis: jest.fn(() => ({ commStats: [] })),
  normalizeForOrientation: jest.fn((_scramble, solve) => {
    const tokens = String(solve || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    return { commSolveTokens: tokens, solveTokens: tokens, useSmartCubeSlicePairs: false, rotationPrefix: "" };
  }),
}));

jest.mock("./utils/solveRecommender", () => ({
  ...jest.requireActual("./utils/solveRecommender"),
  buildRecommendedSolve: jest.fn(),
}));

jest.mock("./utils/localDatabase", () => ({
  ...jest.requireActual("./utils/localDatabase"),
  bootstrapLegacyStorageIntoDatabase: jest.fn(),
  bootstrapFallbackAlgLibrary: jest.fn(() => Promise.resolve()),
  bootstrapPracticeStorageIntoDatabase: jest.fn(),
  getAlgLibraryEntries: jest.fn(),
  getBackupAlgLibraryEntries: jest.fn(),
  restoreBackupToDatabase: jest.fn(() => Promise.resolve()),
  persistSessionChangesToDatabase: jest.fn(() => Promise.resolve()),
  persistPracticeSolvesToDatabase: jest.fn(() => Promise.resolve()),
  updateAlgLibraryEntry: jest.fn(),
}));

jest.mock("gan-web-bluetooth", () => ({
  connectGanCube: jest.fn(),
}));

jest.mock("cubing/alg", () => ({
  Alg: jest.fn().mockImplementation((algText) => ({ algText })),
  Move: class MockMove {
    constructor(move) {
      this.move = move;
    }
  },
}));

jest.mock("cubing/kpuzzle", () => ({
  KPuzzle: class MockKPuzzle {
    constructor() {
      this.state = {
        EDGES: { permutation: Array.from({ length: 12 }, (_, index) => index), orientation: Array(12).fill(0) },
        CORNERS: { permutation: Array.from({ length: 8 }, (_, index) => index), orientation: Array(8).fill(0) },
        CENTERS: { permutation: Array.from({ length: 6 }, (_, index) => index), orientation: Array(6).fill(0) },
      };
    }

    applyMove() {}
  },
}));

jest.mock("cubing/puzzles", () => ({
  experimentalCube3x3x3KPuzzle: {},
}));

jest.mock("cubing/notation", () => ({
  countMoves: jest.fn(() => 0),
}));

import App from "./App";
import { buildLocalSolveResult } from "./utils/localSolveParser";
import { buildSolveReplay } from "./utils/solveReplay";
import { connectGanCube } from "gan-web-bluetooth";
import { Subject } from "rxjs";
import { getAppUpdate } from "./serviceWorkerRegistration";
import { createRecoveryArchive } from "./utils/recoveryArchive";
import { normalizeForOrientation } from "./utils/localCommParser";
import { buildRecommendedSolve } from "./utils/solveRecommender";
import {
  bootstrapLegacyStorageIntoDatabase,
  bootstrapFallbackAlgLibrary,
  bootstrapPracticeStorageIntoDatabase,
  getAlgLibraryEntries,
  getBackupAlgLibraryEntries,
  restoreBackupToDatabase,
  persistSessionChangesToDatabase,
  persistPracticeSolvesToDatabase,
  updateAlgLibraryEntry,
} from "./utils/localDatabase";
import { renderToStaticMarkup } from "react-dom/server";
import { fireEvent, render, waitFor, within } from "@testing-library/react";

// jsdom implements the dialog element, but omits the native modal methods.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterAll(() => {
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
});

describe("GAN cube connection", () => {
  const solvedFacelets = {
    type: "FACELETS", serial: 0,
    facelets: "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB",
  };
  let app;
  let cube;
  let bluetooth;

  beforeEach(() => {
    localStorage.clear();
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    bluetooth = Object.getOwnPropertyDescriptor(navigator, "bluetooth");
    Object.defineProperty(navigator, "bluetooth", { configurable: true, value: { requestDevice: jest.fn() } });
    app = new App();
    app.setState = (patch, callback) => {
      app.state = { ...app.state, ...(typeof patch === "function" ? patch(app.state) : patch) };
      if (callback) callback();
    };
    cube = {
      device: { id: "cube-1", name: "GAN-test" }, deviceName: "GAN-test", deviceMAC: "AA:BB:CC:DD:EE:FF",
      events$: new Subject(), sendCubeCommand: jest.fn().mockResolvedValue(undefined),
      disconnect: jest.fn().mockResolvedValue(undefined),
    };
    connectGanCube.mockReset().mockResolvedValue(cube);
  });

  afterEach(() => {
    if (bluetooth) Object.defineProperty(navigator, "bluetooth", bluetooth);
    else delete navigator.bluetooth;
    jest.useRealTimers();
  });

  it("waits for the cube state, then records the very first turn", async () => {
    const requestSent = new Promise((resolve) => {
      cube.sendCubeCommand.mockImplementationOnce(async () => resolve());
    });
    const connecting = app.connectGanCubeDirect();
    app.connectGanCubeDirect();
    await requestSent;
    expect(cube.sendCubeCommand).toHaveBeenCalledWith({ type: "REQUEST_FACELETS" });
    expect(connectGanCube).toHaveBeenCalledTimes(1);
    expect(app.state.solve_status).toBe("Connecting...");
    expect(app.state.gan).toBeFalsy();
    cube.events$.next(solvedFacelets);
    await connecting;
    expect(app.state.solve_status).toBe("Ready for scrambling");
    expect(app.state.gan).toBe(true);
    cube.events$.next({ type: "MOVE", move: "R" });
    expect(app.state.cube_moves).toEqual(["R"]);
    expect(app.state.solve_status).toBe("Scrambling");
    cube.events$.next({ type: "DISCONNECT" });
    expect(app.state.gan).toBeFalsy();
    expect(app.state.solve_status).toBe("Connect Cube");
  });

  it("switches the centre header action from connect to reset without disconnecting", async () => {
    const view = render(app.desktop_layout());
    const actions = () => Array.from(view.container.querySelectorAll(".header_actions button"),
      (button) => button.getAttribute("aria-label"));
    expect(actions()).toEqual(["Look up comms", "Connect cube", "Open settings"]);
    const ready = new Promise((resolve) => cube.sendCubeCommand.mockImplementationOnce(async () => resolve()));
    fireEvent.click(view.getByRole("button", { name: "Connect cube" }));
    await ready;
    view.rerender(app.desktop_layout());
    expect(view.getByRole("button", { name: "Connecting cube" }).disabled).toBe(true);
    cube.events$.next(solvedFacelets);
    cube.events$.next({ type: "MOVE", move: "R" });
    view.rerender(app.desktop_layout());
    expect(actions()).toEqual(["Look up comms", "Reset cube", "Open settings"]);
    expect(app.state.cube_moves).toEqual(["R"]);
    fireEvent.click(view.getByRole("button", { name: "Reset cube" }));
    expect(app.state.cube_moves).toEqual([]);
    expect(app.state.cube_moves_time).toEqual([]);
    expect(app.state.solve_status).toBe("Ready for scrambling");
    expect(cube.disconnect).not.toHaveBeenCalled();
    expect(app.state.timeStart).toBeNull();
    cube.events$.next({ type: "MOVE", move: "U" });
    expect(app.state.cube_moves).toEqual(["U"]);
    cube.events$.next({ type: "DISCONNECT" });
    view.rerender(app.desktop_layout());
    expect(actions()[1]).toBe("Connect cube");
  });

  it("keeps the header from clearing turns while timing and waiting for the final move", async () => {
    jest.useFakeTimers();
    app.setSmartCubeConnection({ connected: true, cube });
    app.newMovesNotation("R");
    app.handle_onStart_timer(Date.now());
    const view = render(app.desktop_layout());
    const reset = () => view.getByRole("button", { name: "Reset cube" });
    expect(reset().disabled).toBe(true);
    fireEvent.click(reset());
    expect(app.state.cube_moves).toEqual(["R"]);
    app.handle_onStop_timer(Date.now());
    expect(reset().disabled).toBe(true);
    jest.advanceTimersByTime(401);
    await Promise.resolve();
    view.rerender(app.desktop_layout());
    expect(reset().disabled).toBe(false);
  });

  it("discards an unresponsive cube's cached address and permits a fresh connection", async () => {
    jest.useFakeTimers();
    const key = app.getGanMacStorageKey(cube.device);
    localStorage.setItem(key, cube.deviceMAC);
    connectGanCube.mockImplementationOnce(async (getMac) => {
      expect(await getMac(cube.device, false)).toBe(cube.deviceMAC);
      return cube;
    });
    let requested;
    const requestSent = new Promise((resolve) => { requested = resolve; });
    cube.sendCubeCommand.mockImplementationOnce(async () => requested());
    const connecting = app.connectGanCubeDirect();
    await requestSent;
    jest.advanceTimersByTime(60000);
    await connecting;
    expect(cube.disconnect).toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBeNull();
    expect(app.state.solve_status).toBe("Connect Cube");
    expect(app.state.connectionNotice).toBeTruthy();
    cube.sendCubeCommand.mockImplementationOnce(async () => cube.events$.next(solvedFacelets));
    await app.connectGanCubeDirect();
    expect(app.state.gan).toBe(true);
    expect(app.getCachedGanMac(cube.device)).toBe(cube.deviceMAC);
  });

  it("reopens the chooser after cancellation and accepts an immediate state response", async () => {
    connectGanCube.mockRejectedValueOnce(new DOMException("User cancelled the chooser.", "NotFoundError"));
    await app.connectGanCubeDirect();
    expect(app.state.solve_status).toBe("Connect Cube");
    expect(app.state.cube).toBeFalsy();
    cube.sendCubeCommand.mockImplementationOnce(async () => cube.events$.next(solvedFacelets));
    await app.connectGanCubeDirect();
    expect(connectGanCube).toHaveBeenCalledTimes(2);
    expect(cube.sendCubeCommand).toHaveBeenCalledWith({ type: "REQUEST_FACELETS" });
    expect(app.state.solve_status).toBe("Ready for scrambling");
  });

  it.each(["solve", "practice", "drill", "history", "settings"])("offers an unfiltered retry from %s after the picker closes empty", async (screen) => {
    const inSettings = screen === "settings";
    app.setState(inSettings ? { showSettings: true } : { activeView: screen });
    const view = render(app.desktop_layout());
    const controls = () => inSettings ? within(view.getByRole("dialog", { name: "Settings" })) : view;
    const scanAll = { name: "Scan all devices" };
    expect(controls().queryByRole("button", scanAll)).toBeNull();

    connectGanCube.mockRejectedValueOnce(new DOMException("User cancelled the chooser.", "NotFoundError"));
    fireEvent.click(controls().getByRole("button", { name: inSettings ? "Connect" : "Connect cube" }));
    expect(connectGanCube).toHaveBeenCalledTimes(1);
    expect(connectGanCube.mock.calls[0][1] || false).toBe(false);
    await waitFor(() => expect(app.state.solve_status).toBe("Connect Cube"));
    view.rerender(app.desktop_layout());

    cube.sendCubeCommand.mockImplementationOnce(async () => cube.events$.next(solvedFacelets));
    fireEvent.click(controls().getByRole("button", scanAll));
    expect(connectGanCube).toHaveBeenLastCalledWith(expect.any(Function), true);
    await waitFor(() => expect(app.state.solve_status).toBe("Ready for scrambling"));
    view.rerender(app.desktop_layout());
    expect(controls().queryByRole("button", scanAll)).toBeNull();
  });

  it("allows cancelling the manual address dialog and retrying with a hyphenated address", async () => {
    connectGanCube.mockImplementation(async (getMac) => {
      const mac = await getMac(cube.device, true);
      if (!mac) throw new DOMException("Address entry cancelled", "AbortError");
      cube.deviceMAC = mac;
      return cube;
    });
    const cancelled = app.connectGanCubeDirect();
    const view = render(app.desktop_layout());
    const addressDialog = () => within(view.getByRole("dialog", { name: "Cube Bluetooth address" }));
    fireEvent.click(addressDialog().getByRole("button", { name: /close/i }));
    await cancelled;
    expect(app.state.solve_status).toBe("Connect Cube");
    expect(app.getCachedGanMac(cube.device)).toBeNull();

    cube.sendCubeCommand.mockImplementationOnce(async () => cube.events$.next(solvedFacelets));
    const connecting = app.connectGanCubeDirect();
    view.rerender(app.desktop_layout());
    fireEvent.change(addressDialog().getByLabelText("Bluetooth address"), { target: { value: "de-ad-be-ef-10-12" } });
    view.rerender(app.desktop_layout());
    fireEvent.click(addressDialog().getByRole("button", { name: "Connect", exact: true }));
    await connecting;
    expect(app.getCachedGanMac(cube.device)).toBe("DE:AD:BE:EF:10:12");
    expect(app.state.gan).toBe(true);
  });

  it("can pair and record a move even when settings cannot be saved", async () => {
    const write = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage quota exceeded", "QuotaExceededError");
    });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      cube.sendCubeCommand.mockImplementationOnce(async () => cube.events$.next(solvedFacelets));
      await app.connectGanCubeDirect();
      expect(app.state.solve_status).toBe("Ready for scrambling");
      cube.events$.next({ type: "MOVE", move: "F" });
      expect(app.state.cube_moves).toEqual(["F"]);
    } finally {
      write.mockRestore();
      warn.mockRestore();
    }
  });
});

describe("solve details view data", () => {
  beforeEach(() => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    normalizeForOrientation.mockImplementation((_scramble, solve) => {
      const tokens = String(solve || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      return { commSolveTokens: tokens, solveTokens: tokens, useSmartCubeSlicePairs: false, rotationPrefix: "" };
    });
  });

  it("normalizes legacy alg arrays before reconstruction rows render", () => {
    const app = new App();
    const solve = {
      date: Date.now(),
      time_solve: 175.65,
      memo_time: 67,
      exe_time: 108.65,
      comm_stats: [
        {
          comm_index: 1,
          phase: "corner",
          parse_text: "BP rotation",
          alg: ["R R U U'", { edge: false, corner: true, parity: false }],
          alg_length: 4,
          move_start_index: 1,
          move_end_index: 4,
        },
      ],
    };

    const details = app.getSolveDetailsViewData(solve, [solve]);

    expect(details.cornerRows).toHaveLength(1);
    expect(app.compactRepeatedTurns(details.cornerRows[0].alg)).toBe("R2");
  });

  it("converts smart-cube opposite face pairs into slice moves for display", () => {
    const app = new App();

    expect(app.compactRepeatedTurns("U2 L R' U2 R L'")).toBe("U2 M' B2 M");
    expect(app.compactRepeatedTurns("L M' R'")).toBe("M2");
    expect(app.compactRepeatedTurns("L' M R")).toBe("M2");
  });

  it("steps through the same simplified comms as Solve details and keeps the DNF tail", () => {
    const app = new App();
    const solve = {
      date: Date.now(), scramble: "F B", cube_orientation: "white-green", DNF: true,
      solve: "U U L R' U U R L' D' U B F' R R F F' L'",
      comm_stats: [
        { phase: "edge", parse_text: "AB", alg: "U U L R' U U R L'", move_start_index: 1, move_end_index: 8 },
        { phase: "edge", parse_text: "CD", alg: "E", implicit_rotation: "y", move_start_index: 9, move_end_index: 10 },
        { phase: "unknown", parse_text: "?", alg: "B F'", move_start_index: 11, move_end_index: 12 },
        { phase: "corner", parse_text: "EF", alg: ["R R F F'", { corner: true }], move_start_index: 13, move_end_index: 16 },
      ],
    };
    const { reconstructionRows } = app.getSolveDetailsViewData(solve, [solve]);
    const { moves, segments } = buildSolveReplay(solve, { rows: reconstructionRows });
    expect(reconstructionRows.map((row) => row.displayAlg)).toEqual(["U2 M' B2 M", "E y", "S", "R2"]);
    expect(moves).toEqual(["U2", "M'", "B2", "M", "E", "y", "S", "R2", "L'"]);
    expect(segments.map(({ start, end }) => [start, end])).toEqual([[0, 4], [4, 6], [6, 7], [7, 8], [8, 9]]);
  });

  it("recognises saved alternates in both library recents and Details without rewarding unrelated moves", async () => {
    const app = new App();
    const entry = { piece_type: "corner", case_code: "AB", alg: "F U", alternate_algs: ["R U2"] };
    app.state.solveDetailsLibraryByCase = { "corner:AB": entry };
    const rows = ["F U", "R U U", "L U", ""].map((alg) => ({ phase: "corner", parse_text: "AB", alg }));
    expect(rows.map(app.getSolveDetailsCommStatus)).toEqual(["match", "alternate", "mismatch", "mismatch"]);
    const lookup = jest.spyOn(require("./utils/localDatabase"), "getAlgLibraryEntriesForCases").mockResolvedValue([entry]);
    try {
      const recent = await app.buildRecentAlgLibraryMatches([{ id: "s", comm_stats: rows }]);
      expect(recent.map((r) => r.status)).toEqual(["match", "match", "review", "review"]);
      expect(recent.map((r) => r.alternate)).toEqual([false, true, false, false]);
    } finally {
      lookup.mockRestore();
    }
  });

  it("uses the current library in Details and Replay, retimes split comms and keeps a DNF tail", () => {
    const app = new App();
    const dk = "l' U L U' M U L' U' M' l";
    const os = "U' r' R U R' E' R U' R' E r U";
    const raw = "R' F L F' L' R U L' U' L R' R U' L' R B R' F B' D B' D' F' B L U D";
    const solve = {
      date: Date.now(), scramble: "U R", cube_orientation: "white-green", DNF: true,
      move_timeline: raw.split(" ").map((notation, index) => ({ notation, time_offset: index / 10 })),
      comm_stats: [
        { phase: "edge", parse_text: "DK", alg: "R' F L F' M F L' F' L", move_start_index: 1, move_end_index: 10 },
        { phase: "edge", parse_text: "OS", alg: "R' R U' M U R' E' R U' R' E L F", move_start_index: 11, move_end_index: 26 },
        { phase: "unknown", parse_text: "?", alg: "D", move_start_index: 27, move_end_index: 27 },
      ],
    };
    app.state.solveDetailsLibraryByCase = {
      "edge:DK": { piece_type: "edge", alg: dk },
      "edge:OS": { piece_type: "edge", alg: os },
    };
    const rows = app.getSolveDetailsViewData(solve, [solve]).reconstructionRows;
    expect(rows.map((row) => row.displayAlg)).toEqual([dk, os, "D"]);
    expect(rows.slice(0, 2).map((row) => row.libraryStatus)).toEqual(["match", "match"]);
    expect(rows[0].execDuration).toBeCloseTo(1.1);
    expect(rows[1].recogDuration).toBeCloseTo(0.1);
    expect(rows[1].execDuration).toBeCloseTo(1.3);
    expect(buildSolveReplay(solve, { rows }).moves.join(" ")).toBe(dk + " " + os + " D");

    app.state.solveDetailsLibraryByCase["edge:OS"] = { piece_type: "edge", alg: "F R F'", alternate_algs: [os] };
    expect(app.getSolveDetailsViewData(solve, [solve]).edgeRows[1].libraryStatus).toBe("alternate");
    app.state.solveDetailsLibraryByCase["edge:OS"] = { piece_type: "edge", alg: "F R F'" };
    const edited = app.getSolveDetailsViewData(solve, [solve]).edgeRows[1];
    expect(edited.displayAlg).toBe("U' M U R' E' R U' R' E L F x");
    expect(edited.libraryStatus).toBe("mismatch");
    expect(solve.comm_stats[1].move_start_index).toBe(11);
  });

  it.each(["", "R' R "])("keeps FR in the solver's frame after QB with a trailing %s", (pair) => {
    const app = new App();
    const solve = {
      scramble: "F B", cube_orientation: "white-green",
      solve: "B F' L D' R L' F F R' L D' L' B' F R' U' R U L' R B' R' B L " + pair + "D U' F U F' D' U L U' L'",
      comm_stats: [
        { phase: "edge", parse_text: "OJ", alg: "S U L' E' L L E L' U' S'", move_start_index: 1, move_end_index: 14 },
        { phase: "edge", parse_text: "QB", alg: "R' U' R U M U' R' U L", move_start_index: 15, move_end_index: 24 },
        { phase: "edge", parse_text: "FR", alg: pair + "E' L U L' E L U' L'", move_start_index: 25, move_end_index: pair ? 36 : 34 },
      ],
    };
    app.state.solveDetailsLibraryByCase = {
      "edge:QB": { piece_type: "edge", alg: "R' U' R U M U' R' U M' R" },
    };
    const { reconstructionRows } = app.getSolveDetailsViewData(solve, [solve]);
    expect(reconstructionRows[1]).toMatchObject({ displayAlg: "R' U' R U M U' R' U r", libraryStatus: "match" });
    const replay = buildSolveReplay(solve, { rows: reconstructionRows });
    expect(replay.segments[2].start).toBe(18);
    expect(replay.moves.slice(17, 20)).toEqual(["r", "E'", "L"]);
    expect(solve.comm_stats[1].alg).toBe("R' U' R U M U' R' U L");
  });

  it("keeps opposite outer turns in a corner comm in the sensor frame", () => {
    const app = new App();
    expect(app.formatReconstructionAlg({ phase: "corner", alg: "D U' R D R' U U R D' R' U' D'" }))
      .toBe("D U' R D R' U2 R D' R' U' D'");
  });

  it("preserves explicit wide moves instead of leaking rotations across later slice moves", () => {
    const app = new App();

    expect(app.compactRepeatedTurns("r U R' U' M U R U' R'")).toBe("r U R' U' M U R U' R'");
  });

  it("formats recent library algs with doubles and edge-only slice conversion", () => {
    const app = new App();

    expect(app.formatAlgLibraryAlg("R R U U'", "corner")).toBe("R2");
    expect(app.formatAlgLibraryAlg("U2 L R' U2 R L'", "edge")).toBe("U2 M' B2 M");
    expect(app.formatAlgLibraryAlg("L R' R R", "corner")).toBe("L R");
  });

  it("appends implicit parser rotations to displayed reconstruction algs", () => {
    const app = new App();

    expect(
      app.formatReconstructionAlg({
        alg: "L F R' F' M F R F' R'",
        implicit_rotation: "x",
        phase: "edge",
      })
    ).toBe("L F R' F' M F R F' R' x");
  });

  it("saves CubeDB links with the recorded cube scramble", () => {
    const app = new App();
    const recordedScramble = "U R F";
    const plannedScramble = "L D B";
    const serverLink = `https://www.cubedb.net/?puzzle=3&scramble=${encodeURIComponent(
      plannedScramble
    )}&alg=R+U`;

    const solve = app.buildSolveRecord(
      { txt: "2.00(0.50,1.50)", cubedb: serverLink, commStats: [], moveTimeline: [] },
      {
        TIME_SOLVE: "2",
        MEMO: "0.5",
        SCRAMBLE: recordedScramble,
        SOLVE: "R U",
        CUBE_OREINTATION: "white-green",
      }
    );

    expect(new URL(solve.link).searchParams.get("scramble")).toBe(recordedScramble);
    expect(new URL(solve.link).searchParams.get("alg")).toBe("R U");
  });

  it("adds the cube orientation to CubeDB while keeping physical moves aligned", () => {
    const app = new App();
    const link = app.withRecordedScrambleInCubedb(
      "https://www.cubedb.net/?puzzle=3&scramble=L+D+B&alg=R+U",
      "U R F",
      "U R",
      "yellow-green"
    );

    expect(new URL(link).searchParams.get("alg")).toBe("z2\nD L");
  });

  it("shows saved CubeDB links with the stored recorded scramble", () => {
    const app = new App();
    const solve = {
      date: Date.now(),
      time_solve: 2,
      memo_time: 0.5,
      exe_time: 1.5,
      scramble: "U R F",
      link: "https://www.cubedb.net/?puzzle=3&scramble=L+D+B&alg=R+U",
      solve: "",
      comm_stats: [],
    };

    const details = app.getSolveDetailsViewData(solve, [solve]);

    expect(new URL(details.link).searchParams.get("scramble")).toBe("U R F");
    expect(new URL(details.link).searchParams.get("alg")).toBe("R U");
  });

  it("uses parser success to mark saved DNFs and update accuracy", () => {
    const app = new App();
    const solve = app.buildSolveRecord(
      {
        txt: "12.00(3.00,9.00)",
        success: false,
        cubedb: "https://www.cubedb.net/?puzzle=3&scramble=U&alg=R",
        commStats: [],
        moveTimeline: [],
      },
      {
        TIME_SOLVE: "12",
        MEMO: "3",
        SCRAMBLE: "U",
        SOLVE: "R",
      }
    );

    expect(solve.DNF).toBe(true);
    expect(app.getSessionSummary({ solves: [solve] }).successText).toBe("0/1");
  });

  it("shows elapsed time for the displayed rows, including the transition into corners and parity", () => {
    const app = new App();
    app.state.selectedSolveDetails = {
      id: "phase-times",
      time_solve: 124.11,
      memo_time: 44.54,
      exe_time: 79.57,
      comm_stats: [
        { phase: "edge", parse_text: "AU", alg: "U M", alg_length: 2 },
        { phase: "unknown", parse_text: "?", alg: "R U", alg_length: 2 },
        { phase: "corner", parse_text: "BP", alg: "R D", alg_length: 2 },
        { phase: "parity", parse_text: "K", alg: "F U", alg_length: 2 },
      ],
      move_timeline: [0, 15.13, 17.34, 18.69, 27.79, 74.56, 76.2, 79.57]
        .map((time_offset) => ({ time_offset })),
    };
    app.state.showLastSolveDetails = true;
    const view = render(app.desktop_layout());
    const dialog = view.getByRole("dialog", { name: "Solve details" });
    const titles = dialog.querySelectorAll(".reconstruction_phase .reconstruction_phase_title");
    expect(Array.from(titles, (title) => title.textContent)).toEqual(["Edges (18.69)", "Corners (1:00.88)"]);
  });

  it("keeps genuine zero phase times and omits totals with missing timing", () => {
    const app = new App();
    app.state.selectedSolveDetails = {
      id: "partial-times",
      comm_stats: [
        { phase: "edge", parse_text: "AU", alg: "U", alg_length: 1 },
        { phase: "corner", parse_text: "BP", alg: "R D", alg_length: 2 },
      ],
      move_timeline: [{ time_offset: 0 }, { time_offset: null }, { time_offset: 2.3 }],
    };
    app.state.showLastSolveDetails = true;
    const view = render(app.desktop_layout());
    const dialog = view.getByRole("dialog", { name: "Solve details" });
    const titles = dialog.querySelectorAll(".reconstruction_phase .reconstruction_phase_title");
    expect(Array.from(titles, (title) => title.textContent)).toEqual(["Edges (0.00)", "Corners"]);
  });

  it("calculates recognition and exec times for each reconstruction row", () => {
    const app = new App();
    const solve = {
      date: Date.now(),
      time_solve: 10,
      memo_time: 2,
      exe_time: 8,
      comm_stats: [
        {
          comm_index: 1,
          phase: "edge",
          parse_text: "AU",
          alg: "U2 M U2 M'",
          alg_length: 4,
          move_start_index: 2,
          move_end_index: 5,
        },
        {
          comm_index: 2,
          phase: "edge",
          parse_text: "BP",
          alg: "R U R'",
          alg_length: 3,
          move_start_index: 7,
          move_end_index: 9,
        },
      ],
      move_timeline: [
        { time_offset: 0 },
        { time_offset: 1.2 },
        { time_offset: 1.7 },
        { time_offset: 2.4 },
        { time_offset: 3.5 },
        { time_offset: 4.1 },
        { time_offset: 5.3 },
        { time_offset: 5.8 },
        { time_offset: 6.4 },
      ],
    };

    const details = app.getSolveDetailsViewData(solve, [solve]);

    expect(details.edgeRows[0].recogDuration).toBe(1.2);
    expect(details.edgeRows[0].execDuration).toBe(2.3);
    expect(details.edgeRows[1].recogDuration).toBeCloseTo(1.8);
    expect(details.edgeRows[1].execDuration).toBeCloseTo(1.1);
    expect(app.formatReconstructionLine(details.edgeRows[0])).toBe("U2 M U2 M' (AU)");
    expect(app.formatCommTimingPair(details.edgeRows[0])).toBe("3.5");
  });

  it("keeps unparsed DNF move tails inside the active reconstruction phase", () => {
    const app = new App();
    const solve = {
      date: Date.now(),
      time_solve: 10,
      memo_time: 2,
      exe_time: 8,
      DNF: true,
      comm_stats: [
        {
          comm_index: 1,
          phase: "unknown",
          piece_type: "unknown",
          parse_text: "?",
          alg: "R U R' U' F",
          alg_length: 5,
          move_start_index: 1,
          move_end_index: 5,
        },
      ],
      move_timeline: [
        { time_offset: 0 },
        { time_offset: 0.5 },
        { time_offset: 1.1 },
        { time_offset: 1.8 },
        { time_offset: 2.6 },
      ],
    };

    const details = app.getSolveDetailsViewData(solve, [solve]);

    expect(details.edgeRows).toHaveLength(1);
    expect(details.cornerRows).toHaveLength(0);
    expect(details.edgeRows[0].displayPhase).toBe("edge");
    expect(app.formatReconstructionLine(details.edgeRows[0])).toBe("R U R' U' F (?)");
    expect(app.formatCommTimingPair(details.edgeRows[0])).toBe("2.6");
  });

  it("keeps unknown rows in order before the next corner comm", () => {
    const app = new App();
    const solve = {
      date: Date.now(),
      time_solve: 10,
      memo_time: 2,
      exe_time: 8,
      comm_stats: [
        {
          comm_index: 1,
          phase: "edge",
          parse_text: "AU",
          alg: "U2 M U2 M'",
          alg_length: 4,
          move_start_index: 1,
          move_end_index: 4,
        },
        {
          comm_index: 2,
          phase: "unknown",
          piece_type: "unknown",
          parse_text: "?",
          alg: "R U",
          alg_length: 2,
          move_start_index: 5,
          move_end_index: 6,
        },
        {
          comm_index: 3,
          phase: "corner",
          parse_text: "BP",
          alg: "R D R'",
          alg_length: 3,
          move_start_index: 7,
          move_end_index: 9,
        },
      ],
      move_timeline: [],
    };

    const details = app.getSolveDetailsViewData(solve, [solve]);

    expect(details.edgeRows).toHaveLength(2);
    expect(details.cornerRows).toHaveLength(1);
    expect(details.edgeRows[1].phase).toBe("unknown");
    expect(details.edgeRows[1].displayPhase).toBe("edge");
    expect(app.formatReconstructionLine(details.edgeRows[1])).toBe("R U (?)");
  });

  it("formats comm lists with commas and hyphenated special cases", () => {
    const app = new App();
    const groups = app.groupCommBreakdown([
      { phase: "edge", parse_text: "AU" },
      { phase: "edge", parse_text: "DB flip" },
      { phase: "unknown", parse_text: "?" },
      { phase: "corner", parse_text: "PB rotation" },
      { phase: "parity", parse_text: "A Parity" },
    ]);

    expect(groups.edges.join(", ")).toBe("AU, BD-Flip, ?");
    expect(groups.corners.join(", ")).toBe("BP-Twist");
    expect(groups.parity.join(", ")).toBe("A-Parity");
  });

  it("normalizes twist and flip labels alphabetically for library lookups", () => {
    const app = new App();

    expect(app.formatSpecialCommText("SP rotation")).toBe("PS-Twist");
    expect(app.formatSpecialCommText("DB flip")).toBe("BD-Flip");
    expect(
      app.getSolveDetailsCommLookup({
        phase: "corner",
        special_type: "rotation",
        target_a: "S",
        target_b: "P",
      })
    ).toEqual({
      label: "PS-Twist",
      pieceType: "twist",
      caseCode: "PS",
    });
  });

  it("shows unknown comms as question marks in the last solve summary", () => {
    const app = new App();
    const solve = {
      time_solve: 20,
      memo_time: 5,
      exe_time: 15,
      comm_stats: [
        { phase: "edge", parse_text: "AU", move_start_index: 1, move_end_index: 4 },
        { phase: "unknown", parse_text: "?", move_start_index: 5, move_end_index: 6 },
        { phase: "corner", parse_text: "BP", move_start_index: 7, move_end_index: 10 },
      ],
      move_timeline: [],
    };

    const panel = app.getLastSolvePanelData(solve);

    expect(panel.lines[0].value).toBe("AU, ?");
    expect(panel.lines[1].value).toBe("BP");
  });

  it("starts the corner time, memo and replay at the missed first corner after V-Flip", () => {
    const app = new App();
    const solve = {
      date: Date.now(), time_solve: 89.28, memo_time: 32.21, exe_time: 57.07, DNF: true,
      scramble: "U", cube_orientation: "white-green",
      comm_stats: [
        { phase: "edge", special_type: "flip", parse_text: "V Flip", alg: "U R", move_start_index: 1, move_end_index: 2 },
        { phase: "unknown", parse_text: "?", alg: "R' D R U2 D' R U2", move_start_index: 3, move_end_index: 9 },
        { phase: "corner", parse_text: "KA", alg: "L D", move_start_index: 10, move_end_index: 11 },
        { phase: "corner", parse_text: "WH", alg: "R B", move_start_index: 12, move_end_index: 13 },
        { phase: "parity", parse_text: "R Parity", alg: "F U", move_start_index: 14, move_end_index: 15 },
      ],
      move_timeline: [0, 25.8, 31.8, 32, 32.1, 32.7, 33, 34, 35, 39, 40, 44, 45, 48, 57.07]
        .map((time_offset) => ({ time_offset })),
    };
    solve.solve = solve.comm_stats.map((comm) => comm.alg).join(" ");
    const panel = app.getLastSolvePanelData(solve);
    const details = app.getSolveDetailsViewData(solve, [solve]);
    expect(panel.lines.map(({ value }) => value)).toEqual(["V-Flip (25.8)", "?, KA, WH, R-Parity (31.3)"]);
    expect([details.edgeSummary, details.cornerSummary]).toEqual(panel.lines.map(({ value }) => value));
    expect(details.transitionSeconds).toBeCloseTo(6);
    expect(details.cornerRows[0]).toMatchObject({ phase: "unknown", displayPhase: "corner", label: "?" });
    expect(app.getSolveDetailsMemoLines(details).edges).toBe("V-Flip");
    expect(app.getSolveDetailsMemoLines(details).corners.split(", ")[0]).toBe("?");
    app.state.solveDetailsLibraryByCase = { "flip:V": { memo_word: "Custom flip" } };
    expect(app.getSolveDetailsMemoLines(details).edges).toBe("Custom flip");
    const replay = buildSolveReplay(solve, { rows: details.reconstructionRows });
    expect(replay.segments[1]).toMatchObject({ phase: "corner", label: "?" });
    expect(replay.segments[1].recogDuration).toBeCloseTo(6);
    expect(solve.comm_stats[1].displayPhase).toBeUndefined();
    expect(app.caseObservations(solve).some((row) => row.token === "?")).toBe(false);
  });

  it("keeps short edge corrections in the edge total and includes the last unrecognised tail", () => {
    const app = new App();
    const solve = {
      comm_stats: [
        { phase: "edge", parse_text: "AU", alg_length: 2 },
        { phase: "unknown", parse_text: "?", alg_length: 2 },
        { phase: "parity", parse_text: "R Parity", alg_length: 2 },
        { phase: "unknown", parse_text: "?", alg_length: 2 },
      ],
      move_timeline: [0, 3, 3.5, 4, 6, 9, 10, 11].map((time_offset) => ({ time_offset })),
    };
    const lines = () => app.getLastSolvePanelData(solve).lines.map((line) => line.value);
    expect(lines()).toEqual(["AU, ? (4)", "R-Parity, ? (7)"]);
    solve.move_timeline[1].time_offset = null;
    expect(lines()).toEqual(["AU, ?", "R-Parity, ? (7)"]);
  });

  it("opens details by tapping the last solve box on the solve page", () => {
    const app = new App();
    app.setState = (update) => {
      const nextState =
        typeof update === "function" ? update(app.state, app.props) : update;
      app.state = { ...app.state, ...nextState };
    };
    app.fetchSolveDetails = jest.fn(() => new Promise(() => {}));

    const solve = {
      id: "solve-1",
      txt_solve: "parsed solve text",
      time_solve: 42.83,
      memo_time: 17.1,
      exe_time: 25.73,
      comm_stats: [],
    };

    app.state.solves_stats = [solve];
    const view = render(app.desktop_layout());
    const lastSolve = view.getByRole("button", { name: /open last solve details/i });
    expect(lastSolve.textContent).not.toMatch(/view details|→/i);
    fireEvent.click(lastSolve);

    expect(app.state.showLastSolveDetails).toBe(true);
    expect(app.state.selectedSolveDetails).toEqual(solve);
    expect(app.state.parsed_solve_txt).toBe("parsed solve text");
    expect(app.state.loadingSolveDetails).toBe(true);
  });

  it("opens the saved scramble from the icon beside Replay", () => {
    const app = new App();
    app.setState = (patch) => Object.assign(app.state, patch);
    const solve = { id: "icons", scramble: "R U", solve: "U' R'", cube_orientation: "white-green" };
    app.setState({ selectedSolveDetails: solve, showLastSolveDetails: true });
    const view = render(app.desktop_layout());
    const actions = within(view.getByRole("dialog", { name: "Solve details" }));
    const scramble = actions.getByRole("button", { name: "Scramble" });
    expect(actions.getByRole("button", { name: "Replay" }).disabled).toBe(false);
    fireEvent.click(scramble);
    view.rerender(app.desktop_layout());
    const dialog = within(view.getByRole("dialog", { name: "Scramble" }));
    expect(dialog.getByText("R U")).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Copy scramble" })).toBeTruthy();
    expect(app.state.selectedSolveDetails).toBe(solve);
  });

  it("shows the recommended targets and recalculates when a cycle break changes", () => {
    const app = new App();
    app.setState = (update, callback) => {
      const nextState = typeof update === "function" ? update(app.state, app.props) : update;
      app.state = { ...app.state, ...nextState };
      if (callback) {
        callback();
      }
    };
    app.scheduleSolveRecommendation = jest.fn();
    const solve = { id: "solve-1", scramble: "R U" };
    app.state = {
      ...app.state,
      selectedSolveDetails: solve,
      showLastSolveDetails: true,
      solveRecommendation: {
        edgePairTargets: [[
          { letter: "A", sticker: "UR", isCycleBreak: true, cycleBreakIndex: 0,
            choices: [{ letter: "A", sticker: "UR" }, { letter: "B", sticker: "UB" }] },
          { letter: "K" },
        ]],
        cornerPairs: ["CD"],
        flips: [],
        twists: [],
        parity: null,
        cycleBreakDetails: { edges: [{ sticker: "UR" }] },
        notes: ["Cycle breaks: edges A."],
        solved: true,
      },
      solveRecommendationCycleBreakOverrides: {
        edges: ["UR", "UL"],
        corners: ["UBL"],
      },
    };

    const view = render(app.desktop_layout());
    const recommendation = within(view.getByText("Recommended Solve").parentElement);
    expect(recommendation.queryByText(/original settings|current settings|showing as solved/i)).toBeNull();
    expect(recommendation.queryByRole("checkbox")).toBeNull();
    expect(recommendation.getByText("K")).toBeTruthy();
    expect(recommendation.getByText("CD")).toBeTruthy();
    expect(recommendation.queryByText(/highlighted letters|cycle breaks:/i)).toBeNull();
    expect(recommendation.queryByText(/^(Flips|Twists|Parity)$/)).toBeNull();
    const cycleBreak = recommendation.getByRole("combobox", { name: /change edges cycle break/i });
    expect(cycleBreak.hasAttribute("title")).toBe(false);
    expect(cycleBreak.parentElement.querySelector('[aria-hidden="true"]').textContent).toBe("A");
    expect(Array.from(cycleBreak.options, (option) => option.value)).toEqual(["UR", "UB"]);
    cycleBreak.focus();
    app.state.solveRecommendationLoading = true;
    view.rerender(app.desktop_layout());
    expect(document.activeElement).toBe(cycleBreak);
    fireEvent.change(cycleBreak, { target: { value: "UB" } });

    expect(app.state.solveRecommendationCycleBreakOverrides).toEqual({
      edges: ["UB"],
      corners: ["UBL"],
    });
    expect(app.scheduleSolveRecommendation).toHaveBeenCalledWith(solve, {
      edges: ["UB"],
      corners: ["UBL"],
    });

    Object.assign(app.state.solveRecommendation, {
      flips: ["E Flip"], twists: ["F Twist"], parity: { target: "N", edgePartner: "UR" }, solved: false,
    });
    view.rerender(app.desktop_layout());
    for (const value of ["E Flip", "F Twist", "N", "Incomplete trace"]) {
      expect(recommendation.getByText(value)).toBeTruthy();
    }
    expect(recommendation.queryByText(/UF ↔ UR/)).toBeNull();
    app.state.solveRecommendation.parity.edgePartner = "UB";
    view.rerender(app.desktop_layout());
    expect(recommendation.getByText("N · UF ↔ UB")).toBeTruthy();
  });

  it("passes cycle-break overrides into the recommendation builder", () => {
    jest.useFakeTimers();
    const app = new App();
    app.setState = (update) => {
      const nextState = typeof update === "function" ? update(app.state, app.props) : update;
      app.state = { ...app.state, ...nextState };
    };
    const solve = { id: "solve-1", scramble: "R U" };
    const overrides = { edges: ["UB"], corners: [] };
    const previousRecommendation = { edgePairs: ["CB"], cornerPairs: [] };
    app.state.solveRecommendation = previousRecommendation;
    buildRecommendedSolve.mockReturnValue({ edgePairs: ["AB"], cornerPairs: [] });

    app.scheduleSolveRecommendation(solve, overrides);
    expect(app.state.solveRecommendation).toBe(previousRecommendation);
    jest.runOnlyPendingTimers();

    expect(app.state.solveRecommendation.edgePairs).toEqual(["AB"]);
    expect(buildRecommendedSolve).toHaveBeenCalledWith(
      solve,
      expect.any(Object),
      { cycleBreakOverrides: overrides }
    );
    jest.useRealTimers();
  });

  it("stores recognition and exec times on saved comm stats", () => {
    const app = new App();
    const solve = app.buildSolveRecord(
      {
        txt: "10.00(2.00,8.00)",
        cubedb: "https://www.cubedb.net/?puzzle=3&scramble=U&alg=R",
        commStats: [
          {
            comm_index: 1,
            phase: "edge",
            parse_text: "AU",
            alg: "U2 M U2 M'",
            alg_length: 4,
            move_start_index: 2,
            move_end_index: 5,
          },
        ],
        moveTimeline: [
          { time_offset: 0 },
          { time_offset: 1.2 },
          { time_offset: 1.7 },
          { time_offset: 2.4 },
          { time_offset: 3.5 },
        ],
      },
      {
        TIME_SOLVE: "10",
        MEMO: "2",
        SCRAMBLE: "U",
        SOLVE: "R U",
      }
    );

    expect(solve.comm_stats[0].recog_time).toBe(1.2);
    expect(solve.comm_stats[0].exec_time).toBe(2.3);
  });

  it("uses numeric string move offsets for comm timings", () => {
    const app = new App();
    const solve = {
      date: Date.now(),
      time_solve: 10,
      memo_time: 2,
      exe_time: 8,
      comm_stats: [
        {
          comm_index: 1,
          phase: "edge",
          parse_text: "AU",
          alg: "U2 M U2 M'",
          alg_length: 4,
          move_start_index: 2,
          move_end_index: 5,
        },
      ],
      move_timeline: [
        { time_offset: "0" },
        { time_offset: "1.2" },
        { time_offset: "1.7" },
        { time_offset: "2.4" },
        { time_offset: "3.5" },
      ],
    };

    const details = app.getSolveDetailsViewData(solve, [solve]);

    expect(details.edgeRows[0].recogDuration).toBe(1.2);
    expect(details.edgeRows[0].execDuration).toBe(2.3);
  });

  it("simplifies scramble text for solve details", () => {
    const app = new App();

    expect(app.formatScrambleForDetails("R R U U' L L")).toBe("R2 L2");
  });

  it("does not introduce slice moves when simplifying scramble text for solve details", () => {
    const app = new App();

    expect(app.formatScrambleForDetails("U2 L R' U2 R L'")).toBe("U2 L R' U2 R L'");
  });

  it("keeps saved Alg Review algs out of the visible active-card fallback", () => {
    const app = new App();
    const entry = { description: "", alg: "R U R'", piece_type: "edge" };

    expect(app.getAlgReviewTargetAlgText(entry, { includeAlgFallback: false })).toBe("");
    expect(app.getAlgReviewTargetAlgText(entry)).toBe("R U R'");
  });

  it.each(["M2'", "M2' U M U M' U M U M"])(
    "requires the complete SM conjugate when the saved alg is %s", (alg) => {
      const app = new App();
      const entry = { piece_type: "edge", case_code: "SM", description: "M2' : (U M U M')2", alg };
      const moves = ["M2", "U", "M", "U", "M'", "U", "M", "U", "M"];
      expect(app.getAlgReviewTargetMoves(app.getAlgReviewTargetAlgText(entry))).toEqual(moves);

      // The suite's KPuzzle stub has no move table. Record tokens as a distinct state per prefix.
      app.applyAlgReviewMove = (cube, move) => cube.state.EDGES.permutation.push(move);
      expect(app.algReviewAttemptMatchesEntry(entry, ["M2"])).toBe(false);
      expect(app.algReviewAttemptMatchesEntry(entry, moves)).toBe(true);
    }
  );

  it("reads notation in the alg field even when the description has unmatched brackets", () => {
    const app = new App();
    const entry = { piece_type: "edge", description: "Alternate [broken", alg: "[R, U]" };
    expect(app.getAlgReviewTargetAlgCandidates(entry)).toEqual(["R U R' U'"]);
    expect(app.getAlgReviewTargetAlgText({ description: "[R, U" })).toBe("R U R' U'");
    expect(app.getAlgReviewTargetAlgCandidates({ ...entry, alg: "[R," })).toEqual([]);
  });

  it("uses only the corrected cycle when resuming an old NE card", () => {
    const app = new App();
    const saved = { piece_type: "edge", case_code: "NE",
      description: "[L' F' : [E , L2]]", alg: "L' F' E L2 E' L2 F L" };
    expect(app.getAlgReviewTargetAlgCandidates(saved)).toEqual(["L' F' L2 E L2 E' F L"]);
  });

  it("shows the authored alg first when a different algorithm is saved with a comm", () => {
    const app = new App();
    const entry = { description: "M2 : (U M U M')2", alg: "R U R'" };
    expect(app.getAlgReviewTargetAlgText(entry)).toBe(entry.alg);
    expect(app.getAlgReviewTargetAlgCandidates(entry)).toHaveLength(2);
  });

  it("uses only the memo word as the Alg Review prompt", () => {
    const app = new App();

    expect(app.buildAlgReviewPromptText({ memo_word: "river", case_code: "AB", alg: "R U R'" })).toBe("river");
    expect(app.buildAlgReviewPromptText({ case_code: "AB", alg: "R U R'" })).toBe("--");
  });

  it("weights Alg Review queues toward older last-seen entries", () => {
    const app = new App();
    const nowSpy = jest.spyOn(Date, "now").mockReturnValue(new Date("2026-07-14T00:00:00.000Z").getTime());
    const randomSpy = jest.spyOn(Math, "random").mockReturnValue(0.5);
    const recent = {
      id: "recent",
      case_code: "AB",
      piece_type: "edge",
      memo_word: "recent",
      alg: "R",
      last_seen_at: "2026-07-14T00:00:00.000Z",
    };
    const old = {
      id: "old",
      case_code: "CD",
      piece_type: "edge",
      memo_word: "old",
      alg: "R",
      last_seen_at: "2026-01-01T00:00:00.000Z",
    };

    const queue = app.buildDrillQueue([recent, old], { weightByLastSeen: true });

    expect(queue.map((entry) => entry.id)).toEqual(["old", "recent"]);

    randomSpy.mockRestore();
    nowSpy.mockRestore();
  });

  it("keeps randomness in Alg Review queues when entries have the same last-seen age", () => {
    const app = new App();
    const nowSpy = jest.spyOn(Date, "now").mockReturnValue(new Date("2026-07-14T00:00:00.000Z").getTime());
    const randomSpy = jest.spyOn(Math, "random")
      .mockReturnValueOnce(0.2)
      .mockReturnValueOnce(0.8);
    const first = {
      id: "first",
      case_code: "AB",
      piece_type: "edge",
      memo_word: "first",
      alg: "R",
      last_seen_at: "2026-01-01T00:00:00.000Z",
    };
    const second = {
      id: "second",
      case_code: "CD",
      piece_type: "edge",
      memo_word: "second",
      alg: "R",
      last_seen_at: "2026-01-01T00:00:00.000Z",
    };

    const queue = app.buildDrillQueue([first, second], { weightByLastSeen: true });

    expect(queue.map((entry) => entry.id)).toEqual(["second", "first"]);

    randomSpy.mockRestore();
    nowSpy.mockRestore();
  });

  it("stores drill attempt alg details and summarizes last-seen ages", () => {
    const app = new App();
    const nowSpy = jest.spyOn(Date, "now").mockReturnValue(new Date("2026-07-15T00:00:00.000Z").getTime());
    app.state = {
      ...app.state,
      drillPromptStartedAt: new Date("2026-07-15T00:00:00.000Z").getTime() - 5000,
      drillAttemptStartedAt: new Date("2026-07-15T00:00:00.000Z").getTime() - 3000,
    };
    const entry = {
      id: "edge-ab",
      case_code: "AB",
      piece_type: "edge",
      memo_word: "alpha",
      description: "[A, B]",
      alg: "R U R'",
      category: "4-Mover",
      last_seen_at: "2026-07-01T00:00:00.000Z",
    };

    const record = app.buildDrillAttemptRecord(entry, { performedAlg: "R U R'", matched: true });
    const lastSeenCounts = app.getDrillLastSeenBucketCounts([
      { lastSeenAt: "2026-07-14T15:00:00.000Z" },
      { lastSeenAt: "2026-07-08T00:00:00.000Z" },
      { lastSeenAt: "2026-07-01T00:00:00.000Z" },
      { lastSeenAt: "2026-06-01T00:00:00.000Z" },
    ]);

    expect(record).toMatchObject({
      caseCode: "AB",
      memoWord: "alpha",
      description: "[A, B]",
      libraryAlg: "R U R'",
      performedAlg: "R U R'",
      lastSeenAt: "2026-07-01T00:00:00.000Z",
      matched: true,
    });
    expect(lastSeenCounts).toMatchObject({
      total: 4,
      today: 1,
      thisWeek: 2,
      overWeek: 2,
      overMonth: 1,
    });

    nowSpy.mockRestore();
  });

  it.each([
    ["2026-12-08T13:10:00Z", "2026-12-08T13:00:00Z", "2026-12-08T12:59:59Z"],
    ["2026-07-14T14:10:00Z", "2026-07-14T14:00:00Z", "2026-07-14T13:59:59Z"],
    ["2026-04-05T13:50:00Z", "2026-04-04T13:05:00Z", "2026-04-04T12:59:59Z"],
  ])("counts Today from Sydney midnight at %s", (now, sameDate, dayBefore) => {
    const app = new App();
    const counts = app.getDrillLastSeenBucketCounts([
      { last_seen_at: dayBefore }, { last_seen_at: sameDate }, { last_seen_at: now },
    ], Date.parse(now));
    expect(counts).toMatchObject({ today: 2, thisWeek: 3, total: 3 });
  });

  it("preserves the UTC instant from legacy Flask sessions and solves with or without an explicit offset", () => {
    const app = new App();
    const instant = Date.parse("2026-12-08T13:10:00.123Z");
    const session = app.normalizeServerSession({
      created_at: "2026-12-08T13:10:00.123456", updated_at: "2026-12-09T00:10:00.123+11:00",
      solves: [{ date: "2026-12-08T13:10:00.123456" }, { date: "2026-12-08T13:10:00.123Z" }],
    });
    expect([session.createdAt, session.updatedAt, ...session.solves.map((solve) => solve.date)])
      .toEqual([instant, instant, instant, instant]);
  });

  it("keeps the timer session and raw turns when a server save and later session refresh use a default session", () => {
    const app = new App();
    app.setState = (patch) => Object.assign(app.state, patch);
    app.hasCloudSync = () => false;
    app.markAlgLibraryCommsSeen = jest.fn();
    app.sessionStorageCache = { activeSessionId: "now", sessions: [
      { id: "original", name: "Local", solves: [{ id: "manual", manualResult: true, date: 100 }] },
      { id: "now", name: "Current", solves: [] },
    ] };
    app.persistSessionStorage = (sessions, activeSessionId) => { app.sessionStorageCache = { sessions, activeSessionId }; };
    const session = { id: 22, name: "Server", created_at: "2025-01-01", updated_at: "2025-01-02" };
    const saved = { id: 7, date: "2025-01-02", solve: "F U", move_timeline: [], comm_stats: [] };
    app.safelyStoreSolveResult({ session, saved_solve: saved }, {
      LOCAL_SESSION_ID: "original", CUBE_OREINTATION: "yellow-green", SOLVE: "F U",
      SOLVE_TIME_MOVES: "[0,0.42]", RECORDING: { startedAt: 200, attemptId: "attempt" },
    });
    app.applyServerSessions([{ ...session, solves: [saved] }]);
    expect(app.state.activeSessionId).toBe("now");
    const original = app.state.sessions.find((row) => row.id === "original");
    expect(original.solves.map((row) => row.id)).toEqual(["manual", 7]);
    expect(original.solves[1]).toMatchObject({
      date: 200, cube_orientation: "yellow-green", recordingContext: { parserVersion: "server-v1", attemptId: "attempt" },
      move_timeline: [{ notation: "F", index: 1, time_offset: 0 }, { notation: "U", index: 2, time_offset: 0.42 }],
    });
    expect(app.state.sessions.flatMap((row) => row.solves)).toHaveLength(2);
  });

  it("hydrates server detail without overwriting a result edited while the fetch was pending", async () => {
    const app = new App();
    app.setState = (patch) => Object.assign(app.state, patch);
    app.scheduleSolveRecommendation = jest.fn();
    app.loadSolveDetailsCommLibrary = jest.fn();
    const timeline = [{ index: 1, notation: "R" }];
    app.fetchSolveDetails = async () => ({ id: 1, DNF: false, time_solve: 5, move_timeline: timeline });
    app.openSolveDetails({ id: "1", recordingContext: { attemptId: "keep" }, move_timeline: [] });
    app.state.selectedSolveDetails = { ...app.state.selectedSolveDetails, DNF: true, dnf_reason: "Forgot Memo" };
    await Promise.resolve();
    expect(app.state.selectedSolveDetails).toMatchObject({
      id: "1", DNF: true, dnf_reason: "Forgot Memo", recordingContext: { attemptId: "keep" }, move_timeline: timeline,
    });
    expect(app.state.loadingSolveDetails).toBe(false);
  });

  it("filters drill stats by alg type before counting rusty algs", () => {
    const app = new App();
    const nowSpy = jest.spyOn(Date, "now").mockReturnValue(new Date("2026-07-15T00:00:00.000Z").getTime());
    const records = [
      { id: "edge-ab", piece_type: "edge", last_seen_at: "2026-07-01T00:00:00.000Z" },
      { id: "corner-ab", piece_type: "corner", last_seen_at: "2026-06-01T00:00:00.000Z" },
      { id: "twist-ab", piece_type: "twist", last_seen_at: "2026-07-10T00:00:00.000Z" },
      { id: "flip-ab", piece_type: "flip", last_seen_at: "2026-05-01T00:00:00.000Z" },
      { id: "parity-a", piece_type: "parity", last_seen_at: "2026-07-14T12:00:00.000Z" },
    ];

    const twistRecords = app.filterDrillStatsRecordsByType(records, "twist");
    const allRecords = app.filterDrillStatsRecordsByType(records, "all");
    const twistCounts = app.getDrillLastSeenBucketCounts(twistRecords);

    expect(twistRecords.map((record) => record.id)).toEqual(["twist-ab"]);
    expect(allRecords).toHaveLength(5);
    expect(twistCounts).toMatchObject({
      total: 1,
      today: 0,
      thisWeek: 1,
      overWeek: 0,
      overMonth: 0,
    });

    nowSpy.mockRestore();
  });

  it("keeps old main algs when promoting an alternate alg", () => {
    const app = new App();
    const entry = {
      id: "edge-ab",
      case_code: "AB",
      piece_type: "edge",
      alg: "R U R'",
      alternate_algs: ["F R F'", "R U R'"],
    };

    const promotedAlternates = app.buildAlternateAlgsForMainAlg(entry, "F R F'");
    const nextDraft = app.promoteAlternateAlgInDraft(
      { alg: "R U R'", alternateAlgs: ["F R F'"] },
      "F R F'",
      "edge"
    );

    expect(promotedAlternates).toEqual(["R U R'"]);
    expect(nextDraft).toMatchObject({
      alg: "F R F'",
      alternateAlgs: ["R U R'"],
    });
  });

  it("builds memo audit rows and searches starts, endings, then memo text", () => {
    const app = new App();
    const entries = [
      { id: "edge-ab", piece_type: "edge", case_code: "AB", memo_word: "same" },
      { id: "corner-ab", piece_type: "corner", case_code: "AB", memo_word: "same" },
      { id: "edge-ba", piece_type: "edge", case_code: "BA", memo_word: "edge" },
      { id: "corner-ba", piece_type: "corner", case_code: "BA", memo_word: "corner" },
      { id: "edge-xb", piece_type: "edge", case_code: "XB", memo_word: "xeno" },
      { id: "corner-xb", piece_type: "corner", case_code: "XB", memo_word: "xeno" },
      { id: "edge-cd", piece_type: "edge", case_code: "CD", memo_word: "banana" },
      { id: "corner-cd", piece_type: "corner", case_code: "CD", memo_word: "banana" },
      { id: "edge-ai", piece_type: "edge", case_code: "AI", memo_word: "solo" },
    ];

    const allRows = app.buildMemoAuditRows(entries);
    const searchedRows = app.buildMemoAuditRows(entries, "b");

    expect(allRows.find((row) => row.caseCode === "BA").isMismatch).toBe(true);
    expect(allRows.find((row) => row.caseCode === "AI").isMismatch).toBe(false);
    expect(searchedRows.map((row) => row.caseCode)).toEqual(["BA", "AB", "XB", "CD"]);
  });

  it("finds alphabetized special alg library cases from reversed special searches", () => {
    const app = new App();
    const entries = [
      { id: "twist-ps", piece_type: "twist", case_code: "PS", memo_word: null },
      { id: "flip-ca", piece_type: "flip", case_code: "CA", memo_word: null },
      { id: "parity-b", piece_type: "parity", case_code: "B", memo_word: null },
      { id: "edge-sp", piece_type: "edge", case_code: "SP", memo_word: "sip" },
      { id: "corner-ps", piece_type: "corner", case_code: "PS", memo_word: "spoon" },
      { id: "edge-ab", piece_type: "edge", case_code: "AB", memo_word: "spoon" },
    ];

    expect(app.filterAlgLibraryEntries(entries, { search: "SP-Twist" }).map((entry) => entry.id)).toEqual([
      "twist-ps",
    ]);
    expect(app.filterAlgLibraryEntries(entries, { search: "AC-Flip" }).map((entry) => entry.id)).toEqual([
      "flip-ca",
    ]);
    expect(app.filterAlgLibraryEntries(entries, { search: "SP" }).map((entry) => entry.id).sort()).toEqual([
      "corner-ps",
      "edge-ab",
      "edge-sp",
      "twist-ps",
    ]);
    expect(app.filterAlgLibraryEntries(entries, { search: "SPOON" }).map((entry) => entry.id)).toEqual(["corner-ps", "edge-ab"]);
    expect(app.getAlgLibraryDisplayMemoWord(entries[0])).toBe("PS-Twist");
    expect(app.getAlgLibraryDisplayMemoWord(entries[1])).toBe("AC-Flip");
    expect(app.getAlgLibraryDisplayMemoWord(entries[2])).toBe("B-Parity");
    expect(app.isAlgLibrarySpecialEntry(entries[0])).toBe(true);
    expect(app.isAlgLibrarySpecialEntry(entries[2])).toBe(true);
  });

  it("marks normal and practise solve comms as seen when they are saved", () => {
    const comm = { phase: "edge", parse_text: "AB" };
    const app = new App();
    app.buildSolveRecord = jest.fn(() => ({ comm_stats: [comm], date: 1234 }));
    app.appendSessionAttempt = jest.fn();
    app.persistPracticeSolves = jest.fn();
    app.markAlgLibraryCommsSeen = jest.fn();
    app.hasCloudSync = jest.fn(() => false);

    app.addSolveToLocalStorage({}, {});
    app.addPracticeSolveToLocalStorage({}, {});

    expect(app.markAlgLibraryCommsSeen).toHaveBeenCalledWith([comm], 1234);
    expect(app.markAlgLibraryCommsSeen).toHaveBeenCalledTimes(2);
  });

  it("keeps solve-details comm editor keystrokes in the draft buffer", () => {
    const app = new App();
    app.setState = (update, callback) => {
      const nextState = typeof update === "function" ? update(app.state, app.props) : update;
      app.state = { ...app.state, ...nextState };
      if (callback) {
        callback();
      }
    };
    const entry = {
      description: "Old description",
      alg: "R U",
      memo_word: "old memo",
      category: "Old set",
      notes: "Old notes",
    };

    app.openSolveDetailsCommEditor(entry);
    app.updateSolveCommEditorDraftField("alg", "U R");

    expect(app.state.solveCommEditorDraft.alg).toBe("R U");
    expect(app.solveCommEditorDraftBuffer.alg).toBe("U R");

    app.closeSolveDetailsCommCard();

    expect(app.state.solveCommEditorDraft).toBeNull();
    expect(app.solveCommEditorDraftBuffer).toBeNull();
  });

  it("clears Alg Review current moves when retrying or advancing", () => {
    const app = new App();
    app.setState = (update, callback) => {
      const nextState = typeof update === "function" ? update(app.state, app.props) : update;
      app.state = { ...app.state, ...nextState };
      if (callback) {
        callback();
      }
    };
    app.resetAlgReviewAttemptCube = jest.fn();
    const entry = { id: "edge-ab", case_code: "AB", piece_type: "edge", memo_word: "alpha", category: "Set" };
    const nextEntry = { id: "edge-cd", case_code: "CD", piece_type: "edge", memo_word: "charlie", category: "Set" };
    app.state = {
      ...app.state,
      drillMode: "alg-review",
      drillQueue: [entry, nextEntry],
      drillCurrentIndex: 1,
      drillCurrentEntry: nextEntry,
      drillNextEntry: null,
      drillExecutingEntry: nextEntry,
      drillCurrentMoves: ["R", "U"],
      cube_moves: ["R", "U"],
      algReviewAttemptRecords: [],
    };

    app.retryDrillEntry();

    expect(app.state.drillCurrentIndex).toBe(1);
    expect(app.state.drillCurrentEntry).toBe(nextEntry);
    expect(app.state.drillCurrentMoves).toEqual([]);

    app.state = {
      ...app.state,
      drillCurrentIndex: 0,
      drillCurrentEntry: entry,
      drillNextEntry: nextEntry,
      drillExecutingEntry: null,
      drillCurrentMoves: ["F"],
      cube_moves: ["R", "U", "F"],
    };

    app.advanceDrillSession({ skipped: true });

    expect(app.state.drillCurrentMoves).toEqual([]);
  });

  it("moves Alg Review back to the previous comm for a fresh retry", () => {
    const app = new App();
    app.setState = (update, callback) => {
      const nextState = typeof update === "function" ? update(app.state, app.props) : update;
      app.state = { ...app.state, ...nextState };
      if (callback) {
        callback();
      }
    };
    app.resetAlgReviewAttemptCube = jest.fn();
    const entry = { id: "edge-ab", case_code: "AB", piece_type: "edge", memo_word: "alpha", category: "Set" };
    const nextEntry = { id: "edge-cd", case_code: "CD", piece_type: "edge", memo_word: "charlie", category: "Set" };
    const thirdEntry = { id: "edge-ef", case_code: "EF", piece_type: "edge", memo_word: "echo", category: "Set" };
    app.state = {
      ...app.state,
      drillMode: "alg-review",
      drillQueue: [entry, nextEntry, thirdEntry],
      drillCurrentIndex: 1,
      drillCurrentEntry: nextEntry,
      drillNextEntry: thirdEntry,
      drillExecutingEntry: null,
      drillCompletedCount: 1,
      drillSkippedCount: 0,
      drillCurrentMoves: ["R"],
      drillLastCommEntry: entry,
      drillLastCommMoves: ["R"],
      cube_moves: ["R"],
      algReviewAttemptRecords: [{ entryId: "edge-ab", skipped: false }],
    };

    app.backAlgReviewEntry();

    expect(app.resetAlgReviewAttemptCube).toHaveBeenCalled();
    expect(app.state.drillCurrentIndex).toBe(0);
    expect(app.state.drillCurrentEntry).toBe(entry);
    expect(app.state.drillNextEntry).toBe(nextEntry);
    expect(app.state.drillCurrentMoves).toEqual([]);
    expect(app.state.drillLastCommEntry).toBeNull();
    expect(app.state.drillCompletedCount).toBe(0);
    expect(app.state.drillStatusMessage).toBe("Back to alpha");
  });

  it("opens Trace and Memo as drill types and keeps the selected type when returning from Recents", async () => {
    const app = new App();
    app.setState = (update) => Object.assign(app.state, update);
    app.loadAllLibraryEntries = jest.fn(async () => [{ piece_type: "edge", case_code: "AB", memo_word: "Abbey" }]);
    app.setState({ activeView: "drill", drillMode: "memo-flow", drillDisplayMode: "next" });
    const view = render(app.desktop_layout());
    const tabs = within(view.getByRole("navigation", { name: "Drill" }));
    const selectType = (name) => {
      fireEvent.click(within(view.getByRole("group", { name: "Drill type" })).getByRole("button", { name }));
      view.rerender(app.desktop_layout());
    };
    expect(tabs.getAllByRole("button").map((button) => button.textContent)).toEqual(["Drill", "Recents", "Stats"]);
    selectType("Trace");
    expect(view.getByRole("region", { name: "Trace practice" })).toBeTruthy();
    expect(view.getByRole("group", { name: "Letter pad" })).toBeTruthy();
    expect(view.queryByRole("button", { name: /Start Flow/ })).toBeNull();
    fireEvent.click(tabs.getByRole("button", { name: "Recents" }));
    view.rerender(app.desktop_layout());
    expect(view.queryByRole("group", { name: "Drill type" })).toBeNull();
    fireEvent.click(tabs.getByRole("button", { name: "Drill" }));
    view.rerender(app.desktop_layout());
    expect(view.getByRole("button", { name: "Trace" }).getAttribute("aria-pressed")).toBe("true");
    selectType("Memo");
    expect(view.getByRole("region", { name: "Memo practice" })).toBeTruthy();
    await waitFor(() => expect(app.loadAllLibraryEntries).toHaveBeenCalled());
    selectType("Flow");
    expect(view.getByRole("button", { name: "Think Ahead" }).getAttribute("aria-pressed")).toBe("true");
    selectType("Alg Review");
    expect(view.getByRole("button", { name: /Start Alg Review/ })).toBeTruthy();
  });

  it("force-refreshes Drill entries from the library when starting", async () => {
    const app = new App();
    app.ensureBundledAlgLibraryLoaded = jest.fn(() => Promise.resolve());
    const staleEntry = { id: "edge-ab", case_code: "AB", piece_type: "edge", memo_word: "old", alg: "R" };
    const freshEntry = { id: "edge-ab", case_code: "AB", piece_type: "edge", memo_word: "new", alg: "R" };
    app.loadAlgReviewOptions = jest.fn(() => Promise.resolve({ entries: [freshEntry], groups: [] }));
    app.state = {
      ...app.state,
      drillMode: "alg-review",
      algReviewPieceType: "edge",
      algReviewGroup: "all",
      algReviewEntries: [staleEntry],
    };

    const entries = await app.getFilteredDrillEntries({ forceRefresh: true });

    expect(app.loadAlgReviewOptions).toHaveBeenCalledWith("edge");
    expect(entries).toEqual([freshEntry]);
  });

  it("filters Drill entries to algs last seen at least the selected number of days ago", async () => {
    const app = new App();
    const nowSpy = jest.spyOn(Date, "now").mockReturnValue(new Date("2026-07-15T00:00:00.000Z").getTime());
    app.ensureBundledAlgLibraryLoaded = jest.fn(() => Promise.resolve());
    const tooRecent = {
      id: "edge-new",
      case_code: "AB",
      piece_type: "edge",
      category: "Set",
      alg: "R",
      last_seen_at: "2026-07-09T00:00:00.000Z",
    };
    const exactBoundary = {
      id: "edge-boundary",
      case_code: "CD",
      piece_type: "edge",
      category: "Set",
      alg: "U",
      last_seen_at: "2026-07-08T00:00:00.000Z",
    };
    const older = {
      id: "edge-old",
      case_code: "EF",
      piece_type: "edge",
      category: "Set",
      alg: "F",
      last_seen_at: "2026-07-01T00:00:00.000Z",
    };
    app.loadAlgReviewOptions = jest.fn(() =>
      Promise.resolve({ entries: [tooRecent, exactBoundary, older], groups: ["Set"] })
    );
    app.state = {
      ...app.state,
      drillMode: "alg-review",
      algReviewPieceType: "edge",
      algReviewGroup: "Set",
      drillLastSeenMinimumDays: 7,
      algReviewEntries: [],
    };

    const entries = await app.getFilteredDrillEntries({ forceRefresh: true });

    expect(entries.map((entry) => entry.id)).toEqual(["edge-boundary", "edge-old"]);
    nowSpy.mockRestore();
  });

  it.each(["memo-flow", "alg-review"])("starts %s with distinct matching library cases and their saved inverses", async (mode) => {
    const app = new App();
    app.setState = (update) => Object.assign(app.state, typeof update === "function" ? update(app.state) : update);
    app.waitForAlgLibrary = jest.fn().mockResolvedValue();
    app.setState({
      drillMode: mode, algReviewPieceType: "corner", drillPieceTypes: ["corner"],
      algReviewGroup: "Practice", drillFlowGroup: "Practice", drillLastSeenMinimumDays: 7,
    });
    app.setDrillTargets("corner", { selectedStickers: ["UBR", "UFL"], includeInverses: true });

    const entry = (caseCode, memo, alg, changes = {}) => ({
      piece_type: "corner", case_code: caseCode, memo_word: memo, alg,
      category: "Practice", last_seen_at: "2020-01-01T00:00:00Z", ...changes,
    });
    const direct = entry("BA", "Bat", "R U");
    const inverse = entry("AB", "Abbey", "L D");
    const bothSelected = entry("BD", "Bed", "F R");
    getAlgLibraryEntries.mockResolvedValueOnce({ entries: [
      direct, inverse, bothSelected,
      entry("AB", "Duplicate", "R"),
      entry("BT", "Wrong category", "B", { category: "Other" }),
      entry("DX", "Recent", "U", { last_seen_at: new Date().toISOString() }),
      entry("BF", "No algorithm", ""),
      entry("AV", "Outside targets", "R"),
    ] });

    await app.startDrillSession();

    expect(app.state.drillSessionActive).toBe(true);
    expect(app.state.drillQueue).toHaveLength(3);
    expect(app.state.drillQueue).toEqual(expect.arrayContaining([direct, inverse, bothSelected]));
  });

  it.each([
    { selectedStickers: ["UBR"], remaining: [] },
    { selectedStickers: ["UBR", "BUR", "UFL"], remaining: ["UFL"] },
  ])("updates selected targets $selectedStickers when their corner becomes the buffer", ({ selectedStickers, remaining }) => {
    const app = new App();
    app.state.parse_settings = { ...app.state.parse_settings, CORNER_BUFFER: "UFR" };
    app.state.drillTargetsByType = { corner: { selectedStickers, includeInverses: true } };
    expect(app.getDrillTargetSelection("corner")).toEqual({ selectedStickers, includeInverses: true });

    app.state.parse_settings = { ...app.state.parse_settings, CORNER_BUFFER: "RBU" };

    expect(app.getDrillTargetSelection("corner")).toEqual({
      selectedStickers: remaining, includeInverses: remaining.length > 0,
    });
  });

  it.each(["legacy", "targeted"])("hydrates and resumes a %s Alg Review session with its target selection", async (kind) => {
    const app = new App();
    app.setState = (update, callback) => {
      const nextState = typeof update === "function" ? update(app.state, app.props) : update;
      app.state = { ...app.state, ...nextState };
      if (callback) {
        callback();
      }
    };
    const staleEntry = { id: "edge-ab", case_code: "AB", piece_type: "edge", memo_word: "old", alg: "R" };
    const freshEntry = { id: "edge-ab", case_code: "AB", piece_type: "edge", memo_word: "new", alg: "R" };
    app.hydrateAlgReviewProgressEntries = jest.fn((progress) =>
      Promise.resolve({
        ...progress,
        queue: [freshEntry],
        currentEntry: freshEntry,
        nextEntry: null,
      })
    );
    const edgeTargets = { selectedStickers: ["UR"], includeInverses: true };
    const cornerTargets = { selectedStickers: ["UBR"], includeInverses: false };
    app.state = {
      ...app.state,
      algReviewPieceType: "edge",
      drillQueue: [staleEntry],
      drillCurrentEntry: staleEntry,
      drillTargetsByType: { edge: edgeTargets, corner: cornerTargets },
    };
    app.pauseDrillSession();
    const saved = JSON.parse(localStorage.getItem("algReviewProgress"));
    expect(saved.queue).toEqual([{ id: "edge-ab", case_code: "AB", piece_type: "edge" }]);
    expect(saved.targetSelection).toEqual(edgeTargets);
    expect(saved.attemptRecords).toBeUndefined();
    saved.attemptRecords = [{ id: "old" }];
    app.state.algReviewAttemptRecords = [{ id: "old" }, { id: "during-pause" }];
    if (kind === "legacy") delete saved.targetSelection;
    localStorage.setItem("algReviewProgress", JSON.stringify(saved));
    app.setState({
      algReviewProgress: null,
      drillTargetsByType: { edge: { selectedStickers: ["BU"], includeInverses: false }, corner: cornerTargets },
    });

    await app.resumeAlgReviewProgress();

    expect(app.hydrateAlgReviewProgressEntries).toHaveBeenCalled();
    expect(app.state.drillSessionActive).toBe(true);
    expect(app.state.algReviewAttemptRecords.map((row) => row.id)).toEqual(["old", "during-pause"]);
    expect(app.state.drillCurrentEntry.memo_word).toBe("new");
    expect(app.state.drillQueue[0].memo_word).toBe("new");
    expect(app.state.drillLoading).toBe(false);
    expect(app.state.drillTargetsByType).toEqual({
      edge: kind === "legacy" ? { selectedStickers: [], includeInverses: false } : edgeTargets,
      corner: cornerTargets,
    });
    localStorage.removeItem("algReviewProgress");
  });
  it("keeps Alg Review targets canonical while orienting live attempts", () => {
    normalizeForOrientation.mockImplementation((_scramble, solve, orientation) => {
      const tokens = String(solve || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const orientationMap = {
        R: "L",
        L: "R",
        U: "D",
        D: "U",
        "R'": "L'",
        "L'": "R'",
        "U'": "D'",
        "D'": "U'",
      };
      const orientedTokens = orientation === "yellow-green" ? tokens.map((move) => orientationMap[move] || move) : tokens;
      return { commSolveTokens: orientedTokens, solveTokens: orientedTokens, useSmartCubeSlicePairs: false, rotationPrefix: "z2" };
    });

    const app = new App();
    app.state = {
      ...app.state,
      parse_settings: { ...app.state.parse_settings, CUBE_OREINTATION: "yellow-green" },
    };
    const appliedMoves = [];
    app.applyAlgReviewMove = jest.fn((cube, move) => {
      appliedMoves.push(move);
      cube.state.EDGES.permutation[0] = appliedMoves.length;
    });

    app.getAlgReviewTargetSignature({ id: "edge-ab", description: "R U", piece_type: "edge" });

    expect(appliedMoves).toEqual(["R", "U"]);
    expect(normalizeForOrientation).not.toHaveBeenCalled();

    appliedMoves.length = 0;
    app.applyAlgReviewAttemptMoves(["L", "D"]);

    expect(appliedMoves).toEqual(["R", "U"]);
    expect(normalizeForOrientation).toHaveBeenCalledWith("", "L D", "yellow-green");
  });

  it("checks Alg Review completion after each hidden move, not only after the batch", () => {
    const app = new App();
    app.getAlgReviewTargetSignatures = jest.fn(() => ["goal"]);
    app.algReviewAttemptCube = { state: { signature: "start" } };
    app.getAlgReviewStateSignature = jest.fn((state) => state.signature);
    app.applyAlgReviewMove = jest.fn((cube, move) => {
      cube.state.signature = move === "hit" ? "goal" : "past";
    });

    expect(app.algReviewAttemptMatchesEntry({ id: "edge-ab" }, ["hit", "extra"])).toBe(true);
    expect(app.applyAlgReviewMove).toHaveBeenCalledTimes(1);
  });

  it("matches Alg Review completion up to cube orientation", () => {
    const app = new App();
    app.getAlgReviewTargetSignatures = jest.fn(() => ["goal"]);
    app.getAlgReviewStateSignature = jest.fn((state) => state.signature);
    app.getAlgReviewStateSignaturesModuloRotation = jest.fn((state) =>
      state.signature === "rotated-goal" ? ["rotated-goal", "goal"] : [state.signature]
    );
    app.applyAlgReviewMove = jest.fn((cube, move) => {
      cube.state.signature = move === "wide-as-opposite-face" ? "rotated-goal" : "past";
    });

    expect(app.algReviewAttemptMatchesEntry({ id: "edge-ab" }, ["wide-as-opposite-face", "extra"])).toBe(true);
    expect(app.applyAlgReviewMove).toHaveBeenCalledTimes(1);
  });

  it("uses smart-cube slice annotations for Alg Review attempts and display moves", () => {
    normalizeForOrientation.mockImplementation((_scramble, solve) => {
      if (solve === "L' R") {
        return { commSolveTokens: ["L'", "R"], solveTokens: ["M"], useSmartCubeSlicePairs: true, rotationPrefix: "" };
      }
      if (solve === "R L R'") {
        return { commSolveTokens: ["R", "L", "R'"], solveTokens: ["R", "M'"], useSmartCubeSlicePairs: true, rotationPrefix: "" };
      }
      if (solve === "L' R r") {
        return { commSolveTokens: ["L'", "R", "r"], solveTokens: ["M", "r"], useSmartCubeSlicePairs: true, rotationPrefix: "" };
      }
      const tokens = String(solve || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      return { commSolveTokens: tokens, solveTokens: tokens, useSmartCubeSlicePairs: false, rotationPrefix: "" };
    });

    const app = new App();
    const appliedMoves = [];
    app.applyAlgReviewMove = jest.fn((_cube, move) => {
      appliedMoves.push(move);
    });

    expect(app.getAlgReviewOrientedMoves(["L'", "R", "r"])).toEqual(["L'", "R", "Rw"]);
    expect(app.getAlgReviewOrientedMoves(["L'", "R", "r"], { useSmartCubeSlicePairs: true })).toEqual(["M", "Rw"]);
    expect(app.getAlgReviewOrientedMoves(["L'", "R", "r"], { display: true })).toEqual(["M", "Rw"]);
    expect(app.formatAlgReviewCurrentMoves(["L'", "R", "r"])).toEqual(["M", "Rw"]);
    expect(app.formatAlgReviewCurrentMoves(["R", "R", "U", "U'"])).toEqual(["R2"]);
    expect(app.formatAlgReviewCurrentMoves(["L", "M'", "R'"], { pieceType: "edge" })).toEqual(["M2"]);
    expect(app.getAlgReviewOrientedMoves(["L'", "R"], { display: true, pieceType: "corner" })).toEqual(["L'", "R"]);
    expect(app.formatAlgReviewCurrentMoves(["L'", "R"], { pieceType: "corner" })).toEqual(["L'", "R"]);
    expect(app.getAlgReviewOrientedMoves(["R", "L", "R'"], {
      useSmartCubeSlicePairs: true,
      pieceType: "corner",
    })).toEqual(["R", "M'"]);
    expect(app.formatAlgReviewCurrentMoves(["R", "L", "R'"], { pieceType: "corner" })).toEqual(["R", "L", "R'"]);

    app.applyAlgReviewAttemptMoves(["L'", "R", "r"]);

    expect(appliedMoves).toEqual(["M", "Rw"]);

    appliedMoves.length = 0;
    app.applyAlgReviewAttemptMoves(["L'", "R"], null, { pieceType: "corner" });

    expect(appliedMoves).toEqual(["M"]);

    appliedMoves.length = 0;
    app.applyAlgReviewAttemptMoves(["R", "L", "R'"], null, { pieceType: "corner" });

    expect(appliedMoves).toEqual(["R", "M'"]);
  });

  it("compares Alg Review moves through commuting turns and wide-move equivalents", () => {
    const app = new App();

    expect(app.compareAlgReviewMoveSequences("U D R", ["D", "U", "R"]).matches).toBe(true);
    expect(app.compareAlgReviewMoveSequences("M2", ["L", "M'", "R'"]).matches).toBe(true);
    expect(app.buildAlgReviewComparisonSequence(["L", "M'", "R'"]).canonicalTokens).toEqual(["M2"]);
    const wideMatch = app.compareAlgReviewMoveSequences("r U", ["M'", "R", "U"]);
    expect(wideMatch.matches).toBe(true);
    expect(wideMatch.libraryCells.map((cell) => ({ token: cell.token, colSpan: cell.colSpan }))).toEqual([
      { token: "r", colSpan: 2 },
      { token: "U", colSpan: 1 },
    ]);
    expect(wideMatch.performedCells.map((cell) => cell.token)).toEqual(["M'", "R", "U"]);

    const mismatch = app.compareAlgReviewMoveSequences("R U R'", ["R", "U", "R"]);

    expect(mismatch.matches).toBe(false);
    expect(mismatch.performedTokens.map((move) => move.status)).toEqual(["match", "match", "mismatch"]);
    expect(mismatch.libraryCells.map((cell) => cell.token)).toEqual(["R", "U", "R'"]);
    expect(mismatch.performedCells.map((cell) => cell.token)).toEqual(["R", "U", "R"]);
  });

  it("recognizes smart-cube slice pairs across Alg Review move-stream updates", () => {
    normalizeForOrientation.mockImplementation((_scramble, solve) => {
      if (solve === "L' R") {
        return { commSolveTokens: ["L'", "R"], solveTokens: ["M"], useSmartCubeSlicePairs: true, rotationPrefix: "" };
      }
      const tokens = String(solve || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      return { commSolveTokens: tokens, solveTokens: tokens, useSmartCubeSlicePairs: false, rotationPrefix: "" };
    });

    const app = new App();
    app.setState = (update, callback) => {
      const nextState = typeof update === "function" ? update(app.state, app.props) : update;
      app.state = { ...app.state, ...nextState };
      if (callback) {
        callback();
      }
    };
    app.resetAlgReviewAttemptCube = jest.fn((options = {}) => {
      app.algReviewAttemptCube = { state: { signature: "start" } };
      if (options.clearMoves !== false) {
        app.algReviewAttemptMoves = [];
      }
      return app.algReviewAttemptCube;
    });
    app.getAlgReviewTargetSignatures = jest.fn(() => ["goal"]);
    app.getAlgReviewStateSignature = jest.fn((state) => state.signature || "start");
    app.applyAlgReviewMove = jest.fn((cube, move) => {
      cube.state.signature = move === "M" ? "goal" : move;
    });
    app.persistAlgReviewAttemptRecords = jest.fn((records) => records);
    app.markAlgLibraryEntriesSeen = jest.fn(() => Promise.resolve([]));
    const entry = { id: "edge-ab", case_code: "AB", piece_type: "edge", memo_word: "alpha", category: "Set" };
    const nextEntry = { id: "edge-cd", case_code: "CD", piece_type: "edge", memo_word: "charlie", category: "Set" };
    app.state = {
      ...app.state,
      drillSessionActive: true,
      drillMode: "alg-review",
      drillQueue: [entry, nextEntry],
      drillCurrentIndex: 0,
      drillCurrentEntry: entry,
      drillNextEntry: nextEntry,
      drillExecutingEntry: null,
      drillProcessedMoveCount: 0,
      drillCompletedCount: 0,
      drillSkippedCount: 0,
      drillReviewEntries: [],
      algReviewAttemptRecords: [],
      algReviewPeekVisible: true,
      cube_moves: [],
    };

    app.handleDrillMoveStream(["L'"]);

    expect(app.state.drillCurrentEntry).toBe(entry);
    expect(app.state.drillExecutingEntry).toBe(entry);
    expect(app.state.drillCurrentMoves).toEqual(["L'"]);
    expect(app.state.algReviewPeekVisible).toBe(true);

    app.handleDrillMoveStream(["L'", "R"]);

    expect(app.applyAlgReviewMove).toHaveBeenLastCalledWith(expect.anything(), "M");
    expect(app.state.drillCurrentIndex).toBe(1);
    expect(app.state.drillCurrentEntry).toBe(nextEntry);
    expect(app.state.drillExecutingEntry).toBeNull();
    expect(app.state.drillCompletedCount).toBe(1);
    expect(app.state.drillCurrentMoves).toEqual([]);
    expect(app.state.drillLastCommEntry).toBe(entry);
    expect(app.state.drillLastCommMoves).toEqual(["M"]);
    expect(app.state.algReviewPeekVisible).toBe(false);
    expect(app.markAlgLibraryEntriesSeen).toHaveBeenCalledWith([entry], expect.any(Number));
  });

  it("does not replay old Alg Review moves when React state has not caught up", () => {
    const app = new App();
    app.setState = (update, callback) => {
      const nextState = typeof update === "function" ? update(app.state, app.props) : update;
      const { drillProcessedMoveCount: _laggedMoveCount, ...visibleState } = nextState;
      app.state = { ...app.state, ...visibleState };
      if (callback) {
        callback();
      }
    };
    app.resetAlgReviewAttemptCube = jest.fn((options = {}) => {
      app.algReviewAttemptCube = { state: { signature: "start" } };
      if (options.clearMoves !== false) {
        app.algReviewAttemptMoves = [];
      }
      return app.algReviewAttemptCube;
    });
    app.algReviewAttemptMatchesEntry = jest.fn(() => false);
    const entry = { id: "edge-ab", case_code: "AB", piece_type: "edge", memo_word: "alpha", category: "Set" };
    app.state = {
      ...app.state,
      drillSessionActive: true,
      drillMode: "alg-review",
      drillQueue: [entry],
      drillCurrentIndex: 0,
      drillCurrentEntry: entry,
      drillNextEntry: null,
      drillExecutingEntry: null,
      drillProcessedMoveCount: 0,
      algReviewPeekVisible: true,
      cube_moves: [],
    };

    app.handleDrillMoveStream(["R"]);
    app.handleDrillMoveStream(["R", "U"]);

    expect(app.algReviewAttemptMatchesEntry).toHaveBeenLastCalledWith(entry, ["R", "U"]);
    expect(app.algReviewAttemptMoves).toEqual(["R", "U"]);
    expect(app.state.drillCurrentMoves).toEqual(["R", "U"]);
    expect(app.state.algReviewPeekVisible).toBe(true);
  });

  it("falls back to the saved alg when Alg Review description is not executable notation", () => {
    const app = new App();
    const appliedMoves = [];
    app.applyAlgReviewMove = jest.fn((cube, move) => {
      if (move === "plain" || move === "words") {
        throw new Error("not an alg");
      }
      appliedMoves.push(move);
      cube.state.EDGES.permutation[0] = appliedMoves.length;
    });

    const signature = app.getAlgReviewTargetSignature({
      id: "edge-ab",
      description: "plain words",
      alg: "R U",
      piece_type: "edge",
    });

    expect(signature).toBeTruthy();
    expect(appliedMoves).toEqual(["R", "U"]);
  });

  it("skips an executing Alg Review prompt on the first press", () => {
    const app = new App();
    app.setState = (update, callback) => {
      const nextState = typeof update === "function" ? update(app.state, app.props) : update;
      app.state = { ...app.state, ...nextState };
      if (callback) {
        callback();
      }
    };
    app.resetAlgReviewAttemptCube = jest.fn();
    const entry = { id: "edge-ab", case_code: "AB", piece_type: "edge", memo_word: "alpha", category: "Set" };
    const nextEntry = { id: "edge-cd", case_code: "CD", piece_type: "edge", memo_word: "charlie", category: "Set" };
    app.state = {
      ...app.state,
      drillMode: "alg-review",
      drillQueue: [entry, nextEntry],
      drillCurrentIndex: 0,
      drillCurrentEntry: entry,
      drillNextEntry: nextEntry,
      drillExecutingEntry: entry,
      drillSkippedCount: 0,
      drillReviewEntries: [],
      drillCurrentMoves: ["R"],
      cube_moves: ["R"],
      algReviewAttemptRecords: [],
    };

    app.advanceDrillSession({ skipped: true });

    expect(app.state.drillCurrentIndex).toBe(1);
    expect(app.state.drillCurrentEntry).toBe(nextEntry);
    expect(app.state.drillExecutingEntry).toBeNull();
    expect(app.state.drillSkippedCount).toBe(1);
    expect(app.state.drillCurrentMoves).toEqual([]);
    expect(app.state.drillLastCommEntry).toBe(entry);
  });
});

describe("large local storage resilience", () => {
  beforeEach(() => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
  });

  it("keeps full sessions in memory when localStorage quota is exceeded", () => {
    const app = new App();
    app.persistLocalDatabaseSnapshot = jest.fn(() => Promise.resolve());
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    const quotaError = new Error("QuotaExceededError");
    quotaError.name = "QuotaExceededError";
    const setItemSpy = jest.spyOn(Storage.prototype, "setItem").mockImplementation((key, value) => {
      if (["sessions", "solves", "sessionsCompacted"].includes(key)) {
        throw quotaError;
      }
      return value;
    });
    const solves = Array.from({ length: 300 }, (_, index) => ({
      id: `solve-${index}`,
      date: index,
      time_solve: 10 + index,
    }));
    const sessions = [{ id: "session-1", name: "Big Session", createdAt: 1, updatedAt: 2, solves }];

    expect(() => app.persistSessionStorage(sessions, "session-1")).not.toThrow();
    expect(app.sessionStorageCache.sessions[0].solves).toHaveLength(300);
    expect(app.sessionStorageCache.activeSessionId).toBe("session-1");

    setItemSpy.mockRestore();
    warnSpy.mockRestore();
  });
});

describe("practice history, backups and statistics", () => {
  const makeSolves = (count, practice = true) => Array.from({ length: count }, (_, i) => ({
    id: `solve-${i}`,
    date: i + 1,
    time_solve: i + 1,
    memo_time: (i + 1) / 4,
    exe_time: (i + 1) * 3 / 4,
    DNF: false,
    ...(practice ? { practice_type: i % 2 ? "corners" : "edges" } : {}),
    comm_stats: [{ phase: "edge", parse_text: "AB", recog_time: 0.2 }],
    move_timeline: [{ notation: "R", time_offset: 0.1 }],
  }));

  const createApp = ({ realStats = false } = {}) => {
    const app = new App();
    app.setState = (update, callback) => {
      app.state = { ...app.state, ...(typeof update === "function" ? update(app.state, app.props) : update) };
      if (callback) callback();
    };
    app.ensureBundledAlgLibraryLoaded = jest.fn(() => Promise.resolve());
    if (!realStats) app.initialStatsFromLocalstorage = jest.fn();
    app.refreshAlgLibrarySummary = jest.fn(() => Promise.resolve());
    app.syncSessionsWithCloud = jest.fn(() => Promise.resolve());
    app.probeRemoteParserAvailability = jest.fn();
    return app;
  };

  beforeEach(() => {
    localStorage.clear();
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    jest.clearAllMocks();
    persistPracticeSolvesToDatabase.mockReset().mockResolvedValue(undefined);
    getBackupAlgLibraryEntries.mockResolvedValue([{ id: "alg-1", case_code: "AB" }]);
  });

  it("keeps the draft in both comm editors when the database rejects an edit", async () => {
    const app = createApp();
    const entry = { id: "ab", case_code: "AB", piece_type: "edge", alg: "R" };
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      updateAlgLibraryEntry.mockRejectedValueOnce(new Error("Interrupted")).mockRejectedValueOnce(new Error("Busy"));
      app.state.algReviewEditorEntry = entry;
      app.state.algReviewEditorDraft = { alg: "U" };
      await app.saveAlgReviewEditor();
      expect(app.state.algReviewEditorDraft.alg).toBe("U");
      expect(app.state.algReviewSaveFailed).toBe(true);
      app.getSolveDetailsCommLookup = () => ({ pieceType: "edge", caseCode: "AB" });
      app.state.selectedSolveCommCard = {};
      app.state.solveDetailsLibraryByCase = { [app.buildSolveDetailsCaseKey("edge", "AB")]: entry };
      app.openSolveDetailsCommEditor(entry);
      app.updateSolveCommEditorDraftField("alg", "L");
      await app.saveSolveDetailsCommEditor();
      expect(app.solveCommEditorDraftBuffer.alg).toBe("L");
      expect(app.state.solveCommSaveFailed).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it("uses the same measurement rules for the timer and sessions as Stats", () => {
    const app = createApp();
    const broken = { time_solve: "1:23.00" };
    expect(app.getTimerDisplayMs(broken)).toBe(0);
    expect(app.getSessionSummary({ solves: [broken, { time_solve: 0 }, { time_solve: "44.25" }] }).bestSingle).toBe(44.25);
    expect(app.getTimerDisplayMs({ time_solve: "26.34", DNF: true })).toBe(26340);
  });

  it("applies session creation, switching and early solves to all 251 records behind a compact cache", async () => {
    const history = makeSolves(251, false);
    const session = { id: "original", name: "Session 1", solves: history };
    const app = createApp();
    app.persistSessionStorage([session], session.id, { skipDatabaseMirror: true });
    const summary = localStorage.getItem("sessions");
    expect(JSON.parse(summary)[0].solves).toEqual([]);
    const starting = createApp();
    starting.handle_scramble = jest.fn();
    starting.createSessionOnServer = jest.fn().mockResolvedValue(null);
    let ready;
    bootstrapLegacyStorageIntoDatabase.mockImplementationOnce(() => new Promise((resolve) => { ready = resolve; }));
    bootstrapPracticeStorageIntoDatabase.mockResolvedValueOnce([]);
    starting.localPersistenceReady = starting.bootstrapLocalPersistence();
    starting.localDatabaseWritePromise = starting.localPersistenceReady;
    await starting.startNewSession();
    const newId = starting.state.activeSessionId;
    starting.activateSession("original");
    const early = { ...history[0], id: "early", date: 500 };
    starting.updateActiveSessionSolves((solves) => [...solves, early]);
    starting.activateSession(newId);
    const delayed = { ...early, id: "delayed", date: 600 };
    starting.updateActiveSessionSolves((solves) => [...solves, delayed], "original");
    expect(localStorage.getItem("sessions")).toBe(summary);
    expect(persistSessionChangesToDatabase).not.toHaveBeenCalled();
    ready({ sessions: [session], activeSessionId: "original" });
    await starting.localDatabaseWritePromise;
    const restored = starting.ensureSessionStorage();
    expect(restored.activeSessionId).toBe(newId);
    expect(restored.sessions[0].solves).toEqual([...history, early, delayed]);
    expect(restored.sessions[1].solves).toEqual([]);
    expect(persistSessionChangesToDatabase).toHaveBeenCalledTimes(1);
    const [operations] = persistSessionChangesToDatabase.mock.calls[0];
    expect(operations.flatMap((change) => change.solves.map((item) => item.solve.id))).toEqual(["early", "delayed"]);
    expect(operations.flatMap((change) => change.deletedSolveIds)).toEqual([]);
    expect(localStorage.getItem("sessionChangesPending")).toBeNull();
  });

  it("recovers failed appends and deletions on reopen and clears the journal only after a successful write", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const app = createApp();
      const session = { id: "original", solves: makeSolves(251, false) };
      const fresh = { ...session.solves[0], id: "new", date: 400 };
      app.persistSessionStorage([session], session.id, { skipDatabaseMirror: true });
      persistSessionChangesToDatabase.mockRejectedValueOnce(new Error("Write interrupted"));
      app.updateActiveSessionSolves((solves) => [...solves.slice(1), fresh]);
      await app.localDatabaseWritePromise;
      expect(app.state.sessionStorageNotice).toMatch(/queued/);
      expect(JSON.parse(localStorage.getItem("sessionChangesPending"))[0].deletedSolveIds).toEqual(["solve-0"]);
      bootstrapLegacyStorageIntoDatabase.mockResolvedValueOnce({ sessions: [session], activeSessionId: session.id });
      bootstrapPracticeStorageIntoDatabase.mockResolvedValueOnce([]);
      const reopened = createApp();
      await reopened.bootstrapLocalPersistence();
      expect(reopened.ensureSessionStorage().activeSession.solves).toEqual([...session.solves.slice(1), fresh]);
      expect(localStorage.getItem("sessionChangesPending")).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it("shrinks duplicate recordings on upgrade and only journals the next practice attempt", async () => {
    const full = makeSolves(45).map((solve) => ({ ...solve, txt_solve: "R ".repeat(10000) }));
    const session = { id: "s", solves: makeSolves(1, false) };
    localStorage.setItem("averages", JSON.stringify(session.solves));
    localStorage.setItem("solves", JSON.stringify(session.solves));
    localStorage.setItem("practiceSolves", JSON.stringify(full));
    bootstrapLegacyStorageIntoDatabase.mockResolvedValueOnce({ sessions: [session], activeSessionId: "s" });
    bootstrapPracticeStorageIntoDatabase.mockResolvedValueOnce(full);
    const app = createApp();
    await app.bootstrapLocalPersistence();
    app.initialAverages(session.solves);
    expect(localStorage.getItem("solves")).toBeNull();
    expect(localStorage.getItem("averages")).toBeNull();
    const preview = localStorage.getItem("practiceSolves");
    expect(preview.length).toBeLessThanOrEqual(256 * 1024);
    const recent = JSON.parse(preview);
    expect(recent.length).toBeGreaterThan(0);
    expect(recent).toEqual(full.slice(-recent.length));
    expect(app.state.practiceSolves).toEqual(full);
    const fresh = { ...full[0], id: "new" };
    const write = app.persistPracticeSolves([...app.practiceSolvesCache, fresh]);
    expect(JSON.parse(localStorage.getItem("practiceSolvesPending")).solves).toEqual([fresh]);
    await write;
    expect(localStorage.getItem("practiceSolvesPending")).toBeNull();
    expect(persistPracticeSolvesToDatabase).toHaveBeenCalledWith([...full, fresh]);
  });

  it("does not leave a storage warning after a slow successful save with a full cache", async () => {
    jest.useFakeTimers();
    const app = createApp();
    app.storageActive = true;
    app.sessionStorageHydrated = true;
    app.persistSessionStorage([{ id: "s", solves: [] }], "s", { skipDatabaseMirror: true });
    app.setState({ connectionNotice: "Cube disconnected." });
    const setItem = Storage.prototype.setItem;
    const storage = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (key, value) {
      if (key === "sessionChangesPending") throw new DOMException("Full", "QuotaExceededError");
      setItem.call(this, key, value);
    });
    try {
      let finish;
      const blocked = new Promise((resolve) => { finish = resolve; });
      persistSessionChangesToDatabase.mockReturnValueOnce(blocked);
      app.updateActiveSessionSolves(() => makeSolves(1, false));
      expect(localStorage.getItem("sessionChangesPending")).toBeNull();
      expect(app.state.sessionStorageNotice).toBeNull();
      jest.advanceTimersByTime(5000);
      expect(app.state.sessionStorageNotice).toMatch(/still saving/i);
      finish();
      await app.localDatabaseWritePromise;
      expect(app.state.sessionStorageNotice).toBeNull();
      expect(app.state.connectionNotice).toBe("Cube disconnected.");
      expect(app.pendingSessionWrites).toEqual([]);
    } finally {
      storage.mockRestore();
      jest.useRealTimers();
    }
  });

  it("retries a failed write even when the recovery copy cannot fit", async () => {
    jest.useFakeTimers();
    const app = createApp();
    app.storageActive = true;
    app.sessionStorageHydrated = true;
    app.persistSessionStorage([{ id: "s", solves: [] }], "s", { skipDatabaseMirror: true });
    const setting = { ATTEMPT_ID: "solve-0" };
    localStorage.setItem("pendingResult", JSON.stringify({ setting }));
    localStorage.setItem("pendingParse:solve-0", JSON.stringify(setting));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const storage = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    try {
      persistSessionChangesToDatabase.mockRejectedValueOnce(new Error("Write interrupted"));
      app.updateActiveSessionSolves(() => makeSolves(1, false));
      await Promise.all([app.finishAttemptDraft(setting), app.finishAttemptDraft(setting, "pendingParse:solve-0")]);
      expect(localStorage.getItem("pendingResult")).not.toBeNull();
      expect(localStorage.getItem("pendingParse:solve-0")).not.toBeNull();
      expect(await app.localDatabaseWritePromise).toBe(false);
      expect(app.state.sessionStorageNotice).toMatch(/could not be saved/);
      expect(app.pendingSessionWrites).toHaveLength(1);
      jest.advanceTimersByTime(1500);
      expect(await app.localDatabaseWritePromise).toBe(true);
      expect(persistSessionChangesToDatabase).toHaveBeenCalledTimes(2);
      const [first, retry] = persistSessionChangesToDatabase.mock.calls;
      expect(retry).toEqual(first);
      jest.advanceTimersByTime(60000);
      expect(app.pendingSessionWrites).toHaveLength(0);
      expect(app.state.sessionStorageNotice).toBeNull();
      expect(localStorage.getItem("pendingResult")).toBeNull();
      expect(localStorage.getItem("pendingParse:solve-0")).toBeNull();
    } finally {
      storage.mockRestore();
      warn.mockRestore();
      jest.useRealTimers();
    }
  });

  it("retries practice after an interrupted save without clearing a newer manual result", async () => {
    jest.useFakeTimers();
    const app = createApp();
    app.storageActive = true;
    app.practiceStorageHydrated = true;
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const setting = { ATTEMPT_ID: "solve-0", PRACTICE_TYPE: "edges" };
      localStorage.setItem("pendingResult", JSON.stringify({ setting }));
      persistPracticeSolvesToDatabase.mockRejectedValueOnce(new Error("Interrupted"));
      app.persistPracticeSolves(makeSolves(1));
      await app.finishAttemptDraft(setting);
      expect(app.state.practiceStorageNotice).toMatch(/queued/);
      const newer = JSON.stringify({ setting: { ATTEMPT_ID: "newer" } });
      localStorage.setItem("pendingResult", newer);
      jest.advanceTimersByTime(1500);
      await app.localDatabaseWritePromise;
      expect(persistPracticeSolvesToDatabase).toHaveBeenCalledTimes(2);
      expect(localStorage.getItem("pendingResult")).toBe(newer);
      expect(localStorage.getItem("practiceSolvesPending")).toBeNull();
      expect(app.state.practiceStorageNotice).toBeNull();
    } finally {
      warn.mockRestore();
      jest.useRealTimers();
    }
  });

  it("automatically retries opening the database with the original history and any new edits", async () => {
    const app = createApp();
    app.storageActive = true;
    const session = { id: "original", name: "Session 1", solves: makeSolves(251, false) };
    localStorage.setItem("sessions", JSON.stringify(app.buildCompactSessionStorage([session])));
    bootstrapLegacyStorageIntoDatabase.mockRejectedValueOnce(new Error("Busy"))
      .mockResolvedValueOnce({ sessions: [session], activeSessionId: session.id });
    bootstrapPracticeStorageIntoDatabase.mockResolvedValueOnce([]);
    app.localPersistenceReady = app.bootstrapLocalPersistence();
    app.localDatabaseWritePromise = app.localPersistenceReady;
    const fresh = { id: "new", date: 300 };
    app.updateActiveSessionSolves((solves) => [...solves, fresh]);
    await app.localDatabaseWritePromise;
    expect(bootstrapLegacyStorageIntoDatabase).toHaveBeenCalledTimes(2);
    expect(app.ensureSessionStorage().activeSession.solves).toEqual([...session.solves, fresh]);
    expect(localStorage.getItem("sessionChangesPending")).toBeNull();
    expect(app.state.sessionStorageNotice).toBeNull();
  });

  it("recovers in place after all initial retries, even if a solve only fit in memory", async () => {
    const app = createApp();
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const timeout = window.setTimeout;
    const fast = jest.spyOn(window, "setTimeout").mockImplementation((f, ms) =>
      timeout(f, [500, 2000, 5000].includes(ms) ? 5 : ms));
    const session = { id: "s", solves: makeSolves(251, false) };
    const preview = app.buildCompactSessionStorage([session]);
    localStorage.setItem("sessions", JSON.stringify(preview));
    const fresh = { id: "ram", date: 300 };
    const storage = jest.spyOn(app, "writeRecovery").mockReturnValue(false);
    let done;
    const saved = new Promise((resolve) => { done = resolve; });
    try {
      app.storageActive = true;
      const failed = Object.assign(new Error("private query details"), { jbldStage: "open" });
      bootstrapLegacyStorageIntoDatabase.mockRejectedValueOnce(failed).mockRejectedValueOnce(failed)
        .mockRejectedValueOnce(failed).mockResolvedValueOnce({ sessions: [session], activeSessionId: "s" });
      bootstrapPracticeStorageIntoDatabase.mockResolvedValueOnce([]);
      persistSessionChangesToDatabase.mockImplementationOnce(async () => done());
      await expect(app.startLocalPersistence()).rejects.toThrow("private query details");
      expect(app.state.sessionStorageNotice).toMatch(/open this device/);
      expect(app.state.sessionStorageNotice).not.toMatch(/private/);
      app.updateActiveSessionSolves((rows) => [...rows, fresh]);
      expect(app.state.sessionStorageNotice).toMatch(/Keep JBLD open/);
      expect(localStorage.getItem("sessionChangesPending")).toBeNull();
      await saved;
      await app.localPersistenceReady;
      expect(bootstrapLegacyStorageIntoDatabase).toHaveBeenCalledTimes(4);
      expect(app.ensureSessionStorage().activeSession.solves).toEqual([...session.solves, fresh]);
      expect(app.state.sessionStorageNotice).toBeNull();
      expect(app.historyOpenFailed).toBeNull();
    } finally {
      app.componentWillUnmount();
      storage.mockRestore();
      fast.mockRestore();
      warn.mockRestore();
    }
  });

  it("keeps a result when a timer starts before the device supplies its real session ID", async () => {
    const app = createApp();
    const session = { id: "loaded", solves: makeSolves(1, false) };
    bootstrapLegacyStorageIntoDatabase.mockResolvedValueOnce({ sessions: [session], activeSessionId: session.id });
    bootstrapPracticeStorageIntoDatabase.mockResolvedValueOnce([]);
    const loading = app.startLocalPersistence();
    expect(app.handle_onStart_timer(100)).toBe(true);
    const provisional = app.attempt.sessionId;
    expect(provisional).not.toBe(session.id);
    await loading;
    app.markAlgLibraryCommsSeen = jest.fn();
    app.saveNewAttempt({ LOCAL_SESSION_ID: provisional }, { id: app.attempt.id, date: 4000 });
    await app.localDatabaseWritePromise;
    expect(app.ensureSessionStorage().activeSession.solves.map((s) => s.id)).toEqual(["solve-0", app.attempt.id]);
    expect(persistSessionChangesToDatabase.mock.calls[0][0][0].solves[0].sessionId).toBe(session.id);
  });

  it("retries a failed algorithm migration without reopening or replacing hydrated history", async () => {
    const app = createApp();
    const session = { id: "s", solves: makeSolves(3, false) };
    bootstrapLegacyStorageIntoDatabase.mockResolvedValueOnce({ sessions: [session], activeSessionId: "s" });
    bootstrapPracticeStorageIntoDatabase.mockResolvedValueOnce(makeSolves(2));
    bootstrapFallbackAlgLibrary.mockRejectedValueOnce(new Error("Interrupted"));
    app.localPersistenceReady = app.bootstrapLocalPersistence();
    app.localDatabaseWritePromise = app.localPersistenceReady.catch(() => null);
    await expect(app.localPersistenceReady).rejects.toThrow("Interrupted");
    expect(app.state.libraryStorageNotice).toMatch(/algorithm library/i);
    app.updateActiveSessionSolves((rows) => [...rows, { id: "extra", date: 10 }]);
    await app.startLocalPersistence();
    expect(bootstrapLegacyStorageIntoDatabase).toHaveBeenCalledTimes(1);
    expect(bootstrapPracticeStorageIntoDatabase).toHaveBeenCalledTimes(1);
    expect(bootstrapFallbackAlgLibrary).toHaveBeenCalledTimes(2);
    expect(app.ensureSessionStorage().activeSession.solves).toHaveLength(4);
    expect(app.state.libraryStorageNotice).toBeNull();
  });

  it("reopens only the failed practice store and merges attempts made during the outage once", async () => {
    const app = createApp();
    const history = makeSolves(450);
    const fresh = { ...history[0], id: "early" };
    const session = { id: "s", solves: [] };
    bootstrapLegacyStorageIntoDatabase.mockResolvedValueOnce({ sessions: [session], activeSessionId: "s" });
    bootstrapPracticeStorageIntoDatabase.mockRejectedValueOnce(new Error("Interrupted")).mockResolvedValueOnce(history);
    app.localPersistenceReady = app.bootstrapLocalPersistence();
    app.localDatabaseWritePromise = app.localPersistenceReady.catch(() => null);
    await expect(app.localPersistenceReady).rejects.toThrow("Interrupted");
    await app.persistPracticeSolves([fresh]);
    await app.startLocalPersistence();
    expect(bootstrapLegacyStorageIntoDatabase).toHaveBeenCalledTimes(1);
    expect(persistPracticeSolvesToDatabase).toHaveBeenCalledTimes(1);
    expect(app.state.practiceSolves).toEqual([...history, fresh]);
    expect(localStorage.getItem("practiceSolvesPending")).toBeNull();
    expect(app.state.practiceStorageNotice).toBeNull();
  });

  it("shows saved journal attempts on their day without changing the missing-history recovery source", async () => {
    const app = createApp();
    const latest = Date.parse("2026-12-16T06:06:56.659Z");
    const preview = [{ id: "s", name: "Main", solves: [], incomplete: true, solveCount: 4, latestSolveDate: latest }];
    const solve = { ...makeSolves(1, false)[0], id: "queued", date: latest + 86400000 };
    const pending = [{ sessions: [{ id: "s", name: "Main" }], solves: [{ sessionId: "s", solve }],
      deletedSessionIds: [], deletedSolveIds: [] }];
    localStorage.sessions = JSON.stringify(preview);
    localStorage.sessionChangesPending = JSON.stringify(pending);
    bootstrapLegacyStorageIntoDatabase.mockRejectedValueOnce(Object.assign(new Error("Missing"), {
      code: "INCOMPLETE_SESSION_PREVIEW",
    }));
    await expect(app.bootstrapLocalPersistence()).rejects.toThrow("Missing");
    expect(app.ensureSessionStorage().activeSession.solves).toEqual([solve]);
    expect(app.sessionStorageHydrated).toBe(false);
    expect(app.historySource.legacyDataset.sessions[0]).toMatchObject(preview[0]);
    expect(JSON.parse(localStorage.sessions)).toEqual(preview);
    expect(JSON.parse(localStorage.sessionChangesPending)).toEqual(pending);
    expect(persistSessionChangesToDatabase).not.toHaveBeenCalled();
    const short = { sessions: [{ id: "s", solves: makeSolves(3, false) }] };
    await expect(app.restoreBackupFile({ text: async () => JSON.stringify(short) })).rejects.toThrow(/Only 3 of 4/);
    expect(restoreBackupToDatabase).not.toHaveBeenCalled();
  });

  it("dates and splits queued history without modifying the recovery source, then commits the confirmed recovery once", async () => {
    const live = createApp({ realStats: true });
    const date = Date.parse("2026-03-07T01:00:00Z");
    const older = makeSolves(3, false).map((solve, i) => ({ ...solve, date: date + i * 150000 }));
    const preview = [{ id: "s", name: "Session 2", solves: [], incomplete: true, solveCount: 4, latestSolveDate: date + 1800000 }];
    const fresh = makeSolves(5, false).map((solve, i) => ({ ...solve, id: "queued-" + i,
      date: date + 86400000 + (i === 4 ? 7200000 : i * 150000) }));
    const pending = [{ sessions: [{ id: "s", name: "Session 2" }], solves: fresh.map((solve) => ({ sessionId: "s", solve })),
      deletedSessionIds: [], deletedSolveIds: [] }];
    const history = { sessions: [{ id: "s", name: "Session 2", solves: older }], activeSessionId: "s" };
    const file = (ID) => ({ text: async () => JSON.stringify({ ...history, version: 4, parseSettings: { ID } }) });
    localStorage.sessions = JSON.stringify(preview);
    localStorage.sessionChangesPending = JSON.stringify(pending);
    bootstrapLegacyStorageIntoDatabase.mockRejectedValueOnce(Object.assign(new Error("Missing"), {
      code: "INCOMPLETE_SESSION_PREVIEW",
    })).mockResolvedValueOnce(history);
    bootstrapPracticeStorageIntoDatabase.mockResolvedValueOnce([]);
    live.state.activeView = "history";
    live.localPersistenceReady = live.bootstrapLocalPersistence();
    await expect(live.localPersistenceReady).rejects.toThrow("Missing");
    live.initialStatsFromLocalstorage();
    const view = render(live.desktop_layout());
    expect(view.getByText("8 Mar 2026 (2)")).toBeTruthy();
    expect(view.getByText("1 Solve")).toBeTruthy();
    live.activateSession(live.state.sessions[0].id);
    view.rerender(live.desktop_layout());
    expect(view.getByText("4 Solves")).toBeTruthy();
    expect(view.container.querySelector(".activity_divider")).toBeNull();
    expect(live.state.solves_stats).toEqual(fresh.slice(0, 4));
    expect(JSON.parse(localStorage.sessions)).toEqual(preview);
    expect(JSON.parse(localStorage.sessionChangesPending)).toEqual(pending);
    expect(persistSessionChangesToDatabase).not.toHaveBeenCalled();
    live.dismissConnectionNotice();
    live.showHistoryOpenFailure("session", true);
    expect(live.state.sessionStorageNotice).toBeNull();
    live.showHistoryOpenFailure("session", false);
    expect(live.state.sessionStorageNotice).toMatch(/couldn’t save/i);
    const original = file(live.state.parse_settings.ID);
    const confirm = jest.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      await expect(live.restoreBackupFile(original, undefined, true)).rejects.toThrow(/Save a recovery file first/);
      live.recoveryCurrent = () => true;
      await expect(live.restoreBackupFile(file("another-device"), undefined, true)).rejects.toThrow(/Only 3 of 4/);
      expect(confirm).not.toHaveBeenCalled();
      expect(await live.restoreBackupFile(original, undefined, true)).toMatch(/cancelled/);
      expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/1 older solve.*8 available solves/s));
      expect(restoreBackupToDatabase).not.toHaveBeenCalled();
      expect(JSON.parse(localStorage.sessionChangesPending)).toEqual(pending);
      expect(await live.restoreBackupFile(original, undefined, true)).toMatch(/8 solves recovered/);
      expect(restoreBackupToDatabase).toHaveBeenCalledWith({ ...history, onlyIfNoSessions: true }, expect.any(Function));
      expect(live.ensureSessionStorage().sessions.map((session) => session.solves)).toEqual([older, fresh.slice(0, 4), fresh.slice(4)]);
      expect(live.ensureSessionStorage().activeSession.id).toBe("s");
      const writes = persistSessionChangesToDatabase.mock.calls[0][0];
      expect(writes[0]).toEqual(pending[0]);
      expect(writes[1].movedSolves).toHaveLength(7);
      expect(writes[1].solves).toEqual([]);
      expect(localStorage.getItem("sessionChangesPending")).toBeNull();
      expect(live.historyOpenFailed).toBeNull();
    } finally {
      confirm.mockRestore();
    }
  });

  it("requires confirmation to recover a missing database and replays queued edits over the restored history", async () => {
    const app = createApp();
    const session = { id: "s", solves: makeSolves(5, false) };
    const backup = { sessions: [session], activeSessionId: "s" };
    const file = { text: async () => JSON.stringify(backup) };
    const fresh = { id: "early", date: 10 };
    localStorage.setItem("sessions", JSON.stringify(app.buildCompactSessionStorage([session])));
    bootstrapLegacyStorageIntoDatabase.mockRejectedValueOnce(Object.assign(new Error("Missing"), {
      code: "INCOMPLETE_SESSION_PREVIEW", jbldStage: "session-import",
    })).mockResolvedValueOnce(backup);
    bootstrapPracticeStorageIntoDatabase.mockResolvedValueOnce([]);
    app.localPersistenceReady = app.bootstrapLocalPersistence();
    app.localDatabaseWritePromise = app.localPersistenceReady.catch(() => null);
    await expect(app.localPersistenceReady).rejects.toThrow("Missing");
    app.updateActiveSessionSolves((rows) => [...rows, fresh]);
    const confirm = jest.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      expect(await app.restoreBackupFile(file)).toMatch(/cancelled/);
      expect(restoreBackupToDatabase).not.toHaveBeenCalled();
      expect(localStorage.getItem("sessionChangesPending")).not.toBeNull();
      expect(await app.restoreBackupFile(file)).toMatch(/restored/);
      expect(restoreBackupToDatabase).toHaveBeenCalledWith(expect.objectContaining({ onlyIfNoSessions: true }), expect.any(Function));
      expect(app.ensureSessionStorage().activeSession.solves).toEqual([...session.solves, fresh]);
      expect(localStorage.getItem("sessionChangesPending")).toBeNull();
      expect(app.historyOpenFailed).toBeNull();
      expect(app.state.sessionStorageNotice).toBeNull();
    } finally {
      confirm.mockRestore();
    }
  });

  it("restores only sessions over a missing database and keeps pending practice, library, drills and settings", async () => {
    const pending = { complete: true, solves: makeSolves(2) };
    localStorage.setItem("practiceSolvesPending", JSON.stringify(pending));
    const device = {
      setting: { ID: "device" }, algReviewAttemptRecords: [{ id: "mine" }],
      algReviewProgress: { currentIndex: 0, queue: [{ id: "my-case", memo_word: "Mine" }] },
      memoDrillReviews: { mine: { due: 4, streak: 2 } }, "jbld-library-preferences": { saved: ["mine"] },
    };
    for (const [key, value] of Object.entries(device)) localStorage.setItem(key, JSON.stringify(value));
    const app = createApp();
    const session = { id: "s", solves: makeSolves(1, false) };
    const history = { sessions: [session], activeSessionId: session.id };
    const practiceSolves = [{ ...pending.solves[0], id: "backup-only" }];
    const file = { text: async () => JSON.stringify({
      ...history, practiceSolves, version: 4, parseSettings: { ID: "old-backup" },
      algLibrary: { entries: [{ id: "edge-ne", piece_type: "edge", case_code: "NE", alg: "R U" }] },
      drill: { version: 1, attempts: [], progress: null }, memoReviews: {}, libraryPreferences: { saved: [] },
    }) };
    localStorage.setItem("sessions", JSON.stringify(app.buildCompactSessionStorage([session])));
    bootstrapLegacyStorageIntoDatabase.mockRejectedValueOnce(Object.assign(new Error("Missing"), {
      code: "INCOMPLETE_SESSION_PREVIEW", jbldStage: "session-import",
    })).mockResolvedValueOnce(history);
    bootstrapPracticeStorageIntoDatabase.mockImplementationOnce(async (preview, recovery) => {
      expect(recovery).toEqual(pending);
      expect(JSON.parse(localStorage.getItem("practiceSolvesPending"))).toEqual(pending);
      return recovery.solves;
    });
    app.localPersistenceReady = app.bootstrapLocalPersistence();
    app.localDatabaseWritePromise = app.localPersistenceReady.catch(() => null);
    await expect(app.localPersistenceReady).rejects.toThrow("Missing");
    const confirm = jest.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      expect(await app.restoreBackupFile(file)).toMatch(/cancelled/);
      expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/session history only.*1 solve/i));
      expect(restoreBackupToDatabase).not.toHaveBeenCalled();
      expect(JSON.parse(localStorage.getItem("practiceSolvesPending"))).toEqual(pending);
      expect(await app.restoreBackupFile(file)).toMatch(/restored/);
      expect(restoreBackupToDatabase).toHaveBeenCalledWith({
        sessions: [expect.objectContaining(session)], activeSessionId: session.id, onlyIfNoSessions: true,
      }, expect.any(Function));
      expect(app.state.practiceSolves).toEqual(pending.solves);
      for (const [key, value] of Object.entries(device)) expect(JSON.parse(localStorage.getItem(key))).toEqual(value);
      expect(localStorage.getItem("practiceSolvesPending")).toBeNull();
    } finally {
      confirm.mockRestore();
    }
  });

  it("rejects short, unrelated or stale backups before changing the missing session preview or journal", async () => {
    const app = createApp();
    const session = { id: "s", name: "Main", solves: makeSolves(5, false) };
    const summary = JSON.stringify(app.buildCompactSessionStorage([session]));
    localStorage.setItem("sessions", summary);
    bootstrapLegacyStorageIntoDatabase.mockRejectedValueOnce(Object.assign(new Error("Missing"), {
      code: "INCOMPLETE_SESSION_PREVIEW",
    }));
    await expect(app.bootstrapLocalPersistence()).rejects.toThrow("Missing");
    app.updateActiveSessionSolves(() => [{ id: "later", date: 8 }]);
    const journal = localStorage.getItem("sessionChangesPending");
    const restore = (sessions) => app.restoreBackupFile({ text: async () => JSON.stringify({ sessions }) });
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(false);
    try {
      await expect(restore([{ ...session, id: "other" }])).rejects.toThrow(/0 of 5 solves.*Main/);
      await expect(restore([
        { ...session, solves: session.solves.slice(0, 4) },
        { id: "other", solves: [{ id: "other-solve", date: 5 }] },
      ])).rejects.toThrow(/4 of 5 solves.*Main/);
      await expect(restore([{ ...session, solves: session.solves.map((solve) => ({ ...solve, date: 1 })) }]))
        .rejects.toThrow(/missing known solves.*Main/i);
      expect(confirm).not.toHaveBeenCalled();
      expect(restoreBackupToDatabase).not.toHaveBeenCalled();
      expect(localStorage.getItem("sessions")).toBe(summary);
      expect(localStorage.getItem("sessionChangesPending")).toBe(journal);
    } finally {
      confirm.mockRestore();
    }
  });

  it("counts a previewed solve in the journal once and allows unrelated empty placeholders", async () => {
    const app = createApp();
    const session = { id: "s", solves: makeSolves(4, false) };
    const backup = { sessions: [{ ...session, solves: session.solves.slice(0, 3) }], activeSessionId: "s" };
    const preview = app.buildCompactSessionStorage([session, { id: "empty", solves: [] }]);
    localStorage.setItem("sessions", JSON.stringify(preview));
    localStorage.setItem("sessionChangesPending", JSON.stringify([{
      sessions: [{ id: "s" }], solves: session.solves.slice(2).map((solve) => ({ sessionId: "s", solve })),
      deletedSessionIds: [], deletedSolveIds: [],
    }]));
    bootstrapLegacyStorageIntoDatabase.mockRejectedValueOnce(Object.assign(new Error("Missing"), {
      code: "INCOMPLETE_SESSION_PREVIEW",
    })).mockResolvedValueOnce(backup);
    bootstrapPracticeStorageIntoDatabase.mockResolvedValueOnce([]);
    await expect(app.bootstrapLocalPersistence()).rejects.toThrow("Missing");
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(true);
    try {
      const file = { text: async () => JSON.stringify(backup) };
      expect(await app.restoreBackupFile(file)).toMatch(/session history restored/i);
      expect(app.ensureSessionStorage().activeSession.solves).toEqual(session.solves);
      expect(localStorage.getItem("sessionChangesPending")).toBeNull();
    } finally {
      confirm.mockRestore();
    }
  });

  it("keeps changes queued when loading fails and never writes partial history to the database", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const app = createApp();
      const session = { id: "original", solves: makeSolves(251, false) };
      app.persistSessionStorage([session], session.id, { skipDatabaseMirror: true });
      const summary = localStorage.getItem("sessions");
      bootstrapLegacyStorageIntoDatabase.mockRejectedValueOnce(new Error("Opening failed"));
      const starting = createApp();
      starting.localPersistenceReady = starting.bootstrapLocalPersistence();
      starting.localDatabaseWritePromise = starting.localPersistenceReady.catch(() => null);
      await expect(starting.localPersistenceReady).rejects.toThrow("Opening failed");
      starting.updateActiveSessionSolves((solves) => [...solves, { id: "new" }]);
      await starting.persistPracticeSolves(makeSolves(1));
      expect(persistSessionChangesToDatabase).not.toHaveBeenCalled();
      expect(persistPracticeSolvesToDatabase).not.toHaveBeenCalled();
      expect(localStorage.getItem("sessions")).toBe(summary);
      expect(JSON.parse(localStorage.getItem("sessionChangesPending"))[0].solves[0].solve.id).toBe("new");
      expect(JSON.parse(localStorage.getItem("practiceSolvesPending")).complete).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it("renames, tags, filters and archives a session without losing its solves", () => {
    const app = createApp();
    const sessions = [
      { id: "a", name: "Morning", solves: makeSolves(3, false) },
      { id: "b", name: "Evening", solves: [] },
    ];
    app.persistSessionStorage(sessions, "a", { skipDatabaseMirror: true });
    app.setState({ activeView: "history", historySessionMenuOpen: true, sessions, activeSessionId: "a", solves_stats: sessions[0].solves });
    const view = render(app.desktop_layout());
    fireEvent.click(view.getByRole("button", { name: "Edit session Morning" }));
    const dialog = within(view.getByRole("dialog", { name: "Edit session" }));
    fireEvent.change(dialog.getByLabelText("Session name"), { target: { value: "Competition" } });
    fireEvent.change(dialog.getByLabelText(/Tags/), { target: { value: "speed, blind, speed" } });
    fireEvent.click(dialog.getByLabelText("Archive session"));
    fireEvent.click(dialog.getByRole("button", { name: "Save changes" }));
    view.rerender(app.desktop_layout());
    expect(app.state.activeSessionId).toBe("b");
    expect(app.state.sessions[0]).toMatchObject({
      name: "Competition", tags: ["speed", "blind"], archived: true, solves: sessions[0].solves,
    });
    fireEvent.change(view.getByLabelText("Filter sessions by tag"), { target: { value: "speed" } });
    expect(view.queryByRole("button", { name: "Edit session Evening" })).toBeNull();
    fireEvent.click(view.getByText("Archived (1)"));
    fireEvent.click(view.getByText("Unarchive"));
    expect(app.state.sessions[0].archived).toBe(false);
    expect(app.state.sessions[0].solves).toBe(sessions[0].solves);
  });

  it("switches sessions and sets the idle interval in History without a move action or a separate tab", () => {
    const app = createApp();
    const solves = makeSolves(4, false);
    const sessions = [{ id: "a", name: "Timed", solves }, { id: "b", name: "Speed", solves: [] }];
    app.persistSessionStorage(sessions, "a", { skipDatabaseMirror: true });
    app.setState({ activeView: "history", activeSessionId: "a", sessions, solves_stats: solves });
    const view = render(app.desktop_layout());
    expect(view.queryByRole("button", { name: "Sessions" })).toBeNull();
    expect(view.queryByRole("button", { name: /Move solve/ })).toBeNull();
    expect(view.getByRole("button", { name: /Sort and filter history/i })).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Change session, Timed" }));
    view.rerender(app.desktop_layout());
    const picker = within(view.getByRole("dialog", { name: "Sessions" }));
    expect(picker.getByText("4 solves")).toBeTruthy();
    expect(picker.queryByText(/Latest/)).toBeNull();
    const interval = picker.getByRole("combobox", { name: /New session after/ });
    expect(interval.value).toBe("60");
    fireEvent.change(interval, { target: { value: "0" } });
    expect(JSON.parse(localStorage.setting).SESSION_IDLE_MINUTES).toBe(0);
    expect(new App().state.parse_settings.SESSION_IDLE_MINUTES).toBe(0);
    fireEvent.click(picker.getByText("Speed"));
    expect(app.state.activeView).toBe("history");
    expect(app.state.historySessionMenuOpen).toBe(false);
    expect(app.state.activeSessionId).toBe("b");
    expect(app.state.sessions[0].solves).toBe(solves);
  });

  it("keeps practice separate and refreshes a focused day when its results change", () => {
    const app = createApp();
    const practiceSolves = makeSolves(3).map((s, i) => ({
      ...s, date: Date.parse("2026-12-20T12:59:00Z") + i * 60000,
    }));
    app.setState({ activeView: "practice", practiceTab: "history", practiceSolves, solves_stats: makeSolves(5, false) });
    const view = render(app.desktop_layout());
    expect(view.getAllByRole("article")).toHaveLength(3);
    fireEvent.click(view.getByRole("button", { name: /Mon 21 Dec/ }));
    expect(view.getAllByRole("article")).toHaveLength(2);
    expect(view.getByText("2/2")).toBeTruthy();
    app.setState({ practiceSolves: practiceSolves.map(solve => ({ ...solve, DNF: true })) });
    view.rerender(app.desktop_layout());
    expect(view.getByText("0/2")).toBeTruthy();
    expect(view.queryByRole("button", { name: /Move solve/ })).toBeNull();
    app.setState({ practiceSolves: practiceSolves.slice(0, 1) });
    view.rerender(app.desktop_layout());
    expect(view.getAllByRole("article")).toHaveLength(1);
    expect(view.getByText("23:59")).toBeTruthy();
  });

  it("saves a new session and its first DNF once after an hour of inactivity, including from a compact startup preview", async () => {
    const app = createApp();
    app.markAlgLibraryCommsSeen = jest.fn();
    const date = Date.parse("2026-12-20T21:00Z");
    const original = { id: "s", name: "21 Dec 2026", solves: [{ id: "old", date, time_solve: 60 }] };
    const [preview] = app.buildCompactSessionStorage([original]);
    app.sessionStorageCache = { activeSessionId: "s", sessions: [preview] };
    const attempt = { id: "d", date: date + 3660000, DNF: true, time_solve: 40 };
    const setting = { LOCAL_SESSION_ID: "s", ATTEMPT_ID: "d" };
    app.saveNewAttempt(setting, attempt);
    app.saveNewAttempt(setting, attempt);
    await app.localDatabaseWritePromise;
    const { sessions, activeSessionId, activeSession } = app.ensureSessionStorage();
    expect(sessions).toEqual([preview, expect.objectContaining({ name: "21 Dec 2026 (2)", solves: [attempt] })]);
    expect(activeSession.id).toBe(activeSessionId);
    expect(activeSessionId).not.toBe("s");
    expect(persistSessionChangesToDatabase.mock.calls[0][0]).toEqual([expect.objectContaining({
      activeSessionId, deletedSessionIds: [], deletedSolveIds: [],
      solves: [{ sessionId: activeSessionId, solve: attempt }],
      sessions: [expect.objectContaining({ id: activeSessionId, name: "21 Dec 2026 (2)" })],
    })]);
  });

  it("keeps local and server parser results in their new sessions without changing a later explicit selection", () => {
    const date = Date.parse("2026-12-20T21:00Z");
    for (const server of [false, true]) {
      const app = createApp();
      app.hasCloudSync = () => false;
      app.markAlgLibraryCommsSeen = jest.fn();
      const old = { id: 1, name: "Custom", solves: [{ id: "a", date, time_solve: 5 }] };
      const selected = { id: "current", name: "New", solves: [] };
      app.sessionStorageCache = { activeSessionId: selected.id, sessions: [old, selected] };
      const result = { id: 7, date: date + 4000000, time_solve: 41, comm_stats: [] };
      const setting = { LOCAL_SESSION_ID: 1, SESSION_ID: 3, ATTEMPT_ID: "attempt",
        TIME_SOLVE: 41, RECORDING: { startedAt: result.date, attemptId: "attempt" } };
      app.safelyStoreSolveResult(server ? { session: { id: 3 }, saved_solve: result } :
        { commStats: [], moveTimeline: [], txt: "41.00" }, setting);
      const { sessions, activeSessionId } = app.ensureSessionStorage();
      expect(activeSessionId).toBe(selected.id);
      expect(sessions).toHaveLength(3);
      expect(sessions[0]).toBe(old);
      expect(sessions[2].name).toBe("21 Dec 2026");
      expect(sessions[2].solves[0].id).toBe(server ? 7 : "attempt");
      if (server) expect(sessions[2]).toMatchObject({ id: 3, solves: [{ session_id: 3 }] });
    }
  });

  it("shares the new server session between overlapping parses that captured the same old selection", async () => {
    const app = createApp();
    const date = Date.parse("2026-12-20T21:00Z");
    const old = { id: 9, name: "Earlier", solves: [{ id: "a", date, time_solve: 60 }] };
    app.sessionStorageCache = { activeSessionId: 9, sessions: [old] };
    app.state.remoteParserAvailable = true;
    app.hasCloudSync = () => false;
    app.createSessionOnServer = jest.fn().mockResolvedValue({ id: 10 });
    app.markAlgLibraryCommsSeen = jest.fn();
    app.persistLocalDatabaseSnapshot = jest.fn();
    const parse = (id, startedAt) => app.handle_parse_solve({
      SESSION_ID: 9, LOCAL_SESSION_ID: 9, ATTEMPT_ID: id, SOLVE: "U", TIME_SOLVE: 12,
      RECORDING: { attemptId: id, startedAt, warnings: [] },
    });
    const previousFetch = global.fetch;
    let nextId = 20;
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({
      session: { id: 10 }, saved_solve: { id: nextId++, time_solve: 12, comm_stats: [] },
    }) }));
    try {
      await Promise.all([parse("one", date + 4000000), parse("two", date + 4100000)]);
      expect(app.createSessionOnServer).toHaveBeenCalledTimes(1);
      expect(global.fetch.mock.calls.map(([, request]) => JSON.parse(request.body).SESSION_ID)).toEqual([10, 10]);
      const { sessions, activeSession } = app.ensureSessionStorage();
      expect(sessions).toHaveLength(2);
      expect(activeSession.id).toBe(10);
      expect(activeSession.solves.map((solve) => solve.id)).toEqual([20, 21]);
    } finally {
      global.fetch = previousFetch;
    }
  });

  it("uses the original session when a PB in all-time Stats is corrected or deleted", () => {
    const app = createApp();
    const [best, current, dnf] = makeSolves(3, false);
    dnf.DNF = true;
    const sessions = [{ id: "now", name: "Current", solves: [current] },
      { id: "old", name: "Earlier", archived: true, solves: [best, dnf] }];
    app.persistSessionStorage(sessions, "now", { skipDatabaseMirror: true });
    app.setState({ activeView: "stats", sessions, activeSessionId: "now", solves_stats: [current] });
    app.openSolveDetails = jest.fn();
    const view = render(app.desktop_layout());
    expect(view.getByText("1/1 successful")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "All time" }));
    view.rerender(app.desktop_layout());
    expect(view.getByText("2/3 successful")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: /Open best Total/ }));
    expect(app.openSolveDetails).toHaveBeenCalledWith(best);
    app.updateSolveRecord(best, (solve) => ({ ...solve, DNF: true }));
    expect(app.state.sessions[1].solves[0].DNF).toBe(true);
    app.updateSolveRecord(best, () => null);
    expect(app.state.sessions[1].solves).toEqual([dnf]);
    expect(app.state.sessions[0]).toBe(sessions[0]);
    expect(app.state.activeSessionId).toBe("now");
  });

  it("measures splits, phase transition, TPS, algs and pauses consistently with solve details", () => {
    const app = createApp();
    const solve = { time_solve: 15, memo_time: 5, exe_time: 10, move_count: 4, comm_stats: [
      { phase: "edge", alg: "R U", recog_time: 0, exec_time: 3 },
      { phase: "corner", alg: "D F", recog_time: 2, exec_time: 5 },
    ] };
    expect(app.measureSolve(solve)).toEqual({
      total: 15, memo: 5, exec: 10, edges: 3, corners: 7, tps: 0.4, algs: 2, pauses: 2,
    });
    expect(app.measureSolve({ ...solve, recordingContext: { warnings: ["Dropped turns"] } })).toMatchObject({
      total: 15, memo: 5, exec: 10, edges: null, corners: null, tps: null, algs: null, pauses: null,
    });
    expect(app.measureSolve({ ...solve, parseError: true, memo_time: 0, exe_time: 15 })).toMatchObject({
      total: 15, memo: 0, exec: 15, edges: null, corners: null, tps: null, algs: null, pauses: null,
    });
    expect(app.measureSolve({ ...solve, memo_time: null })).toMatchObject({ memo: null, exec: 10 });
    for (const manual of [{ manualResult: true }, { recordingContext: { parserVersion: "manual-v1" } }]) {
      expect(app.measureSolve({ ...solve, ...manual, memo_time: 0, exe_time: 15 })).toMatchObject({
        total: 15, memo: null, exec: null,
      });
    }
    expect(app.measureSolve({ ...solve, DNF: true })).toMatchObject({ total: null, memo: null, exec: null });
  });

  it("shows saved splits in Best solves and averages when every solve has a cube warning", () => {
    const app = createApp();
    const solves = makeSolves(3, false).map((solve, i) => ({
      ...solve, DNF: i === 0, recordingContext: { warnings: ["Recovered turn"] },
    }));
    app.setState({ activeView: "stats", solves_stats: solves });
    const view = render(app.desktop_layout());
    const cells = (row) => Array.from(row.children, (cell) => cell.textContent);
    const best = view.container.querySelectorAll(".solve_ranked button");
    expect(best).toHaveLength(2);
    expect(cells(best[0]).slice(2)).toEqual(["0.50", "1.50", "2.00"]);
    const metrics = Array.from(view.container.querySelectorAll(".solve_metric_table tbody tr"), cells);
    expect(metrics).toContainEqual(["Memo", "2", "0.63", "0.50"]);
    expect(metrics).toContainEqual(["Exec", "2", "1.88", "1.50"]);
  });

  it("shows the first scramble while storage opens and preserves it after startup", async () => {
    const app = createApp();
    let finishStartup;
    app.bootstrapLocalPersistence = () => new Promise((resolve) => { finishStartup = resolve; });
    app.probeRemoteParserAvailability = jest.fn();
    try {
      app.componentDidMount();
      expect(app.getActiveScramble()).toMatch(/[URFDLB]/);
      app.handle_scramble("solve");
      const chosenScramble = app.getActiveScramble();
      finishStartup();
      await app.localPersistenceReady;
      await Promise.resolve();
      expect(app.initialStatsFromLocalstorage).toHaveBeenCalled();
      expect(app.getActiveScramble()).toBe(chosenScramble);
    } finally {
      app.componentWillUnmount();
    }
  });

  it("saves all attempts to the database even when the recovery cache is limited", async () => {
    const app = createApp();
    const solves = makeSolves(450);
    app.practiceStorageHydrated = true;
    await app.persistPracticeSolves(solves);
    expect(persistPracticeSolvesToDatabase).toHaveBeenCalledWith(solves);
    expect(app.state.practiceSolves).toHaveLength(450);
    expect(JSON.parse(localStorage.getItem("practiceSolves"))).toHaveLength(300);
    expect(localStorage.getItem("practiceSolvesPending")).toBeNull();
  });

  it("keeps practice history when localStorage is full", async () => {
    const app = createApp();
    const solves = makeSolves(450);
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const storage = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    try {
      expect(await app.persistPracticeSolves(solves)).toBe(true);
      expect(persistPracticeSolvesToDatabase).toHaveBeenCalledWith(solves);
      expect(app.state.practiceSolves).toHaveLength(450);
    } finally {
      storage.mockRestore();
      warn.mockRestore();
    }
  });

  it("retains a complete recovery snapshot after a failed database save", async () => {
    const app = createApp();
    app.practiceStorageHydrated = true;
    const solves = makeSolves(450);
    persistPracticeSolvesToDatabase.mockRejectedValue(new Error("Database unavailable"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await app.persistPracticeSolves(solves)).toBe(false);
      const reloaded = createApp();
      expect(reloaded.practiceSolvesCache).toEqual(solves);
      expect(reloaded.practiceRecovery.complete).toBe(true);
      expect(app.state.practiceStorageNotice).toMatch(/queued/);
    } finally {
      warn.mockRestore();
    }
  });

  it("hydrates full history and retains attempts completed during startup", async () => {
    const fullHistory = makeSolves(450);
    localStorage.setItem("practiceSolves", JSON.stringify(fullHistory.slice(-300)));
    const app = createApp();
    const session = { id: "session-1", solves: [] };
    bootstrapLegacyStorageIntoDatabase.mockResolvedValue({ sessions: [session], activeSessionId: session.id });
    let finishHydration;
    let signalHydrationStarted;
    const hydrationStarted = new Promise((resolve) => { signalHydrationStarted = resolve; });
    bootstrapPracticeStorageIntoDatabase.mockImplementation(() => new Promise((resolve) => {
      finishHydration = resolve;
      signalHydrationStarted();
    }));
    const hydration = app.bootstrapLocalPersistence();
    app.localPersistenceReady = hydration;
    app.localDatabaseWritePromise = hydration;
    await hydrationStarted;
    const newSolve = { ...fullHistory[0], id: "new-solve" };
    const save = app.persistPracticeSolves([...app.practiceSolvesCache, newSolve]);
    finishHydration(fullHistory);
    await save;
    expect(app.state.practiceSolves).toEqual([...fullHistory, newSolve]);
    expect(persistPracticeSolvesToDatabase).toHaveBeenCalledWith([...fullHistory, newSolve]);
    expect(app.practiceStorageHydrated).toBe(true);
  });

  it("exports and restores all practice attempts and their reconstruction", async () => {
    const app = createApp();
    const solves = makeSolves(450);
    await app.persistPracticeSolves(solves);
    app.state.algReviewAttemptRecords = [{ id: "edge-1", matched: false, retries: 2 }];
    app.state.algReviewProgress = { currentIndex: 0, queue: [{ id: "edge-ab", piece_type: "edge", case_code: "AB" }] };
    app.downloadBlobFile = jest.fn();
    await app.exportSolveBackup();
    const blob = app.downloadBlobFile.mock.calls[0][0];
    const text = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(blob);
    });
    const backup = JSON.parse(text);
    expect(backup.version).toBe(4);
    expect(backup.practiceSolves).toEqual(solves);
    expect(backup.algLibrary.entries).toHaveLength(1);

    localStorage.clear();
    const restored = createApp();
    await restored.importSolveBackup({ target: { files: [{ name: "backup.json", text: async () => text }] } });
    expect(restored.state.practiceSolves).toEqual(solves);
    expect(restored.state.algReviewAttemptRecords).toEqual(app.state.algReviewAttemptRecords);
    expect(restored.state.algReviewProgress.queue).toEqual(app.state.algReviewProgress.queue);
    expect(restoreBackupToDatabase).toHaveBeenCalledWith(expect.objectContaining({ practiceSolves: solves }), expect.any(Function));
    expect(restored.state.connectionNotice).toMatch(/Backup restored/);
  });

  it("preserves practice history for old backups and clears it for an explicit empty list", async () => {
    const app = createApp();
    const solves = makeSolves(2);
    await app.persistPracticeSolves(solves);
    const oldBackup = { version: 2, sessions: [{ id: "old-session", solves: [] }] };
    const restore = async (backup) => app.importSolveBackup({
      target: { files: [{ name: "backup.json", text: async () => JSON.stringify(backup) }] },
    });
    await restore(oldBackup);
    expect(app.state.practiceSolves).toEqual(solves);
    await restore({ ...oldBackup, version: 3, practiceSolves: [] });
    expect(app.state.practiceSolves).toEqual([]);
    expect(restoreBackupToDatabase).toHaveBeenLastCalledWith(expect.objectContaining({ practiceSolves: [] }), expect.any(Function));
  });

  it("rejects malformed practice history before altering existing data", async () => {
    const app = createApp();
    const solves = makeSolves(2);
    await app.persistPracticeSolves(solves);
    app.persistSessionStorage = jest.fn();
    await app.importSolveBackup({ target: { files: [{ name: "bad.json", text: async () => JSON.stringify({
      sessions: [{ id: "session-1", solves: [] }], practiceSolves: [null],
    }) }] } });
    expect(app.persistSessionStorage).not.toHaveBeenCalled();
    expect(app.state.practiceSolves).toEqual(solves);
    expect(app.state.connectionNotice).toMatch(/invalid practice history/);
  });

  it("keeps the native picker and retry feedback inside Backup", async () => {
    const app = createApp();
    app.state.showBackupMenu = true;
    app.restoreBackupFile = jest.fn().mockRejectedValueOnce(new Error("Invalid backup.")).mockResolvedValueOnce("Backup restored.");
    const importFile = jest.spyOn(app, "importSolveBackup");
    const view = render(app.desktop_layout());
    const dialog = within(view.getByRole("dialog", { name: "Backup" }));
    const picker = dialog.getByLabelText("Restore backup");
    expect(picker.type).toBe("file");
    expect(picker.hasAttribute("accept")).toBe(false);
    const file = new File(["{}"], "saved-backup", { type: "application/octet-stream" });
    fireEvent.change(picker, { target: { files: [file] } });
    await importFile.mock.results[0].value;
    view.rerender(app.desktop_layout());
    expect(dialog.getByRole("status").textContent).toBe("Invalid backup.");
    fireEvent.change(picker, { target: { files: [file] } });
    await importFile.mock.results[1].value;
    view.rerender(app.desktop_layout());
    expect(dialog.getByRole("status").textContent).toBe("Backup restored.");
    expect(app.restoreBackupFile).toHaveBeenCalledTimes(2);
  });

  it("persists edits and deletions to the practice dataset", async () => {
    const app = createApp();
    const solves = makeSolves(2);
    await app.persistPracticeSolves(solves);
    app.state.selectedSolveDetails = solves[0];
    app.updateActiveSessionSolves = jest.fn();
    app.updateCurrentSolveRecord((solve) => ({ ...solve, dnf_reason: "Wrong Memo", DNF: true }));
    await app.localDatabaseWritePromise;
    expect(app.state.practiceSolves[0].dnf_reason).toBe("Wrong Memo");
    app.updateCurrentSolveRecord(() => null);
    await app.localDatabaseWritePromise;
    expect(app.state.practiceSolves).toEqual([solves[1]]);
    expect(app.updateActiveSessionSolves).not.toHaveBeenCalled();
  });

  it("clears durable practice history during a full reset", async () => {
    const app = createApp();
    await app.persistPracticeSolves(makeSolves(2));
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(true);
    app.handle_scramble = jest.fn();
    try {
      await app.resetLocalAppData();
      expect(persistPracticeSolvesToDatabase).toHaveBeenLastCalledWith([]);
      expect(app.practiceSolvesCache).toEqual([]);
      expect(app.state.practiceSolves).toEqual([]);
    } finally {
      confirm.mockRestore();
    }
  });

  it("computes statistics from complete sessions after cache compaction", () => {
    const app = createApp();
    const solves = makeSolves(450, false);
    const session = { id: "large-session", solves };
    app.sessionStorageCache = { sessions: [session], activeSessionId: session.id };
    localStorage.setItem("solves", "[]");
    const stats = app.initialAverages();
    expect(stats.current).toBe(450);
    expect(stats.aoAll).toBe(225.5);
    expect(stats.ao50).toBe(425.5);
    expect(stats.memo).toBe(56.38);
    expect(stats.bao12.time).toBe(6.5);
  });

  const visibleValues = (app, selector) => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(app.desktop_layout());
    return Object.fromEntries([...container.querySelectorAll(selector)].map((tile) => [
      tile.querySelector("span").textContent, tile.querySelector("strong").textContent,
    ]));
  };

  it("shows rolling averages, means and split averages under their correct labels", () => {
    const app = createApp();
    const solves = makeSolves(50, false);
    app.initialAverages(solves);
    app.state.activeView = "stats";
    app.state.solves_stats = solves;
    expect(visibleValues(app, ".stats_tile")).toEqual({ Ao5: "48.00", Ao12: "44.50", Ao50: "25.50", Mean: "25.50" });
    const view = render(app.desktop_layout());
    const rows = [...view.container.querySelectorAll(".solve_metric_table tbody tr")];
    const means = Object.fromEntries(rows.map((row) => [
      row.querySelector("th").textContent, row.querySelector(".solve_metric_mean").textContent,
    ]));
    expect(means).toMatchObject({ Memo: "6.38", Exec: "19.13" });
  });

  it("filters practise stats by mode and keeps all DNFs visible in recent attempts", () => {
    const app = createApp();
    const attempts = makeSolves(10);
    attempts[8].DNF = true;
    app.setState({ activeView: "practice", practiceTab: "stats", practiceSolves: attempts });
    const view = render(app.desktop_layout());
    const marks = () => within(view.getByRole("region", { name: "Recent attempts" }));
    expect(marks().getByText("9/10 successful")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Edges" }));
    view.rerender(app.desktop_layout());
    expect(marks().getByText("4/5 successful")).toBeTruthy();
    expect(marks().getByRole("button", { name: /DNF/ })).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Corners" }));
    view.rerender(app.desktop_layout());
    expect(marks().getByText("5/5 successful")).toBeTruthy();
    expect(app.state.practiceSolves).toEqual(attempts);
  });

  it("opens one focused drill with the user's alternate and preserves the paused queue and filters", async () => {
    const app = createApp();
    const solves = makeSolves(3, false);
    const paused = { queue: [{ id: "saved" }], currentIndex: 0 };
    const entry = { id: "edge-ab", piece_type: "edge", case_code: "AB", alg: "R U", alternate_algs: ["U R"] };
    app.loadAllLibraryEntries = jest.fn(async () => [entry]);
    app.setState({ activeView: "stats", solves_stats: solves, algReviewProgress: paused,
      algReviewGroup: "Custom", drillTargetsByType: { edge: { selectedStickers: ["UB"] } } });
    localStorage.setItem("algReviewProgress", JSON.stringify(paused));
    const view = render(app.desktop_layout());
    fireEvent.click(view.getByRole("button", { name: "Drill Edge AB" }));
    await waitFor(() => expect(app.state.drillSessionActive).toBe(true));
    expect(app.state.drillQueue).toEqual([entry]);
    app.toggleAlgReviewPeek();
    app.toggleAlgReviewPeek();
    app.advanceDrillSession({ skipped: true });
    expect(app.state.algReviewAttemptRecords[0]).toMatchObject({ mode: "alg-review", peeked: true, skipped: true });
    expect(app.state.algReviewProgress).toEqual(paused);
    expect(JSON.parse(localStorage.getItem("algReviewProgress"))).toEqual(paused);
    expect(app.state.algReviewGroup).toBe("Custom");
    expect(app.state.drillTargetsByType.edge.selectedStickers).toEqual(["UB"]);
  });

  it("launches the exact Memo deck from the selected solve and closes the dialog", async () => {
    const app = createApp();
    const [solve] = makeSolves(1, false);
    const entry = { id: "edge-ab", piece_type: "edge", case_code: "AB", memo_word: "Abbey" };
    app.loadAllLibraryEntries = jest.fn(async () => [{ ...entry, piece_type: "corner", id: "corner-ab" }, entry]);
    app.setState({ activeView: "solve", selectedSolveDetails: solve, showLastSolveDetails: true });
    const view = render(app.desktop_layout());
    const details = within(view.getByRole("dialog", { name: "Solve details" }));
    fireEvent.click(details.getByRole("button", { name: "Memo Edge AB" }));
    await waitFor(() => expect(app.state.activeView).toBe("drill"));
    expect(app.state).toMatchObject({ drillMode: "memo", focusedMemo: entry, showLastSolveDetails: false });
  });

  it.each([["next", 3], ["current", 1]])("keeps overlapping Flow %s prompt time out of recognition", (display, lead) => {
    const app = createApp();
    const entries = ["AB", "CD"].map((code) => ({ id: code, case_code: code, piece_type: "edge", memo_word: code }));
    app.markAlgLibraryCommsSeen = jest.fn();
    app.getCompletedDrillComm = jest.fn((moves) => moves.length % 2 ? null : {
      phase: "edge", parse_text: moves.length === 2 ? "AB" : "CD", alg: "R U",
    });
    app.setState({ ...app.drillQueueState(entries), drillMode: "memo-flow", drillDisplayMode: display,
      drillPromptStartedAt: 1000, drillCurrentRetryCount: 1 });
    const now = jest.spyOn(Date, "now");
    try {
      const moves = [];
      [2000, 4000, 5000, 6500].forEach((time, i) => {
        now.mockReturnValue(time);
        moves.push(i % 2 ? "U" : "R");
        app.handleDrillMoveStream(moves);
      });
      expect(app.state.algReviewAttemptRecords).toMatchObject([
        { caseCode: "AB", retries: 1, mode: "memo-flow", flowDisplay: display, recogTime: null, promptLeadTime: 1, execTime: 2 },
        { caseCode: "CD", retries: 0, mode: "memo-flow", flowDisplay: display, recogTime: null, promptLeadTime: lead, execTime: 1.5 },
      ]);
    } finally {
      now.mockRestore();
    }
  });

  it("keeps trace reads and algorithm attempts on separate retention limits", () => {
    const app = createApp();
    const algorithms = Array.from({ length: 1000 }, (_, i) => ({ id: i, caseCode: "AB", mode: "alg-review" }));
    app.setState({ algReviewAttemptRecords: algorithms });
    app.recordTraceReads(Array.from({ length: 1001 }, (_, i) => ({ mode: "trace", sticker: i === 0 ? "RF" : "FR" })));
    const saved = JSON.parse(localStorage.getItem("algReviewAttemptRecords"));
    expect(saved).toHaveLength(2000);
    expect(saved.slice(0, 1000)).toEqual(algorithms);
    expect(saved.slice(1000).every((read) => read.mode === "trace" && read.sticker === "FR")).toBe(true);
  });

  it("uses the last five practice attempts including DNFs and waits for five attempts", () => {
    const app = createApp();
    app.state.activeView = "practice";
    app.state.practiceTab = "stats";
    app.state.practiceSolves = makeSolves(4);
    expect(visibleValues(app, ".stats_tile").Ao5).toBe("--");
    app.state.practiceSolves = makeSolves(6);
    app.state.practiceSolves[5].DNF = "true";
    expect(visibleValues(app, ".stats_tile").Ao5).toBe("4.00");
    const beforeEdit = app.state.practiceSolves;
    app.practiceStorageHydrated = true;
    app.practiceSolvesCache = beforeEdit;
    app.updateSolveRecord(beforeEdit[4], (solve) => ({ ...solve, DNF: true }));
    expect(beforeEdit[4].DNF).toBe(false);
    expect(app.state.practiceSolves[4].DNF).toBe(true);
    expect(visibleValues(app, ".stats_tile").Ao5).toBe("DNF");
  });
});

describe("history result controls", () => {
  const setup = (practice = false) => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    const app = new App();
    app.setState = (update, callback) => {
      app.state = { ...app.state, ...(typeof update === "function" ? update(app.state) : update) };
      if (callback) callback();
    };
    const solve = { id: "result-test", date: 1, time_solve: 42.83, memo_time: 17.1, exe_time: 25.73, DNF: true, ...(practice ? { practice_type: "edges" } : {}) };
    let records = [solve];
    app.sessionStorageCache = { activeSessionId: "before", sessions: [
      { id: "before", name: "Morning", solves: records }, { id: "after", name: "Other", solves: [] },
    ] };
    app.persistLocalDatabaseSnapshot = jest.fn();
    app.initialStatsFromLocalstorage = jest.fn();
    app.practiceStorageHydrated = true;
    app.practiceSolvesCache = records;
    app.persistPracticeSolves = jest.fn((solves) => { records = solves; app.practiceSolvesCache = solves; });
    return { app, solve, records: () => practice ? records : app.sessionStorageCache.sessions[0].solves };
  };

  it.each([["ok", 5, false], ["plus2", 7, false], ["dnf", 5, true]])(
    "requires a manual outcome and saves %s with unmeasured splits", async (result, time, dnf) => {
      jest.useFakeTimers();
      try {
        const { app, records } = setup();
        app.state.activeSessionId = "before";
        app.state.solveScramble = "R U";
        app.handle_scramble = jest.fn();
        app.handle_onStart_timer(1000);
        app.activateSession("after");
        app.state.solveScramble = "F D";
        app.handle_onStop_timer(6000);
        jest.runOnlyPendingTimers();
        expect(app.state.solveResultEditor.result).toBe("");
        expect(records()).toHaveLength(1);
        app.updateSolveResultEditor({ result });
        await app.saveSolveResultEditor({ preventDefault: jest.fn() });
        expect(app.ensureSessionStorage().activeSessionId).toBe("after");
        expect(app.ensureSessionStorage().activeSession.solves).toEqual([]);
        expect(records()).toHaveLength(2);
        expect(records()[1]).toMatchObject({
          manualResult: true, scramble: "R U", memo_time: null, exe_time: null, time_solve: time, DNF: dnf,
        });
      } finally {
        jest.useRealTimers();
      }
    }
  );

  it.each([[false, false], [true, false], [false, true], [true, true]])(
    "saves a scored GAN solve with warnings and immediately accepts another start (DNF %s, practice %s)",
    (dnf, practice) => {
      localStorage.clear();
      const { app, records } = setup(practice);
      const warnings = [
        "A recovered turn has uncertain timing.",
        "The start cube state disagrees with the recorded turns.",
        "The finish cube state disagrees with the recorded turns.",
      ];
      const setting = {
        ATTEMPT_ID: "scored", LOCAL_SESSION_ID: "before", SOLVE: "U", SCRAMBLE: "U'",
        TIME_SOLVE: "189.75", MEMO: "90", PRACTICE_MODE: practice, PRACTICE_TYPE: practice ? "edges" : null,
        RECORDING: { attemptId: "scored", startedAt: 10, warnings },
      };
      buildLocalSolveResult.mockReturnValueOnce({
        DNF: dnf, success: !dnf, txt: dnf ? "DNF(3:09.75)" : "3:09.75", commStats: [], moveTimeline: [],
      });
      app.state.remoteParserAvailable = true;
      app.handle_parse_solve(setting);
      expect(app.state.solveResultEditor).toBeNull();
      expect(localStorage.getItem("pendingResult")).toBeNull();
      expect(records()).toHaveLength(2);
      expect(records()[1]).toMatchObject({
        id: "scored", time_solve: 189.75, DNF: dnf, recordingContext: { warnings }, manualResult: false,
      });
      expect(app.handle_onStart_timer(200000)).toBe(true);
    }
  );

  it("recovers an already scored warning-only draft once, without reopening the old dialog", async () => {
    localStorage.clear();
    const { app, records } = setup();
    const recording = { attemptId: "draft", startedAt: 60000, warnings: ["Uncertain timing"] };
    const setting = { ATTEMPT_ID: "draft", LOCAL_SESSION_ID: "one", SOLVE: "R", RECORDING: recording };
    const solve = { id: "draft", time_solve: 189.75, DNF: true, recordingContext: recording };
    localStorage.setItem("pendingResult", JSON.stringify({ setting, solve }));
    app.sessionStorageCache = { sessions: [{ id: "one", name: "Current", solves: records() }], activeSessionId: "one" };
    app.recoverUnfinishedResults();
    await app.localDatabaseWritePromise;
    expect(app.state.solveResultEditor).toBeNull();
    expect(records()[1]).toEqual(solve);
    expect(localStorage.getItem("pendingResult")).toBeNull();
    app.recoverUnfinishedResults();
    expect(records()).toHaveLength(2);
  });

  it("still asks for a result if the parser failed to score the recording", () => {
    localStorage.clear();
    const { app, records } = setup();
    buildLocalSolveResult.mockImplementationOnce(() => { throw new Error("Missing case"); });
    app.runLocalParse({ ATTEMPT_ID: "failed", SOLVE: "U", TIME_SOLVE: "12.00", RECORDING: { warnings: [] } });
    expect(app.state.solveResultEditor.solve.parseError).toBe("Missing case");
    expect(records()).toHaveLength(1);
    localStorage.clear();
  });

  it("freezes the session, settings and mode while accepting a final GAN turn exactly once", () => {
    jest.useFakeTimers();
    const clock = jest.spyOn(Date, "now").mockReturnValue(500);
    try {
      const { app } = setup();
      Object.assign(app.state, { activeView: "solve", activeSessionId: "before", solveScramble: "U", gan: true });
      app.state.parse_settings.PARITY_EDGE_PARTNER = "UR";
      app.handle_scramble = jest.fn();
      app.handle_parse_solve = jest.fn();
      app.newMovesNotation("U", { serial: 255 });
      expect(app.handle_onStart_timer(1000)).toBe(true);
      app.handle_onStop_timer(6000);
      app.handle_onStop_timer(6000);
      expect(app.handle_onStart_timer(6070)).toBe(false);
      app.state.parse_settings.PARITY_EDGE_PARTNER = "UB";
      Object.assign(app.state, { activeView: "practice", activeSessionId: "after" });
      clock.mockReturnValue(6080);
      app.newMovesNotation("U'", { serial: 0 });
      jest.advanceTimersByTime(401);
      expect(app.handle_parse_solve).toHaveBeenCalledTimes(1);
      expect(app.handle_parse_solve.mock.calls[0][0]).toMatchObject({
        SOLVE: "U'", SCRAMBLE: "U", PARITY_EDGE_PARTNER: "UR", PRACTICE_MODE: false,
        LOCAL_SESSION_ID: "before", RECORDING: { stoppedAt: 6000, finishedAt: 6080, warnings: [] },
      });
      expect(app.handle_onStart_timer(6500)).toBe(true);
    } finally {
      clock.mockRestore();
      jest.useRealTimers();
    }
  });

  it("recovers a pending manual time and handles interrupted remote requests locally, once", async () => {
    localStorage.clear();
    const { app } = setup();
    const setting = { ATTEMPT_ID: "manual", LOCAL_SESSION_ID: "one", SOLVE: "", TIME_SOLVE: "4.14", MEMO: null,
      RECORDING: { attemptId: "manual", parserVersion: "manual-v1", warnings: [] } };
    app.askForAttemptResult(setting);
    const reopened = setup().app;
    const session = { id: "one", solves: [{ id: "already-saved" }] };
    reopened.ensureSessionStorage = () => ({ activeSessionId: "one", sessions: [session] });
    reopened.runLocalParse = jest.fn();
    localStorage.setItem("pendingParse:pending", JSON.stringify({ ...setting, ATTEMPT_ID: "pending" }));
    localStorage.setItem("pendingParse:old", JSON.stringify({ ...setting, ATTEMPT_ID: "already-saved" }));
    reopened.recoverUnfinishedResults();
    expect(reopened.state.solveResultEditor.solve).toMatchObject({ time_solve: 4.14, manualResult: true });
    expect(reopened.runLocalParse).toHaveBeenCalledTimes(1);
    reopened.updateSolveResultEditor({ result: "ok" });
    await reopened.saveSolveResultEditor({ preventDefault: jest.fn() });
    expect(localStorage.getItem("pendingResult")).toBeNull();
    expect(localStorage.getItem("pendingParse:pending")).toBeNull();
    expect(localStorage.getItem("pendingParse:old")).toBeNull();
  });

  it("does not reopen a paused drill after leaving the view while the library loads", async () => {
    const { app } = setup();
    const row = { id: "ab", piece_type: "edge", case_code: "AB", alg: "R U" };
    app.state.algReviewProgress = { queue: [row], currentIndex: 0 };
    app.state.activeView = "drill";
    app.hydrateAlgReviewProgressEntries = jest.fn().mockResolvedValue({ queue: [row] });
    const resumed = app.resumeAlgReviewProgress();
    app.state.activeView = "solve";
    await resumed;
    expect(app.state.drillSessionActive).toBe(false);
    expect(app.state.drillLoading).toBe(false);
    expect(app.state.algReviewProgress.queue).toEqual([row]);
  });

  it("keeps the paused queue intact until restored case references resolve", async () => {
    const { app } = setup();
    app.state.algReviewProgress = { queue: [{ piece_type: "edge", case_code: "AB" }], currentIndex: 0 };
    app.hydrateAlgReviewProgressEntries = async (p) => p;
    await app.resumeAlgReviewProgress();
    expect(app.state.drillSessionActive).toBe(false);
    expect(app.state.algReviewProgress.queue[0].case_code).toBe("AB");
    expect(app.state.drillLoading).toBe(false);
  });

  it("discards only abandoned or drill turns when switching views", () => {
    const { app } = setup();
    app.state.activeView = "solve";
    app.state.cube_moves = ["R"];
    app.recordingEvents = [{ move: "R" }];
    app.componentDidUpdate({}, { ...app.state, activeView: "drill" });
    expect(app.state.cube_moves).toEqual([]);
    expect(app.recordingEvents).toEqual([]);
    app.state.finishingAttempt = true;
    app.state.cube_moves = ["U"];
    app.componentDidUpdate({}, { ...app.state, activeView: "drill" });
    expect(app.state.cube_moves).toEqual(["U"]);
  });

  it("uses the recorded buffers and falls back to current buffers for legacy solves", () => {
    jest.useFakeTimers();
    try {
      const { app } = setup();
      const solve = { scramble: "U", cube_orientation: "white-green",
        recordingContext: { settings: { PARITY_EDGE_PARTNER: "UR", CORNER_BUFFER: "UBR" } } };
      app.state.parse_settings = { ...app.state.parse_settings, PARITY_EDGE_PARTNER: "UB", CUBE_OREINTATION: "red-blue" };
      app.scheduleSolveRecommendation(solve);
      jest.runOnlyPendingTimers();
      expect(buildRecommendedSolve).toHaveBeenLastCalledWith(solve, solve.recordingContext.settings, expect.any(Object));
      const legacy = { scramble: "U", cube_orientation: "white-green" };
      app.scheduleSolveRecommendation(legacy, {});
      jest.runOnlyPendingTimers();
      expect(buildRecommendedSolve).toHaveBeenLastCalledWith(
        legacy,
        expect.objectContaining({ PARITY_EDGE_PARTNER: "UB" }), expect.any(Object)
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([false, true])("annotates history without opening details (practice=%s)", async (practice) => {
    const { app, solve, records } = setup(practice);
    app.openSolveResultEditor(solve);
    app.updateSolveResultEditor({ category: "Wrong Exec", stage: "Corner" });
    await app.saveSolveResultEditor({ preventDefault: jest.fn() });
    expect(records()[0]).toMatchObject({ DNF: true, dnf_reason: "Wrong Corner Exec" });
    expect(app.state.showLastSolveDetails).toBe(false);
    app.openSolveResultEditor(records()[0]);
    expect(app.state.solveResultEditor).toMatchObject({ result: "dnf", category: "Wrong Exec", stage: "Corner" });
    app.updateSolveResultEditor({ category: "" });
    await app.saveSolveResultEditor({ preventDefault: jest.fn() });
    expect(records()[0]).toMatchObject({ DNF: true, dnf_reason: "" });
    app.openSolveResultEditor(records()[0]);
    app.updateSolveResultEditor({ result: "plus2" });
    await app.saveSolveResultEditor({ preventDefault: jest.fn() });
    expect(records()[0]).toMatchObject({ DNF: false, time_solve: 44.83, exe_time: 25.73 });
  });

  it("opens result options from the time and solve details from the compact split", () => {
    const { app, solve } = setup();
    app.openSolveDetails = jest.fn();
    const row = render(app.renderHistorySolve(solve));
    const time = row.getByRole("button", { name: /^adjust result/i });
    const details = row.getByRole("button", { name: /^open solve details.*memo 17\.10.*exec 25\.73/i });
    expect(row.getAllByRole("button")).toHaveLength(2);
    expect(row.getByText("DNF", { exact: true })).toBeTruthy();
    expect(row.container.textContent).not.toMatch(/add reason|⌄|›/i);
    const split = details.querySelector(".history_split_times");
    expect(split.textContent).toMatch(/^17\.10\s*\|\s*25\.73$/);
    fireEvent.click(time);
    expect(app.state.solveResultEditor.solve).toBe(solve);
    expect(app.openSolveDetails).not.toHaveBeenCalled();
    app.state.solveResultEditor = null;
    fireEvent.click(split);
    expect(app.openSolveDetails).toHaveBeenCalledWith(solve);
    expect(app.state.solveResultEditor).toBeNull();
  });

  it("lets a successful solve be marked DNF and annotated in one dialog", () => {
    const { app, solve, records } = setup();
    solve.DNF = false;
    app.state.activeView = "history";
    app.state.solves_stats = [solve];
    const view = render(app.desktop_layout());
    fireEvent.click(view.getByRole("button", { name: /^adjust result/i }));
    view.rerender(app.desktop_layout());
    const dialog = within(view.getByRole("dialog", { name: "Solve result" }));
    expect(dialog.queryByRole("combobox", { name: "DNF reason" })).toBeNull();
    fireEvent.click(dialog.getByRole("radio", { name: "DNF" }));
    view.rerender(app.desktop_layout());
    fireEvent.change(dialog.getByRole("combobox", { name: "DNF reason" }), { target: { value: "Forgot Memo" } });
    view.rerender(app.desktop_layout());
    fireEvent.change(dialog.getByRole("combobox", { name: "Stage" }), { target: { value: "Edge" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(records()[0]).toMatchObject({ DNF: true, dnf_reason: "Forgot Edge Memo", time_solve: 42.83 });
  });

  it("retains a legacy DNF reason until the result changes", async () => {
    const { app, solve, records } = setup();
    solve.dnf_reason = "Wrong Memo";
    app.openSolveResultEditor(solve);
    await app.saveSolveResultEditor({ preventDefault: jest.fn() });
    expect(records()[0].dnf_reason).toBe("Wrong Memo");
    app.openSolveResultEditor(records()[0]);
    app.updateSolveResultEditor({ result: "ok" });
    await app.saveSolveResultEditor({ preventDefault: jest.fn() });
    expect(records()[0]).toMatchObject({ DNF: false, dnf_reason: "", time_solve: 42.83 });
  });

  it.each([false, true])("keeps a replay suggestion separate until confirmed (practice=%s)", async (practice) => {
    const { app, solve, records } = setup(practice);
    const confirmation = { version: 1, turnNumber: 25, remove: ["R'"], insert: ["R"] };
    const suggestion = { category: "Wrong Exec", stage: "", label: "Turn 25", confirmation };
    app.openSolveResultEditor(solve, suggestion);
    expect(app.state.solveResultEditor.category).toBe("Wrong Exec");
    expect(solve.dnf_confirmation).toBeUndefined();
    expect(solve.dnf_reason).toBeUndefined();
    await app.saveSolveResultEditor({ preventDefault: jest.fn() });
    expect(records()[0]).toMatchObject({ DNF: true, dnf_reason: "Wrong Exec", dnf_confirmation: confirmation });

    app.openSolveResultEditor(records()[0]);
    app.updateSolveResultEditor({ category: "Forgot Memo", stage: "Edge" });
    await app.saveSolveResultEditor({ preventDefault: jest.fn() });
    expect(records()[0]).toMatchObject({ DNF: true, dnf_reason: "Forgot Edge Memo", dnf_confirmation: null });
    app.openSolveResultEditor(records()[0], suggestion);
    expect(app.state.solveResultEditor).toMatchObject({ category: "Forgot Memo", stage: "Edge", suggestion: null });
  });

  it("keeps the editor open until its result write finishes", async () => {
    const { app, solve } = setup();
    let finish;
    app.localDatabaseWritePromise = new Promise((resolve) => { finish = resolve; });
    app.openSolveResultEditor(solve);
    const saving = app.saveSolveResultEditor({ preventDefault: jest.fn() });
    expect(app.state.solveResultSaving).toBe(true);
    expect(app.state.solveResultEditor).not.toBeNull();
    finish();
    await saving;
    expect(app.state.solveResultEditor).toBeNull();
    expect(app.state.solveResultSaving).toBe(false);
  });

  it("rendering the legacy table leaves chronological history intact", () => {
    const { app, solve } = setup();
    const records = [solve, { ...solve, id: "second", date: 2 }];
    app.renderTableData(records);
    expect(records.map((record) => record.id)).toEqual(["result-test", "second"]);
  });

  it("clearing a reason in the legacy handler also preserves an automatic DNF", () => {
    const { app, solve, records } = setup();
    app.state.selectedSolveDetails = solve;
    app.clearSelectedSolveDnfReason();
    expect(records()[0].DNF).toBe(true);
  });
});

describe("library memo search and saved filters", () => {
  const createApp = () => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    const app = new App();
    app.setState = (update, callback) => {
      app.state = { ...app.state, ...(typeof update === "function" ? update(app.state) : update) };
      if (callback) callback();
    };
    return app;
  };
  const save = (app) => app.saveLibraryFilter({ preventDefault: jest.fn() });
  beforeEach(() => localStorage.clear());

  it("looks up a comm mid-trace and resumes keyboard answers on the same target", async () => {
    const app = createApp();
    app.setState({ activeView: "drill", drillMode: "trace", algLibrarySearch: "Lamp" });
    app.loadAllLibraryEntries = jest.fn().mockResolvedValue([
      { piece_type: "edge", case_code: "SM", memo_word: "Sam", alg: "R U" },
    ]);
    const view = render(app.desktop_layout());
    fireEvent.click(view.getByRole("button", { name: "Reveal" }));
    const revealed = view.getByRole("group", { name: "Letter pad" }).querySelector('[aria-current="true"]');
    const letter = revealed.textContent;
    const trigger = view.getByRole("button", { name: "Look up comms" });
    trigger.focus();
    fireEvent.click(trigger);
    view.rerender(app.desktop_layout());

    const dialog = within(view.getByRole("dialog", { name: "Look up comms" }));
    const input = dialog.getByRole("searchbox");
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: letter });
    fireEvent.change(input, { target: { value: "Sam" } });
    expect(await dialog.findByText("R U")).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Close look up comms" }));
    view.rerender(app.desktop_layout());

    expect(view.queryByRole("dialog")).toBeNull();
    expect(app.state.algLibrarySearch).toBe("Lamp");
    expect(revealed.isConnected && revealed.getAttribute("aria-current")).toBe("true");
    expect(document.activeElement).toBe(trigger);
    fireEvent.keyDown(document.activeElement, { key: letter });
    expect(view.getByText("0/1 first try")).toBeTruthy();
  });

  it("searches memo words without relaxing the selected group", () => {
    const app = createApp();
    const entries = [
      { id: "a", piece_type: "edge", case_code: "AB", memo_word: "Abe Lincoln", category: "4-Mover" },
      { id: "b", piece_type: "edge", case_code: "CD", memo_word: "Lincoln", category: "U-Swap" },
    ];
    expect(app.filterAlgLibraryEntries(entries, { search: "  LINCOLN  ", group: "4-Mover" }).map((e) => e.id)).toEqual(["a"]);
    expect(app.filterAlgLibraryEntries(entries, { search: "AB", group: "4-Mover" }).map((e) => e.id)).toEqual(["a"]);
  });

  it("saves, updates, applies and deletes a named filter across reloads", () => {
    const app = createApp();
    app.setState({ algLibraryPieceType: "edge", algLibraryGroup: "4-Mover", algLibrarySearch: "Abe" });
    app.openSaveLibraryFilter();
    app.setState({ libraryFilterName: "Quick edges" });
    save(app);
    const restored = createApp();
    expect(restored.state).toMatchObject({ algLibraryPieceType: "edge", algLibraryGroup: "4-Mover", algLibrarySearch: "Abe" });
    restored.setState({ libraryFilterName: "Quick edges", algLibrarySearch: "" });
    save(restored);
    expect(restored.state.algLibrarySavedFilters).toHaveLength(1);
    restored.setState({ algLibraryPieceType: "corner", algLibraryGroup: "all" });
    restored.applySavedLibraryFilter(restored.state.algLibrarySavedFilters[0]);
    expect(restored.state).toMatchObject({ algLibraryPieceType: "edge", algLibraryGroup: "4-Mover", algLibrarySearch: "" });
    restored.deleteSavedLibraryFilter(restored.state.algLibrarySavedFilters[0].id);
    expect(createApp().state.algLibrarySavedFilters).toEqual([]);
  });

  it("does not discard the saved filter when storage is unavailable", () => {
    const app = createApp();
    app.setState({ libraryFilterName: "Edges" });
    save(app);
    const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Quota"); });
    try {
      app.deleteSavedLibraryFilter(app.state.algLibrarySavedFilters[0].id);
      expect(app.state.algLibrarySavedFilters).toHaveLength(1);
      expect(app.state.libraryFilterError).toMatch(/could not be saved/);
    } finally { setItem.mockRestore(); }
  });

  it("ignores an earlier type response after a newer filter request", async () => {
    const app = createApp();
    app.ensureBundledAlgLibraryLoaded = jest.fn(() => Promise.resolve());
    app.buildRecentAlgLibraryMatches = jest.fn(() => Promise.resolve([]));
    let first;
    getAlgLibraryEntries.mockReset()
      .mockImplementationOnce(() => new Promise((resolve) => { first = resolve; }))
      .mockResolvedValueOnce({ entries: [{ id: "corner-ab", piece_type: "corner", case_code: "AB" }] });
    const oldRequest = app.refreshAlgLibraryEntries({ pieceType: "edge" });
    await Promise.resolve();
    app.setState({ algLibraryPieceType: "corner" });
    await app.refreshAlgLibraryEntries({ pieceType: "corner" });
    first({ entries: [{ id: "edge-ab", piece_type: "edge", case_code: "AB" }] });
    await oldRequest;
    expect(app.state.algLibraryEntries.map((entry) => entry.id)).toEqual(["corner-ab"]);
  });
});

describe("library filters in backups", () => {
  beforeEach(() => { localStorage.clear(); window.matchMedia = jest.fn().mockReturnValue({ matches: false }); });

  it("backs up filters and preserves them when restoring an older backup", async () => {
    const app = new App();
    app.setState = (update, callback) => {
      app.state = { ...app.state, ...(typeof update === "function" ? update(app.state) : update) };
      if (callback) callback();
    };
    app.state.algLibrarySavedFilters = [{ id: "quick", name: "Quick edges", filters: { pieceType: "edge", group: "4-Mover", search: "Abe" } }];
    app.downloadBlobFile = jest.fn();
    app.ensureSessionStorage = jest.fn(() => ({ sessions: [{ id: "s", solves: [] }], activeSessionId: "s" }));
    app.persistSessionStorage = jest.fn();
    app.initialStatsFromLocalstorage = jest.fn();
    app.refreshAlgLibrarySummary = jest.fn(() => Promise.resolve());
    app.syncSessionsWithCloud = jest.fn(() => Promise.resolve());
    getBackupAlgLibraryEntries.mockResolvedValue([]);
    await app.exportSolveBackup();
    const blob = app.downloadBlobFile.mock.calls[0][0];
    const text = await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(blob); });
    const backup = JSON.parse(text);
    expect(backup.libraryPreferences.saved[0].name).toBe("Quick edges");
    delete backup.practiceSolves;
    app.state.algLibrarySavedFilters = [];
    const restore = (data) => app.importSolveBackup({ target: { files: [{ name: "filters.json", text: async () => JSON.stringify(data) }] } });
    await restore(backup);
    expect(app.state.algLibrarySavedFilters[0].name).toBe("Quick edges");
    delete backup.libraryPreferences;
    await restore(backup);
    expect(app.state.algLibrarySavedFilters[0].name).toBe("Quick edges");
    await restore({ ...backup, libraryPreferences: { version: 1, saved: [] } });
    expect(app.state.algLibrarySavedFilters).toEqual([]);
  });
});

describe("menu app updates", () => {
  let app;

  beforeEach(() => {
    localStorage.clear();
    getAppUpdate.mockReset();
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    app = new App();
    app.setState = (update, callback) => {
      app.state = { ...app.state, ...(typeof update === "function" ? update(app.state) : update) };
      if (callback) callback();
    };
    app.setState({ activeView: "alg-library", showMenu: true });
    app.ensureSessionStorage = () => ({ sessions: [], activeSessionId: null });
    app.downloadBlobFile = jest.fn();
    app.exportAlgLibrary = jest.fn().mockResolvedValue({});
    app.reloadUpdatedApp = jest.fn();
    getBackupAlgLibraryEntries.mockResolvedValue([]);
  });

  it("checks once across repeated taps and keeps the current release open without downloads", async () => {
    let finishCheck;
    getAppUpdate.mockReturnValue(new Promise((resolve) => { finishCheck = resolve; }));
    const firstTap = app.refreshAppWithoutClearingData();
    const secondTap = app.refreshAppWithoutClearingData();
    expect(app.state.appUpdateBusy).toBe(true);
    expect(app.state.showMenu).toBe(true);
    expect(getAppUpdate).toHaveBeenCalledTimes(1);

    finishCheck(null);
    await Promise.all([firstTap, secondTap]);
    expect(app.state.appUpdateBusy).toBe(false);
    expect(app.state.appUpdateMessage).toMatch(/up.to.date|latest/i);
    expect(app.state.showMenu).toBe(true);
    expect(app.downloadBlobFile).not.toHaveBeenCalled();
    expect(app.exportAlgLibrary).not.toHaveBeenCalled();
    expect(app.reloadUpdatedApp).not.toHaveBeenCalled();
  });

  it("offers a retry after a failed check without reloading or exporting data", async () => {
    getAppUpdate.mockRejectedValueOnce(new Error("Could not reach the update server.")).mockResolvedValueOnce(null);
    await app.refreshAppWithoutClearingData();
    expect(app.state.showMenu).toBe(true);
    expect(app.state.appUpdateMessage).toMatch(/could not reach the update server/i);
    expect(app.state.appUpdateBusy).toBe(false);
    expect(app.downloadBlobFile).not.toHaveBeenCalled();
    expect(app.exportAlgLibrary).not.toHaveBeenCalled();
    expect(app.reloadUpdatedApp).not.toHaveBeenCalled();
    await app.refreshAppWithoutClearingData();
    expect(getAppUpdate).toHaveBeenCalledTimes(2);
    expect(app.state.appUpdateMessage).toMatch(/up.to.date|latest/i);
  });

  it("requires a saved recovery copy before updating with incomplete history", async () => {
    const activate = jest.fn();
    getAppUpdate.mockResolvedValue(activate);
    app.historyOpenFailed = { missing: true };
    app.pendingSessionWrites = [{ solves: [] }];
    const blob = new Blob(["private"]);
    createRecoveryArchive.mockResolvedValueOnce({ blob, name: "recovery.json", warnings: [], stillCurrent: () => true });
    const confirm = jest.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      await app.refreshAppWithoutClearingData();
      expect(app.downloadBlobFile).toHaveBeenCalledWith(blob, "recovery.json");
      expect(activate).not.toHaveBeenCalled();
      await app.refreshAppWithoutClearingData();
      expect(activate).not.toHaveBeenCalled();
      await app.refreshAppWithoutClearingData();
      expect(activate).toHaveBeenCalledTimes(1);
      expect(app.reloadUpdatedApp).toHaveBeenCalledTimes(1);
      expect(app.pendingSessionWrites).toHaveLength(1);
    } finally {
      confirm.mockRestore();
    }
  });

  it("never reloads after a partial capture or changes during activation", async () => {
    app.historyOpenFailed = { missing: true };
    const activate = jest.fn(() => { app.pendingSessionWrites = [{ solves: [] }]; });
    getAppUpdate.mockResolvedValue(activate);
    createRecoveryArchive.mockResolvedValueOnce({ warnings: ["Missing files"] });
    await app.refreshAppWithoutClearingData();
    expect(app.state.appUpdateMessage).toMatch(/partial recovery/i);
    expect(activate).not.toHaveBeenCalled();
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(true);
    try {
      createRecoveryArchive.mockResolvedValueOnce({ warnings: [], stillCurrent: () => true });
      await app.downloadLocalBackup();
      await app.refreshAppWithoutClearingData();
      expect(activate).toHaveBeenCalledTimes(1);
      expect(app.reloadUpdatedApp).not.toHaveBeenCalled();
      expect(app.state.appUpdateMessage).toMatch(/data changed/i);
    } finally {
      confirm.mockRestore();
    }
  });

  it("backs up but does not reload while edits are still waiting for the database", async () => {
    const activate = jest.fn();
    getAppUpdate.mockResolvedValue(activate);
    app.pendingSessionWrites = [{ solves: [] }];
    await app.refreshAppWithoutClearingData();
    expect(app.downloadBlobFile).toHaveBeenCalledTimes(1);
    expect(activate).not.toHaveBeenCalled();
    expect(app.reloadUpdatedApp).not.toHaveBeenCalled();
    expect(app.state.appUpdateMessage).toMatch(/unsaved changes/i);
  });

  it("downloads one complete JSON backup before activating the release", async () => {
    let finishWrite;
    let finishActivation;
    app.localDatabaseWritePromise = new Promise((resolve) => { finishWrite = resolve; });
    const libraryEntry = { id: "edge-ab", alg: "R U R'", memo_word: "Test", alternate_algs: ["R U2 R'"] };
    getBackupAlgLibraryEntries.mockResolvedValue([libraryEntry]);
    const session = { id: "s", solves: [{ id: "solve", scramble: "R2", comm_stats: [{ phase: "edge" }] }] };
    app.ensureSessionStorage = () => ({ sessions: [session], activeSessionId: session.id });
    const activation = new Promise((resolve) => { finishActivation = resolve; });
    let startedActivation;
    const activating = new Promise((resolve) => { startedActivation = resolve; });
    getAppUpdate.mockResolvedValue(() => {
      startedActivation();
      return activation;
    });

    const updating = app.refreshAppWithoutClearingData();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(app.downloadBlobFile).not.toHaveBeenCalled();
    expect(app.state.appUpdateMessage).toMatch(/reading solve history/i);
    finishWrite();
    await activating;
    expect(app.downloadBlobFile).toHaveBeenCalledTimes(1);
    const [blob, name] = app.downloadBlobFile.mock.calls[0];
    expect(name).toMatch(/pre-update.*\.json$/);
    const text = await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(blob); });
    const backup = JSON.parse(text);
    expect(backup.sessions).toEqual([session]);
    expect(backup.algLibrary.entries).toEqual([libraryEntry]);
    expect(backup.algLibraryEntries).toBeUndefined();
    expect(app.exportAlgLibrary).not.toHaveBeenCalled();
    expect(app.reloadUpdatedApp).not.toHaveBeenCalled();
    finishActivation();
    await updating;
    expect(app.reloadUpdatedApp).toHaveBeenCalledTimes(1);
  });

  it("ends a blocked backup and lets the user retry without triggering a late download or reload", async () => {
    const realTimeout = window.setTimeout;
    const timeout = jest.spyOn(window, "setTimeout").mockImplementation((callback, delay) =>
      realTimeout(callback, delay === 60000 ? 5 : delay));
    try {
      let unblock;
      app.localPersistenceReady = new Promise((resolve) => { unblock = resolve; });
      const activate = jest.fn();
      getAppUpdate.mockResolvedValue(activate);
      await app.refreshAppWithoutClearingData();
      expect(app.state.appUpdateMessage).toMatch(/close other JBLD windows/i);
      expect(app.state.appUpdateBusy).toBe(false);
      unblock();
      await Promise.resolve();
      expect(app.downloadBlobFile).not.toHaveBeenCalled();
      expect(activate).not.toHaveBeenCalled();
      await app.refreshAppWithoutClearingData();
      expect(app.reloadUpdatedApp).toHaveBeenCalledTimes(1);
    } finally {
      timeout.mockRestore();
    }
  });

  it("keeps the installed app open when the full library cannot be read", async () => {
    const activate = jest.fn();
    getAppUpdate.mockResolvedValue(activate);
    getBackupAlgLibraryEntries.mockRejectedValueOnce(new Error("Algorithm database unavailable."));
    await app.refreshAppWithoutClearingData();
    expect(app.state.appUpdateMessage).toMatch(/algorithm database unavailable/i);
    expect(app.downloadBlobFile).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
  });

  it("does not reload over a solve started during activation or the last Bluetooth event", async () => {
    getAppUpdate.mockResolvedValue(async () => { app.attempt = { startedAt: 50 }; });
    await app.refreshAppWithoutClearingData();
    expect(app.reloadUpdatedApp).not.toHaveBeenCalled();
    expect(app.state.appUpdateMessage).toMatch(/finish the current solve/i);
    app.attempt.stoppedAt = 500;
    await app.refreshAppWithoutClearingData();
    expect(getAppUpdate).toHaveBeenCalledTimes(1);
    await expect(app.restoreBackupFile({})).rejects.toThrow(/finish the current solve/i);
  });

  it("stays in the menu when installation fails", async () => {
    getAppUpdate.mockResolvedValue(jest.fn().mockRejectedValue(new Error("Installation failed.")));
    await app.refreshAppWithoutClearingData();
    expect(app.state.appUpdateBusy).toBe(false);
    expect(app.state.appUpdateMessage).toMatch(/installation failed/i);
    expect(app.state.showMenu).toBe(true);
    expect(app.reloadUpdatedApp).not.toHaveBeenCalled();
  });
});
