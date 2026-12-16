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
const { normalizeForOrientation, buildLocalCommAnalysis, getOrientationData, orientationRotationSequences } = require("./localCommParser");
const { buildRecommendedSolve, traceMemoTargetsFromSlotMap } = require("./solveRecommender");

const settings = { LETTER_PAIRS_DICT: JSON.stringify(DEFAULT_LETTER_PAIRS) };
const reportedScramble = "U2 B' R' F' U2 D' R' U2 R B' R2 U2 F2 D' L2 F2 L2 F2 U R2 D2 R2";

function solvedMapForPieces(pieces) {
  const rotateLeft = (value, amount) => value.slice(amount) + value.slice(0, amount);
  return pieces.reduce((map, piece) => {
    for (let index = 0; index < piece.length; index += 1) {
      const sticker = rotateLeft(piece, index);
      map[sticker] = sticker;
    }
    return map;
  }, {});
}

function placePiece(slotMap, slot, piece, orientation = 0) {
  const rotateLeft = (value, amount) => value.slice(amount) + value.slice(0, amount);
  const orientedPiece = rotateLeft(piece, orientation);
  for (let index = 0; index < slot.length; index += 1) {
    slotMap[rotateLeft(slot, index)] = rotateLeft(orientedPiece, index);
  }
}

