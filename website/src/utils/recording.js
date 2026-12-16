import { KPuzzle } from "cubing/kpuzzle";
import { experimentalCube3x3x3KPuzzle } from "cubing/puzzles";
import { Move } from "cubing/alg";
import { buildSlotStickerMapFromState } from "./solveRecommender";
import { extractRecordedSolveData } from "./extractRecordedSolve";

// GAN facelets in URFDLB order, with Reid sticker names for the slot map.
const faceletSlots = [
  "UBL UB URB UL U UR ULF UF UFR", "RUF RU RBU RF R RB RFD RD RDB",
  "FUL FU FRU FL F FR FLD FD FDR", "DFL DF DRF DL D DR DLB DB DBR",
  "LUB LU LFU LB L LF LBD LD LDF", "BUR BU BLU BR B BL BRD BD BDL",
].join(" ").split(" ");

const stickerIndex = new Map(faceletSlots.map((slot, index) => [slot, index]));

export function replayFacelets(turns, fromFacelets) {
  const cube = new KPuzzle(experimentalCube3x3x3KPuzzle);
  for (const turn of turns) cube.applyMove(new Move(turn));
  const slots = buildSlotStickerMapFromState(cube.state);
  return faceletSlots.map((slot) =>
    fromFacelets ? fromFacelets[stickerIndex.get(slots[slot])] : slots[slot][0]
  ).join("");
}

export function captureMove(move, event, timestamp, startIndex) {
  const turns = move.endsWith("2") ? [move[0], move[0]] : [move];
  return {
    turns,
    event: {
      move, timestamp, startIndex, turnCount: turns.length,
      serial: event?.serial ?? null,
      cubeTimestamp: event?.cubeTimestamp ?? null,
      localTimestamp: event?.localTimestamp ?? null,
      recovered: event?.localTimestamp === null,
    },
  };
}

function recordingSettings(settings) {
  const { EDGES_BUFFER, CORNER_BUFFER, CUBE_OREINTATION, PARITY_EDGE_PARTNER,
    LETTER_PAIRS_DICT, PARSE_TO_LETTER_PAIR, RECOMMENDED_CYCLE_BREAK_PRIORITY } = settings;
  return {
    EDGES_BUFFER, CORNER_BUFFER, CUBE_OREINTATION, LETTER_PAIRS_DICT, PARSE_TO_LETTER_PAIR,
    PARITY_EDGE_PARTNER: PARITY_EDGE_PARTNER === "UB" ? "UB" : "UR",
    RECOMMENDED_CYCLE_BREAK_PRIORITY,
  };
}

export function finishRecording(attempt, moves, moveTimes, events, stoppedAt) {
  const { startedAt, settings, plannedScramble, practiceType, firstSolveIndex, gan } = attempt;
  const lastTurn = moveTimes[moves.length - 1];
  // Preserve smart-cube timing through the last turn, including late notifications.
  const useLastTurn = gan && moves.length > firstSolveIndex && Number.isFinite(lastTurn) && lastTurn >= startedAt;
  const finishedAt = useLastTurn ? lastTurn : stoppedAt;
  const extracted = extractRecordedSolveData({
    moves, moveTimes, timeStart: startedAt, timeFinish: finishedAt, firstSolveIndex,
  });
  const recordedScramble = extracted.scramble.join(" ");
  const manual = !extracted.solve.length;
  const warnings = new Set(attempt.warnings);
  let previous = attempt.baseline?.serial;
  for (const event of events) {
    if (Number.isInteger(event.serial) && Number.isInteger(previous) && event.serial !== (previous + 1) % 256) {
      warnings.add("The cube move sequence has a gap or repeated serial number.");
    }
    if (event.recovered && event.startIndex >= firstSolveIndex) warnings.add("A recovered turn has uncertain timing.");
    previous = event.serial;
  }
  const offsets = extracted.solveMoveOffsets;
  const timedMoves = offsets.filter(Number.isFinite).length;
  if (timedMoves < extracted.solve.length) warnings.add("Some turns have no timestamp.");
  const gaps = offsets.slice(1).map((offset, i) =>
    Number.isFinite(offset) && Number.isFinite(offsets[i]) ? offset - offsets[i] : null
  ).filter(Number.isFinite);
  if (gaps.some((gap) => gap < 0)) warnings.add("Move timestamps are out of order.");

  // Check each interval from the last aligned physical snapshot. A mismatch
  // before the timer started must not be counted again as an execution error.
  let reference = null;
  for (const [stage, snapshot, index] of [
    ["initial", attempt.baseline, 0], ["start", attempt.startState, firstSolveIndex],
    ["finish", attempt.endState, moves.length],
  ]) {
    if (!snapshot?.facelets) continue;
    const serial = index ? events.find((event) => event.startIndex + event.turnCount === index)?.serial : null;
    if ((serial != null && snapshot.serial != null && serial !== snapshot.serial) || snapshot.index !== index) {
      warnings.add("A cube snapshot arrived out of sequence.");
    } else {
      try {
        const turns = moves.slice(reference?.index ?? 0, index);
        if (replayFacelets(turns, reference?.facelets) !== snapshot.facelets) {
          warnings.add("The " + stage + " cube state disagrees with the recorded turns.");
        }
        reference = snapshot;
      } catch {
        warnings.add("The recorded moves could not be checked against the cube.");
      }
    }
  }
  return {
    ...settings,
    ATTEMPT_ID: attempt.id,
    LOCAL_SESSION_ID: attempt.sessionId,
    PLANNED_SCRAMBLE: plannedScramble,
    SCRAMBLE: recordedScramble || (manual ? plannedScramble : ""),
    SOLVE: extracted.solve.join(" "),
    SCRAMBLE_TYPE: practiceType || attempt.scrambleType,
    MEMO: manual || !Number.isFinite(moveTimes[firstSolveIndex]) ? null : String(extracted.memoTime),
    TIME_SOLVE: ((finishedAt - startedAt) / 1000).toFixed(2),
    SOLVE_TIME_MOVES: JSON.stringify(offsets),
    SAVE_SOLVE: !practiceType,
    PRACTICE_MODE: Boolean(practiceType),
    PRACTICE_TYPE: practiceType,
    SESSION_ID: attempt.serverSessionId,
    RECORDING: {
      attemptId: attempt.id,
      parserVersion: manual ? "manual-v1" : "local-v2",
      startedAt, stoppedAt, finishedAt, plannedScramble, recordedScramble,
      settings: recordingSettings(settings),
      timingSource: useLastTurn ? "last-cube-turn" : "timer",
      firstSolveIndex, events, timedMoves,
      longestGap: gaps.length ? Math.max(...gaps) : null,
      baseline: attempt.baseline, startState: attempt.startState, endState: attempt.endState,
      warnings: [...warnings],
    },
  };
}
