import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import TraceCube from "./TraceCube";
import { TraceClock, FullTraceResult } from "./FullTraceResult";
import { getDrillTargetGroups } from "../utils/drillTargets";
import { createTraceRound, matchesTraceAnswer } from "../utils/traceTrainer";
import "./TracePractice.css";

const modes = [
  ["identify", "Identify", "Identify"],
  ["pair", "Trace pair", "Pair"],
  ["chain", "Trace chain", "Chain"],
  ["full", "Full scramble", "Full"],
];

const normalize = (value) => value.trim().normalize("NFC").toUpperCase();

export function useLetterRejection() {
  return useReducer((previous, letter) => letter
    ? { letter, attempt: (previous?.attempt || 0) + 1 }
    : null, null);
}

export function LetterPad({ letters, onLetter, disabled = false, rejection = null, revealedLetter }) {
  const tokens = new Map();
  for (const letter of letters) {
    const key = normalize(letter);
    if (key && !tokens.has(key)) tokens.set(key, letter);
  }
  const keys = Array.from(tokens.keys()).sort((a, b) => a.localeCompare(b));
  const rejectedKey = rejection ? normalize(rejection.letter) : null;
  const revealedKey = revealedLetter ? normalize(revealedLetter) : null;
  return (
    <div className="trace_letter_pad" role="group" aria-label="Letter pad">
      {keys.map((key) => (
        <button key={key} type="button" disabled={disabled} aria-current={key === revealedKey || undefined}
          data-rejected={key === rejectedKey || undefined}
          onClick={() => onLetter(tokens.get(key))}>
          {tokens.get(key)}
          {key === rejectedKey && <span className="trace_key_error" aria-hidden="true" key={rejection.attempt} />}
        </button>
      ))}
    </div>
  );
}