describe("solveRecommender", () => {
  it.each([
    ["UB", ["PB", "OF", "NW", "HA", "XD", "UD"], ["D"]],
    ["UR", ["PB", "OF", "NW", "HB", "AX", "AD", "UD"], ["B", "A", "D"]],
  ])("leaves exactly the chosen UF/%s swap for parity on the reported scramble", (partner, pairs, breaks) => {
    const solve = buildRecommendedSolve({ scramble: reportedScramble }, { ...settings, PARITY_EDGE_PARTNER: partner });
    expect(solve.edgePairs).toEqual(pairs);
    expect(solve.cycleBreaks.edges).toEqual(breaks);
    expect(solve.cornerPairs).toEqual(["AV", "IU", "TX"]);
    expect(solve.parity.target).toBe("N");

    const cube = new KPuzzle(experimentalCube3x3x3KPuzzle);
    const { scrambleTokens } = normalizeForOrientation(reportedScramble, "", "yellow-green");
    const library = getBundledAlgLibraryEntries();
    const moves = solve.edgePairs.map((code) => library.find((entry) => entry.id === `edge-${code.toLowerCase()}`).alg);
    for (const move of Alg.fromString([...scrambleTokens, ...moves].join(" ")).experimentalLeafMoves()) cube.applyMove(move);
    const expected = new KPuzzle(experimentalCube3x3x3KPuzzle).state.EDGES;
    const partnerIndex = partner === "UB" ? 2 : 1;
    expect(cube.state.EDGES.orientation).toEqual(expected.orientation);
    const permutation = expected.permutation.slice();
    [permutation[0], permutation[partnerIndex]] = [permutation[partnerIndex], permutation[0]];
    expect(cube.state.EDGES.permutation).toEqual(permutation);
  });

  it("opens with a break when the UB edge is already in the UF buffer on parity", () => {
    const solve = { scramble: "U2 D", cube_orientation: "white-green" };
    const result = buildRecommendedSolve(solve, { ...settings, PARITY_EDGE_PARTNER: "UB" });
    const opening = result.edgePairTargets[0][0];
    expect(opening).toMatchObject({ isCycleBreak: true, cycleBreakIndex: 0 });
    const choices = opening.choices.map(({ sticker }) => sticker);
    expect(choices).toEqual(expect.arrayContaining(["UR", "RU"]));
    expect(choices).not.toContain("UF");
    expect(choices).not.toContain("UB");
    const alternate = buildRecommendedSolve(solve, { ...settings, PARITY_EDGE_PARTNER: "UB" }, { cycleBreakOverrides: { edges: ["RU"] } });
    expect(alternate.edgePairTargets[0][0]).toMatchObject({ sticker: "RU", letter: "M", isCycleBreak: true });
  });

  it("traces UB normally on even scrambles", () => {
    const solve = { scramble: "U2", cube_orientation: "white-green" };
    const result = buildRecommendedSolve(solve, settings);
    expect(result.parity).toBeNull();
    expect(result.edgePairTargets[0][0]).toMatchObject({ sticker: "UB", isCycleBreak: false });
    expect(buildRecommendedSolve(solve, { ...settings, PARITY_EDGE_PARTNER: "UB" })).toEqual(result);
  });

  it("traces a buffer-led edge cycle into letter targets", () => {
    const pieces = ["UF", "UR", "UB", "UL"];
    const slotMap = solvedMapForPieces(pieces);
    placePiece(slotMap, "UF", "UR");
    placePiece(slotMap, "UR", "UB");
    placePiece(slotMap, "UB", "UF");

    const result = traceMemoTargetsFromSlotMap({
      slotMap,
      buffer: "UF",
      pieces,
      letterPairs: { UF: "C", UR: "B", UB: "A", UL: "D" },
      cycleBreakPreferences: ["B", "A", "D"],
    });

    expect(result.targets).toEqual(["B", "A"]);
    expect(result.cycleBreaks).toEqual([]);
    expect(result.solved).toBe(true);
  });

  it("uses configured cycle-break priority when the buffer is solved", () => {
    const pieces = ["UF", "UR", "UB", "UL", "DF"];
    const slotMap = solvedMapForPieces(pieces);
    placePiece(slotMap, "UB", "UL");
    placePiece(slotMap, "UL", "DF");
    placePiece(slotMap, "DF", "UB");

    const result = traceMemoTargetsFromSlotMap({
      slotMap,
      buffer: "UF",
      pieces,
      letterPairs: { UF: "C", UR: "B", UB: "A", UL: "D", DF: "U" },
      cycleBreakPreferences: ["D", "A"],
    });

    expect(result.targets[0]).toBe("D");
    expect(result.cycleBreaks).toEqual(["D"]);
    expect(result.targets).toEqual(["D", "U", "A", "D"]);
    expect(result.solved).toBe(true);
  });

  it("swaps whole cubies so oriented cycles cannot get stuck repeating one target", () => {
    const pieces = ["UF", "UR", "UB", "UL", "DF", "DR", "DB", "DL", "FR", "FL", "BR", "BL"];
    const slotMap = solvedMapForPieces(pieces);
    Object.assign(slotMap, {
      UF: "BU", FU: "UB",
      UR: "LB", RU: "BL",
      UB: "BR", BU: "RB",
      UL: "RU", LU: "UR",
      DF: "UL", FD: "LU",
      DR: "DF", RD: "FD",
      FR: "UF", RF: "FU",
      FL: "DR", LF: "RD",
      BR: "FR", RB: "RF",
      BL: "LF", LB: "FL",
    });

    const result = traceMemoTargetsFromSlotMap({
      slotMap,
      buffer: "UF",
      pieces,
      letterPairs: {
        UB: "A", UR: "B", UF: "C", UL: "D", LU: "E", LF: "F", LD: "G", LB: "H",
        FU: "I", FR: "J", FD: "K", FL: "L", RU: "M", RB: "N", RD: "O", RF: "P",
        BU: "Q", BL: "R", BD: "S", BR: "T", DF: "U", DR: "V", DB: "W", DL: "X",
      },
      cycleBreakPreferences: ["B", "A", "D"],
    });

    expect(result.targets).toEqual(["Q", "N", "P", "B", "H", "L", "V", "U", "D", "M"]);
    expect(result.cycleBreaks).toEqual(["B"]);
    expect(result.targets.length).toBeLessThan(20);
    expect(result.solved).toBe(true);
  });

  it("traces other cycles even when the buffer piece starts flipped", () => {
    const pieces = ["UF", "UR", "UB", "UL"];
    const slotMap = solvedMapForPieces(pieces);
    placePiece(slotMap, "UF", "UF", 1);
    placePiece(slotMap, "UB", "UL");
    placePiece(slotMap, "UL", "UB");

    const result = traceMemoTargetsFromSlotMap({
      slotMap,
      buffer: "UF",
      pieces,
      letterPairs: { UF: "C", FU: "I", UB: "A", UL: "D" },
      cycleBreakPreferences: ["A", "D"],
    });

    expect(result.targets).toEqual(["A", "D", "A"]);
    expect(result.cycleBreaks).toEqual(["A"]);
    expect(result.solved).toBe(true);
  });

  it("does not use already solved pieces as cycle breaks", () => {
    const pieces = ["UF", "UR", "UB", "UL"];
    const slotMap = solvedMapForPieces(pieces);
    placePiece(slotMap, "UB", "UL");
    placePiece(slotMap, "UL", "UB");

    const result = traceMemoTargetsFromSlotMap({
      slotMap,
      buffer: "UF",
      pieces,
      letterPairs: { UF: "C", UR: "B", UB: "A", UL: "D" },
      cycleBreakPreferences: ["B", "A", "D"],
    });

    expect(result.targets[0]).toBe("A");
    expect(result.cycleBreaks).toEqual(["A"]);
    expect(result.solved).toBe(true);
  });

  it("uses an explicit cycle-break override and exposes the valid alternatives", () => {
    const pieces = ["UF", "UR", "UB", "UL", "DF"];
    const slotMap = solvedMapForPieces(pieces);
    placePiece(slotMap, "UB", "UL");
    placePiece(slotMap, "UL", "DF");
    placePiece(slotMap, "DF", "UB");

    const result = traceMemoTargetsFromSlotMap({
      slotMap,
      buffer: "UF",
      pieces,
      letterPairs: { UF: "C", UR: "B", UB: "A", UL: "D", DF: "U" },
      cycleBreakPreferences: ["D", "A"],
      cycleBreakOverrides: ["UB"],
    });

    expect(result.targets).toEqual(["A", "D", "U", "A"]);
    expect(result.cycleBreaks).toEqual(["A"]);
    expect(result.targetDetails[0]).toMatchObject({
      letter: "A",
      sticker: "UB",
      isCycleBreak: true,
      cycleBreakIndex: 0,
    });
    expect(result.targetDetails[0].choices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sticker: "UB", letter: "A" }),
        expect.objectContaining({ sticker: "UL", letter: "D" }),
      ])
    );
    expect(result.solved).toBe(true);
  });

  it("offers only still-displaced edges after an alternate break changes the cycle order", () => {
    const pieces = ["UF", "UR", "UB", "UL", "DF", "DR", "DB", "DL", "FR", "FL"];
    const slotMap = solvedMapForPieces(pieces);
    placePiece(slotMap, "UF", "UR");
    placePiece(slotMap, "UR", "UB");
    placePiece(slotMap, "UB", "UF");
    placePiece(slotMap, "UL", "DF");
    placePiece(slotMap, "DF", "UL");
    placePiece(slotMap, "DR", "DB");
    placePiece(slotMap, "DB", "DR");
    placePiece(slotMap, "DL", "DL", 1);
    placePiece(slotMap, "FR", "FR", 1);

    const result = traceMemoTargetsFromSlotMap({
      slotMap,
      buffer: "UF",
      pieces,
      cycleBreakPreferences: ["UL", "DR"],
      // Enter the DR/DB cycle first, then request a sticker from that finished cycle.
      cycleBreakOverrides: ["RD", "DB"],
    });

    const available = result.cycleBreakDetails.map(({ choices }) => choices.map(({ sticker }) => sticker).sort());
    expect(available).toEqual([
      ["UL", "LU", "DF", "FD", "DR", "RD", "DB", "BD"].sort(),
      ["UL", "LU", "DF", "FD"].sort(),
    ]);
    expect(result.cycleBreaks).toEqual(["RD", "UL"]);
    expect(result.remainingSlotMap).toEqual({
      ...solvedMapForPieces(pieces), DL: "LD", LD: "DL", FR: "RF", RF: "FR",
    });
  });

  it("traces from a canonical corner buffer before offering the remaining displaced corners", () => {
    const pieces = ["UFR", "URB", "UBL", "ULF", "DRF", "DFL", "DLB", "DBR"];
    const slotMap = solvedMapForPieces(pieces);
    placePiece(slotMap, "URB", "ULF");
    placePiece(slotMap, "ULF", "UBL");
    placePiece(slotMap, "UBL", "URB");
    placePiece(slotMap, "DRF", "DFL");
    placePiece(slotMap, "DFL", "DRF");
    placePiece(slotMap, "DLB", "DLB", 1);
    placePiece(slotMap, "DBR", "DBR", 2);

    const result = traceMemoTargetsFromSlotMap({ slotMap, buffer: "UBR", pieces });

    expect(result.targetDetails.slice(0, 2).map(({ sticker }) => sticker)).toEqual(["ULF", "UBL"]);
    expect(result.cycleBreakDetails).toHaveLength(1);
    const choices = result.cycleBreakDetails[0].choices.map(({ sticker }) => sticker);
    expect(choices.sort()).toEqual(["DRF", "RFD", "FDR", "DFL", "FLD", "LDF"].sort());
    expect(result.solved).toBe(true);
  });
});

