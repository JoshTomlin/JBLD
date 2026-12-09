import { DEFAULT_LETTER_PAIRS } from "./letterScheme";
import { toCanonicalStickerName } from "./localCommParser";
import { reidCornerOrder, reidEdgeOrder } from "./solveRecommender";
import { advanceFullTrace, createTraceRound, getTracePairs, matchesTraceAnswer, startFullTrace } from "./traceTrainer";

// The trainer constructs legal cube states directly and shares the production
// sticker mapping/tracing functions. These optional cubing ESM imports are used
// only by the solve parser's scramble entry point.
jest.mock("cubing/alg", () => ({}));
jest.mock("cubing/kpuzzle", () => ({}));
jest.mock("cubing/puzzles", () => ({}));

const centerFaces = "URFDLB".split("");
const allSlots = [...Object.keys(DEFAULT_LETTER_PAIRS), ...centerFaces].sort();
const orientations = (name) => Array.from(name, (_, i) => toCanonicalStickerName(name.slice(i) + name.slice(0, i)));

function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function checkOrbit(slotMap, pieces, expectedParity = 0) {
  const pieceStickers = pieces.map(orientations);
  const permutation = [];
  let totalOrientation = 0;
  for (const slots of pieceStickers) {
    const first = slotMap[slots[0]];
    const pieceIndex = pieceStickers.findIndex((piece) => piece.includes(first));
    const piece = pieceStickers[pieceIndex];
    const offset = piece.indexOf(first);
    totalOrientation += offset;
    permutation.push(pieceIndex);
    expect(slots.map((slot) => slotMap[slot])).toEqual([...piece.slice(offset), ...piece.slice(0, offset)]);
  }
  expect(totalOrientation % pieces[0].length).toBe(0);
  const inversions = permutation.reduce((total, index, i) => total + permutation.slice(i + 1).filter((later) => index > later).length, 0);
  expect(new Set(permutation).size).toBe(pieces.length);
  expect(inversions % 2).toBe(expectedParity);
}

it.each(["edge", "corner"])("identifies all 24 %s stickers on a solved cube, including the buffer", (pieceType) => {
  const observed = new Set();
  for (let i = 0; i < 24; i += 1) {
    const { slotMap, targets } = createTraceRound({ mode: "identify", pieceType, random: () => (i + 0.5) / 24 });
    expect(targets).toHaveLength(1);
    const { sticker, source, letter } = targets[0];
    expect(source).toBe(sticker);
    expect(letter).toBe(DEFAULT_LETTER_PAIRS[sticker]);
    expect(allSlots.every((slot) => slotMap[slot] === slot)).toBe(true);
    observed.add(sticker);
  }
  expect(observed.size).toBe(24);
});

it("excludes only the previously marked sticker from the next identification round", () => {
  const round = createTraceRound({ mode: "identify", pieceType: "corner", random: () => 0 });
  const previousSticker = round.targets[0].sticker;
  const available = new Set(Array.from({ length: 23 }, (_, i) => createTraceRound({
    mode: "identify", pieceType: "corner", previousSticker, random: () => (i + 0.5) / 23,
  }).targets[0].sticker));
  expect(available.size).toBe(23);
  expect(available.has(previousSticker)).toBe(false);
});

it.each(["edge", "corner"])("renders the %s trace in buffer-to-target direction with legal orientations and no cycle break or parity", (pieceType) => {
  const random = seededRandom(7036);
  const observedLengths = new Set();
  const buffer = pieceType === "edge" ? "BU" : "RBU";
  const settings = { EDGES_BUFFER: "BU", CORNER_BUFFER: "RBU" };
  const cases = [
    ...Array(5).fill("pair"),
    ...Array(12).fill("chain"),
  ];
  for (const mode of cases) {
    const { slotMap, targets, buffer: roundBuffer } = createTraceRound({ mode, pieceType, settings, random });
    expect(roundBuffer).toBe(buffer);
    expect(Object.keys(slotMap).sort()).toEqual(allSlots);
    expect(Object.values(slotMap).sort()).toEqual(allSlots);
    expect(centerFaces.every((face) => slotMap[face] === face)).toBe(true);
    const offType = Object.keys(DEFAULT_LETTER_PAIRS).filter((sticker) => sticker.length !== buffer.length);
    expect(offType.every((slot) => slotMap[slot] === slot)).toBe(true);
    checkOrbit(slotMap, reidEdgeOrder);
    checkOrbit(slotMap, reidCornerOrder);

    let current = buffer;
    const seenPieces = new Set([buffer.split("").sort().join("")]);
    for (const { source, sticker, letter } of targets) {
      expect(source).toBe(current);
      expect(slotMap[current]).toBe(sticker);
      expect(letter).toBe(DEFAULT_LETTER_PAIRS[sticker]);
      seenPieces.add(sticker.split("").sort().join(""));
      current = sticker;
    }
    expect(seenPieces.size).toBe(targets.length + 1);
    expect(slotMap[current]).toBe(buffer);
    expect(mode === "pair" ? targets.length === 2 : [4, 6].includes(targets.length)).toBe(true);
    observedLengths.add(targets.length);
  }
  expect([...observedLengths].sort()).toEqual([2, 4, 6]);
});