export function useLetterKeys({ letters, containerRef, onLetter, onPasteAnswer, disabled = false }) {
  const [typed, setTyped] = useState("");
  const clearTyped = useCallback(() => setTyped(""), []);

  useEffect(() => {
    if (disabled) return;
    function acceptsInput(event) {
      const target = event.target;
      return !event.defaultPrevented && !document.querySelector('dialog[open], [aria-modal="true"]')
        && (target === document || target === document.body || containerRef.current?.contains(target))
        && !target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
    }
    function submit(value) {
      const token = letters.find((letter) => normalize(letter) === normalize(value));
      setTyped("");
      onLetter(token || value);
    }
    function onKeyDown(event) {
      if (!acceptsInput(event) || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      const { key } = event;
      if (event.repeat) {
        if (key === "Enter" || key === " ") event.preventDefault();
        return;
      }
      if (typed && key === "Enter") {
        event.preventDefault();
        submit(typed);
        return;
      }
      if (typed && (key === "Backspace" || key === "Escape")) {
        event.preventDefault();
        setTyped(key === "Escape" ? "" : Array.from(typed).slice(0, -1).join(""));
        return;
      }
      if (Array.from(key).length !== 1 || (key === " " && !typed)) return;
      const value = typed + key;
      const prefix = normalize(value);
      event.preventDefault();
      if (letters.some((letter) => normalize(letter).startsWith(prefix) && normalize(letter) !== prefix)) {
        setTyped(value);
      } else {
        submit(value);
      }
    }
    function onPaste(event) {
      if (!acceptsInput(event)) return;
      const value = event.clipboardData?.getData("text/plain");
      if (value?.trim()) {
        event.preventDefault();
        setTyped("");
        (onPasteAnswer || onLetter)(value);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("paste", onPaste);
    };
  });
  return [typed, clearTyped];
}

function TraceExercise({ settings, mode, pieceType, containerRef, chainLength, onLengthChange }) {
  const full = mode === "full";
  const identify = mode === "identify";
  const makeRound = (previousSticker) => createTraceRound({ settings, mode, pieceType, previousSticker, chainLength: chainLength || undefined });
  const [round, setRound] = useState(() => full ? null : makeRound());
  const [position, setPosition] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [rejection, rejectLetter] = useLetterRejection();
  const [score, setScore] = useState({ firstTry: 0, total: 0 });
  const [startedAt, setStartedAt] = useState(null);
  const [cornerSplit, setCornerSplit] = useState(0);
  const [finishedAt, setFinishedAt] = useState(null);
  const exercise = useRef(null);
  const step = round?.targets[position];
  const activePiece = step?.pieceType || pieceType;
  const letters = useMemo(() => getDrillTargetGroups(activePiece, settings, { includeBuffer: true })
    .flatMap(({ stickers }) => stickers.map(({ letter }) => letter)), [activePiece, settings]);
  const corners = full && round ? round.phases[0].targets.length : 0;
  const timed = startedAt !== null;
  const [typed, clearTyped] = useLetterKeys({
    letters, containerRef, onLetter: checkAnswer, onPasteAnswer: (value) => checkAnswer(value, !timed), disabled: !step,
  });

  const ready = full && !round;
  useEffect(() => {
    if (!ready && !document.activeElement?.closest(".trace_toolbar")) {
      const focusTarget = exercise.current?.querySelector(".trace_cube_view") || exercise.current;
      focusTarget?.focus({ preventScroll: true });
    }
  }, [ready]);

  function startFull(withTimer) {
    const scramble = makeRound();
    const now = performance.now();
    setRound(scramble);
    setPosition(0);
    setFeedback("");
    setRevealed(false);
    rejectLetter(null);
    setScore({ firstTry: 0, total: 0 });
    setStartedAt(withTimer ? now : null);
    setCornerSplit(0);
    setFinishedAt(scramble.targets.length ? null : now);
    clearTyped();
  }

  function advance(count, skipped = false) {
    const now = full ? performance.now() : null;
    const next = position + count;
    const complete = next === round.targets.length;
    const shown = round.targets.slice(complete && !full ? 0 : position, next).map(({ letter }) => letter).join(" ");
    const firstTry = count - (rejection || revealed || skipped ? 1 : 0);
    setScore((previous) => ({ firstTry: previous.firstTry + firstTry, total: previous.total + count }));
    setFeedback(skipped ? `Shown · ${step.letter}` : !identify && complete ? `${shown} · Complete` : `${shown} ✓`);
    clearTyped();
    setRevealed(false);
    rejectLetter(null);
    if (full) {
      if (timed && position < corners && next >= corners) setCornerSplit(now - startedAt);
      if (complete) setFinishedAt(now);
      setPosition(next);
    } else if (complete) {
      setRound(makeRound(identify ? step.sticker : undefined));
      setPosition(0);
    } else {
      setPosition(next);
    }
  }

  function checkAnswer(value, allowSequence = false) {
    if (!value.trim() || !step) return;
    const phaseEnd = full && position < corners ? corners : round.targets.length;
    const remaining = allowSequence ? round.targets.slice(position, phaseEnd) : [step];
    const expected = [];
    for (const target of remaining) {
      expected.push(target.letter);
      if (matchesTraceAnswer(value, expected)) {
        advance(expected.length);
        return;
      }
    }
    rejectLetter(value);
    clearTyped();
  }

  function handleReveal() {
    if (revealed) {
      advance(1, true);
    } else {
      clearTyped();
      rejectLetter(null);
      setRevealed(true);
      setFeedback(`${step.sticker} · ${step.letter}`);
    }
  }

  if (ready) {
    return (
      <div className="trace_exercise trace_full_intro">
        <TraceCube orientation={settings.CUBE_OREINTATION} />
        <div className="trace_answer_panel trace_start_panel">
          <h2>Corners → Edges</h2>
          <button type="button" className="trace_start" onClick={() => startFull(true)}>Start timed</button>
          <button type="button" className="trace_reveal" onClick={() => startFull(false)}>Untimed</button>
        </div>
      </div>
    );
  }
  if (full && finishedAt !== null) {
    return <FullTraceResult round={round} score={score} elapsed={timed ? finishedAt - startedAt : null}
      cornerSplit={cornerSplit} onNew={() => setRound(null)} />;
  }
  if (!step) return <p className="trace_practice_empty">No targets available for this letter scheme.</p>;
  const phase = full ? round.phases[activePiece === "corner" ? 0 : 1] : null;
  const phasePosition = activePiece === "edge" && full ? position - corners : position;
  const phaseName = activePiece === "corner" ? "Corners" : "Edges";
  let progress = `${round.buffer} buffer · ${position + 1} of ${round.targets.length}`;
  if (identify) progress = pieceType === "edge" ? "Edge sticker" : "Corner sticker";
  if (full) progress = `${phaseName} · ${phasePosition + 1} of ${phase.targets.length}`;
  let cue = step.isCycleBreak && !revealed ? "" : feedback;
  if (rejection && !revealed) cue = step.isCycleBreak ? "Try position again" : "Try again";

  return (
    <div className="trace_exercise" data-timed={timed} ref={exercise} tabIndex={-1} role="group" aria-label="Trace exercise">
      <TraceCube slotMap={round.slotMap} highlight={step.source} locationTarget={step.isCycleBreak} orientation={settings.CUBE_OREINTATION} />
      <div className="trace_answer_panel">
        <div className="trace_progress">
          {mode === "chain" ? (
            <label className="trace_chain_length">
              <select aria-label="Chain length" value={chainLength} onChange={(event) => onLengthChange(Number(event.target.value))}>
                {[1, 2, 3, 4, 5, 6].map((n) => <option value={n} key={n}>{n} {n === 1 ? "target" : "targets"}</option>)}
                <option value={0}>4 or 6</option>
              </select>
              <span className="trace_chain_buffer">{round.buffer} buffer</span>
            </label>
          ) : (
            <span>{progress}
              {step.isCycleBreak && <span className="trace_break_cue">Cycle break · {step.source}</span>}
            </span>
          )}
          {timed && <TraceClock startedAt={startedAt} />}
          <button type="button" className="trace_reveal" onClick={handleReveal}>
            {revealed ? "Next" : "Reveal"}
          </button>
        </div>
        {!full && !identify && (
          <div className="trace_sequence" aria-label="Trace so far">
            {round.targets.map(({ letter }, index) => (
              <span key={index} className={index === position ? "trace_sequence_current" : ""}>
                {index < position ? letter : "·"}
              </span>
            ))}
          </div>
        )}
        <LetterPad letters={letters} onLetter={checkAnswer} rejection={rejection} revealedLetter={revealed && step.letter} />
        <div className="trace_result">
          <span className={rejection && !revealed ? "trace_feedback trace_missed" : "trace_feedback"}
            role="status" aria-live="polite" aria-atomic="true">
            {step.isCycleBreak && <span className="trace_feedback_detail">Cycle break at {step.source}. </span>}
            {typed || cue}
            {rejection && <span className="trace_feedback_detail">
              {revealed ? " Try again." : ""} {rejection.letter}, attempt {rejection.attempt}.
            </span>}
          </span>
          {full ? <button type="button" className="trace_restart" onClick={() => setRound(null)}>Restart</button>
            : score.total > 0 && <span className="trace_score">{score.firstTry}/{score.total} first try</span>}
        </div>
      </div>
    </div>
  );
}

export default function TracePractice({ settings = {} }) {
  const containerRef = useRef(null);
  const [pieceType, setPieceType] = useState("edge");
  const [mode, setMode] = useState("identify");
  const [chainLength, setChainLength] = useState(4);
  const exerciseKey = JSON.stringify([mode, pieceType, settings.LETTER_PAIRS_DICT,
    settings.CORNER_BUFFER, settings.EDGES_BUFFER, settings.CUBE_OREINTATION, settings.RECOMMENDED_CYCLE_BREAK_PRIORITY, chainLength]);
  return (
    <section className="trace_practice" ref={containerRef} aria-label="Trace practice">
      <div className="trace_toolbar">
        <div className="trace_choices" role="group" aria-label="Exercise">
          {modes.map(([value, label, shortLabel]) => (
            <button key={value} type="button" aria-label={label} aria-pressed={mode === value} onClick={() => setMode(value)}>
              <span className="trace_long_label">{label}</span><span className="trace_short_label">{value === "full" && mode === "full" ? label : shortLabel}</span>
            </button>
          ))}
        </div>
        {mode !== "full" && (
          <React.Fragment>
            <div className="trace_choices trace_piece_buttons" role="group" aria-label="Pieces">
              <button type="button" aria-pressed={pieceType === "edge"} onClick={() => setPieceType("edge")}>Edges</button>
              <button type="button" aria-pressed={pieceType === "corner"} onClick={() => setPieceType("corner")}>Corners</button>
            </div>
            <select className="trace_piece_select" aria-label="Trace pieces" value={pieceType} onChange={(event) => setPieceType(event.target.value)}>
              <option value="edge">Edges</option><option value="corner">Corners</option>
            </select>
          </React.Fragment>
        )}
      </div>
      <TraceExercise key={exerciseKey} containerRef={containerRef} settings={settings} mode={mode} pieceType={pieceType}
        chainLength={chainLength} onLengthChange={setChainLength} />
    </section>
  );
}