describe("real-engine recommendation and parser agreement", () => {
  const library = getBundledAlgLibraryEntries();
  const lookup = (type, code) => library.find((entry) => entry.pieceType === type && entry.caseCode === code).alg;

  it("solves the reported scramble through the final bundled parity, defaulting to UF/UR", () => {
    const solve = { scramble: reportedScramble };
    const result = buildRecommendedSolve(solve, settings);
    expect(result).toEqual(buildRecommendedSolve(solve, { ...settings, PARITY_EDGE_PARTNER: "UR" }));
    expect(result.parity).toMatchObject({ target: "N", edgePartner: "UR" });
    const { scrambleTokens } = normalizeForOrientation(reportedScramble, "", "yellow-green");
    const moves = [
      ...scrambleTokens,
      ...result.edgePairs.map((code) => lookup("edge", code)),
      ...result.cornerPairs.map((code) => lookup("corner", code)),
      lookup("parity", result.parity.target),
    ];
    const cube = new KPuzzle(experimentalCube3x3x3KPuzzle);
    cube.applyAlg(Alg.fromString(moves.join(" ")));
    const solved = new KPuzzle(experimentalCube3x3x3KPuzzle).state;
    expect(cube.state.EDGES).toEqual(solved.EDGES);
    expect(cube.state.CORNERS).toEqual(solved.CORNERS);
  });

  it("uses all 24 top/front frames and accepts a solved cube in any of them", () => {
    const colors = ["white", "orange", "green", "red", "blue", "yellow"];
    expect(new Set(orientationRotationSequences).size).toBe(24);
    for (const frame of orientationRotationSequences) {
      const cube = new KPuzzle(experimentalCube3x3x3KPuzzle);
      cube.applyAlg(Alg.fromString(frame));
      const centers = cube.state.CENTERS.permutation;
      const name = [colors[centers[0]], colors[centers[2]]].join("-");
      expect(getOrientationData(name).rotationPrefix).toBe(frame);
      expect(buildLocalCommAnalysis({ CUBE_OREINTATION: "white-green", SCRAMBLE: "U", SOLVE: "U' " + frame }).solved).toBe(true);
    }
  });

  it.each(["N", "Q"])("keeps the directed %s twist while omitting the implied buffer", (target) => {
    const alg = lookup("twist", target);
    const scramble = Alg.fromString(alg).invert().toString();
    const config = { ...settings, CUBE_OREINTATION: "white-green" };
    const result = buildRecommendedSolve({ scramble }, config);
    expect(result.twists).toEqual([target + " Twist"]);
    const parsed = buildLocalCommAnalysis({ ...config, SCRAMBLE: scramble, SOLVE: alg });
    expect(parsed.commStats.map((c) => c.parse_text)).toEqual(result.twists);
  });

  it.each(["UBR", "URB"])("preserves both directions with %s as buffer", (buffer) => {
    const alg = Alg.fromString(lookup("corner", "AB"));
    for (const [action, code] of [[alg, "CA"], [alg.invert(), "AC"]]) {
      const config = { ...settings, CORNER_BUFFER: buffer, CUBE_OREINTATION: "white-green" };
      const scramble = action.invert().toString();
      expect(buildRecommendedSolve({ scramble }, config).cornerPairs).toEqual([code]);
      const parsed = buildLocalCommAnalysis({ ...config, SCRAMBLE: scramble, SOLVE: action.toString() });
      expect(parsed.commStats.map((c) => c.parse_text)).toEqual([code]);
    }
  });
});