it("grades the actual configured sticker tokens in order, including non-ASCII and multi-character labels", () => {
  const scheme = { BU: "Né", UB: "△", UBL: "Ar", UBR: "Br", UFL: "Du" };
  const settings = { LETTER_PAIRS_DICT: JSON.stringify(scheme), CORNER_BUFFER: "BRU" };
  const { targets, buffer } = createTraceRound({ pieceType: "corner", settings, random: () => 0 });
  expect(buffer).toBe("BUR");
  expect(targets.map(({ letter }) => letter)).toEqual(["Ar", "C"]);
  expect(matchesTraceAnswer("aR", ["Ar"])).toBe(true);
  expect(matchesTraceAnswer("ne\u0301", ["Né"])).toBe(true);
  expect(matchesTraceAnswer("ar c", ["Ar", "C"])).toBe(true);
  expect(matchesTraceAnswer("ArC", ["Ar", "C"])).toBe(true);
  expect(matchesTraceAnswer("A", ["Ar"])).toBe(false);
  expect(matchesTraceAnswer("CAr", ["Ar", "C"])).toBe(false);
  expect(matchesTraceAnswer("", [])).toBe(false);
});

it("falls back to the configured type's standard buffer and lettering on old or malformed settings", () => {
  const round = createTraceRound({ pieceType: "corner", settings: { CORNER_BUFFER: "XYZ", LETTER_PAIRS_DICT: "bad json" }, random: () => 0 });
  expect(round.buffer).toBe("UFR");
  expect(round.targets.map(({ letter }) => letter)).toEqual(["A", "B"]);
});

it.each([
  ["edge", { EDGES_BUFFER: "BU" }, 440, "BM", "AQ", "BX"],
  ["corner", { CORNER_BUFFER: "RFU" }, 378, "BQ", "CJ", "DX"],
])("maps only physically traceable %s library pairs to an exact legal cube state", (pieceType, settings, size, samePiece, bufferPair, target) => {
  const pairs = getTracePairs(pieceType, settings);
  expect(pairs.size).toBe(size);
  expect(pairs.has(samePiece)).toBe(false);
  expect(pairs.has(bufferPair)).toBe(false);
  for (const code of [target, target.split("").reverse().join("")]) {
    const targetStickers = pairs.get(code);
    const round = createTraceRound({ pieceType, settings, targetStickers });
    expect(round.targets.map(({ sticker }) => sticker)).toEqual(targetStickers);
    expect(round.targets.map(({ letter }) => letter).join("")).toBe(code);
    expect(round.slotMap[round.buffer]).toBe(targetStickers[0]);
    expect(round.slotMap[targetStickers[0]]).toBe(targetStickers[1]);
    expect(round.slotMap[targetStickers[1]]).toBe(round.buffer);
    checkOrbit(round.slotMap, reidEdgeOrder);
    checkOrbit(round.slotMap, reidCornerOrder);
  }
});

it("matches whole scheme tokens and rejects invalid supplied sticker pairs", () => {
  const settings = { LETTER_PAIRS_DICT: { UB: "Ne\u0301", UR: "△" }, EDGES_BUFFER: "bad" };
  const pairs = getTracePairs("edge", settings);
  expect(pairs.get("NÉ△")).toEqual(["UB", "UR"]);
  expect(pairs.has("AB")).toBe(false);
  for (const targetStickers of [["UB", "BU"], ["UF", "UR"], ["LU", "?"], ["UR"]]) {
    expect(createTraceRound({ pieceType: "edge", settings, targetStickers })).toBeNull();
  }
});

it.each(["edge", "corner"])("makes a closed, legal %s buffer chain of exactly 1–6 sticker targets", (pieceType) => {
  for (let chainLength = 1; chainLength <= 6; chainLength += 1) {
    const { slotMap, targets, buffer } = createTraceRound({
      mode: "chain", pieceType, chainLength, settings: { EDGES_BUFFER: "BU", CORNER_BUFFER: "RBU" },
      random: seededRandom(47 + chainLength),
    });
    expect(targets).toHaveLength(chainLength);
    checkOrbit(slotMap, reidEdgeOrder, chainLength % 2);
    checkOrbit(slotMap, reidCornerOrder, chainLength % 2);
    let current = buffer;
    for (const target of targets) {
      expect(target.source).toBe(current);
      expect(target.sticker).toBe(slotMap[current]);
      expect(target.letter).toBe(DEFAULT_LETTER_PAIRS[target.sticker]);
      current = target.sticker;
    }
    expect(slotMap[current]).toBe(buffer);
  }
});

it("traces both phases of one legal scramble with the configured buffers, scheme and cycle breaks", () => {
  const labels = Object.fromEntries(Object.keys(DEFAULT_LETTER_PAIRS).map((slot) => [slot, "△" + slot]));
  const priority = Object.values(labels).reverse();
  const settings = {
    EDGES_BUFFER: "DR", CORNER_BUFFER: "LBU", LETTER_PAIRS_DICT: JSON.stringify(labels),
    RECOMMENDED_CYCLE_BREAK_PRIORITY: JSON.stringify(priority),
  };
  const parities = new Set();
  const specials = new Set();
  let breaks = 0;
  for (let seed = 1; seed <= 12; seed += 1) {
    const round = createTraceRound({ mode: "full", settings, random: seededRandom(4740 + seed) });
    const { phases, slotMap, targets, hasParity } = round;
    parities.add(hasParity);
    expect(phases.map((p) => [p.pieceType, p.buffer])).toEqual([["corner", "LBU"], ["edge", "DR"]]);
    expect(targets).toEqual(phases.flatMap((p) => p.targets));
    expect(Object.keys(slotMap).sort()).toEqual(allSlots);
    expect(Object.values(slotMap).sort()).toEqual(allSlots);
    expect(centerFaces.every((face) => slotMap[face] === face)).toBe(true);
    for (const phase of phases) {
      const pieces = phase.pieceType === "corner" ? reidCornerOrder : reidEdgeOrder;
      checkOrbit(slotMap, pieces, Number(hasParity));
      const cubies = pieces.map(orientations);
      const slotsAt = (sticker) => {
        const cubie = cubies.find((slots) => slots.includes(sticker));
        const i = cubie.indexOf(sticker);
        return [...cubie.slice(i), ...cubie.slice(0, i)];
      };
      const remaining = { ...slotMap };
      const bufferSlots = slotsAt(phase.buffer);
      let source = phase.buffer;
      for (const target of phase.targets) {
        expect(target.pieceType).toBe(phase.pieceType);
        expect(target.buffer).toBe(phase.buffer);
        expect(target.letter).toBe(labels[target.sticker]);
        if (target.isCycleBreak) {
          breaks += 1;
          expect(bufferSlots).toContain(remaining[phase.buffer]);
          const eligible = cubies
            .filter((cubie) => !cubie.includes(phase.buffer) && !cubie.includes(remaining[cubie[0]]))
            .flat().map((slot) => labels[slot]);
          expect(target.letter).toBe(priority.find((label) => eligible.includes(label)));
          expect(target.source).toBe(target.sticker);
        } else {
          expect(target.source).toBe(source);
          expect(slotMap[target.source]).toBe(target.sticker);
          expect(remaining[phase.buffer]).toBe(target.sticker);
        }
        source = target.sticker;
        const targetSlots = slotsAt(target.sticker);
        for (const [i, b] of bufferSlots.entries()) {
          const t = targetSlots[i];
          [remaining[b], remaining[t]] = [remaining[t], remaining[b]];
        }
      }
      // Permutations are now solved. The first Reid sticker names any residual flip/twist.
      expect(cubies.every((cubie) => cubie.includes(remaining[cubie[0]]))).toBe(true);
      const expectedSpecials = cubies.filter(([first]) => remaining[first] !== first)
        .map(([first]) => labels[first]);
      expect(phase.orientationLetters).toEqual(expectedSpecials);
      if (expectedSpecials.length) specials.add(phase.pieceType);
      expect(phase.targets.length % 2).toBe(Number(hasParity));
      expect(phase.parityLetter).toBe(hasParity ? phase.targets[phase.targets.length - 1].letter : null);
    }
  }
  expect([...parities].sort()).toEqual([false, true]);
  expect([...specials].sort()).toEqual(["corner", "edge"]);
  expect(breaks).toBeGreaterThan(0);
});

it("handles orientation-only phases and keeps a drill traceable when all permutations start solved", () => {
  const round = createTraceRound({ mode: "full", random: () => 0.999 });
  const [corners, edges] = round.phases;
  expect(corners.targets).toHaveLength(0);
  expect(corners.orientationLetters.length).toBeGreaterThan(0);
  expect(edges.targets.length).toBeGreaterThan(0);
  expect(round.targets).toEqual(edges.targets);
  checkOrbit(round.slotMap, reidEdgeOrder);
  checkOrbit(round.slotMap, reidCornerOrder);
});

it("reads the flipped buffer then the occupant at the automatic break without grading the break letter", () => {
  const round = createTraceRound({ mode: "full", random: seededRandom(11) });
  let session = startFullTrace(round);
  expect(session.prompt.source).toBe("UFR");
  while (session.phaseIndex === 0) session = advanceFullTrace(session, session.prompt.sticker);

  expect(session.prompt).toMatchObject({ buffer: "UF", source: "UF", sticker: "FU", closesBuffer: true });
  expect(advanceFullTrace(session, "UF")).toBe(session);
  session = advanceFullTrace(session, "FU");
  expect(session.readIndex).toBe(1);
  expect(session.prompt).toMatchObject({ startsAtBreak: true, source: "UR", sticker: "RB", letter: "N" });
  expect(advanceFullTrace(session, "UR")).toBe(session);
  expect(session.phases[1].targets[0]).toMatchObject({ isCycleBreak: true, sticker: "UR", letter: "B" });
  expect(advanceFullTrace(session, "RB").prompt.source).toBe("RB");
  expect(session.slotMap).toBe(round.slotMap);
});

it("asks for a buffer sticker even when an orientation-only phase has no memo targets", () => {
  const round = createTraceRound({ mode: "full", random: () => 0.999 });
  const session = startFullTrace(round);
  expect(session.phases[0].reads).toHaveLength(1);
  expect(session.prompt.closesBuffer).toBe(true);
  const edges = advanceFullTrace(session, round.slotMap[session.phases[0].buffer]);
  expect(edges.phaseIndex).toBe(1);
  expect(edges.readIndex).toBe(0);
  expect(edges.phases[0].targets).toEqual([]);
  expect(edges.phases[0].orientationLetters).toEqual(round.phases[0].orientationLetters);
  expect(edges.prompt.source).toBe(edges.phases[1].buffer);
});

it("traces every recommended cycle directly on the scramble with each automatic opening included only in memo", () => {
  const labels = Object.fromEntries(Object.keys(DEFAULT_LETTER_PAIRS).map((slot) => [slot, "△" + slot]));
  const settings = {
    EDGES_BUFFER: "BU", CORNER_BUFFER: "RFU", LETTER_PAIRS_DICT: labels,
    RECOMMENDED_CYCLE_BREAK_PRIORITY: Object.values(labels).reverse(),
  };
  const rotatedClosures = new Set();
  for (let seed = 0; seed < 12; seed += 1) {
    const round = createTraceRound({ mode: "full", settings, random: seededRandom(seed) });
    let session = startFullTrace(round);
    for (const [phaseIndex, phase] of round.phases.entries()) {
      const memo = [];
      let closeCount = 0;
      let cycleStart = phase.buffer;
      let previous;
      let reads = 0;
      expect(session.prompt.source).toBe(phase.buffer);
      while (session.phaseIndex === phaseIndex) {
        const read = session.prompt;
        expect(session.readIndex).toBe(reads++);
        expect(reads).toBeLessThan(32);
        expect(read.sticker).toBe(round.slotMap[read.source]);
        expect(read.letter).toBe(labels[read.sticker]);
        if (read.startsAtBreak) {
          expect(previous.closesCycle).toBe(true);
          cycleStart = read.source;
          memo.push(cycleStart);
        } else if (previous) {
          expect(read.source).toBe(previous.sticker);
        }
        if (read.closesBuffer) closeCount += 1;
        else memo.push(read.sticker);
        if (read.closesCycle) {
          expect(read.sticker.split("").sort()).toEqual(cycleStart.split("").sort());
          if (!read.closesBuffer && read.sticker !== cycleStart) rotatedClosures.add(phase.pieceType);
        }
        previous = read;
        session = advanceFullTrace(session, read.sticker);
      }
      const finished = session.phases[phaseIndex];
      expect(closeCount).toBe(1);
      expect(reads).toBe(1 + phase.targets.filter((target) => !target.isCycleBreak).length);
      expect(finished.reads).toHaveLength(reads);
      expect(memo).toEqual(phase.targets.map(({ sticker }) => sticker));
      expect(finished.targets).toEqual(phase.targets);
      expect(finished.parityLetter).toBe(phase.parityLetter);
      expect(finished.orientationLetters).toEqual(phase.orientationLetters);
    }
    expect(session.prompt).toBeNull();
    expect(advanceFullTrace(session, "UF")).toBe(session);
  }
  expect([...rotatedClosures].sort()).toEqual(["corner", "edge"]);
});
