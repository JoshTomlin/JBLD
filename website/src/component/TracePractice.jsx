import React, { useCallback, useEffect, useRef, useState } from "react";
import TraceCube from "./TraceCube";
import { getDrillTargetGroups } from "../utils/drillTargets";
import { createTraceRound, matchesTraceAnswer } from "../utils/traceTrainer";
import "./TracePractice.css";

const modes = [
  ["identify", "Identify", "Identify"],
  ["pair", "Trace pair", "Pair"],
  ["chain", "Trace chain", "Chain"],
];

const alphabet = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
const normalize = (value) => value.trim().normalize("NFC").toUpperCase();

export function LetterPad({ letters, onLetter, disabled = false }) {
  const tokens = new Map(letters.map((letter) => [normalize(letter), letter]));
  const english = Array.from(tokens.values()).every((letter) => /^[a-z]$/i.test(letter));
  const keys = english ? alphabet : Array.from(tokens.keys()).sort((a, b) => a.localeCompare(b));
  return (
    <div className="trace_letter_pad" role="group" aria-label="Letter pad">
      {keys.map((key) => (
        <button key={key} type="button" disabled={disabled || !tokens.has(key)}
          onClick={() => onLetter(tokens.get(key))}>{tokens.get(key) || key}</button>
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

function TraceExercise({ settings, mode, pieceType, containerRef }) {
  const makeRound = (previousSticker) => createTraceRound({ settings, mode, pieceType, previousSticker });
  const [round, setRound] = useState(() => makeRound());
  const [letters] = useState(() => getDrillTargetGroups(pieceType, settings, { includeBuffer: true })
    .flatMap(({ stickers }) => stickers.map(({ letter }) => letter)));
  const [position, setPosition] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [missed, setMissed] = useState(false);
  const [score, setScore] = useState({ firstTry: 0, total: 0 });
  const exercise = useRef(null);
  const step = round.targets[position];
  const identify = mode === "identify";

  const [typed, clearTyped] = useLetterKeys({
    letters, containerRef, onLetter: checkAnswer, onPasteAnswer: (value) => checkAnswer(value, true), disabled: !step,
  });

  // This focus target accepts hardware keys without opening a software keyboard.
  useEffect(() => {
    if (!document.activeElement?.closest(".trace_toolbar")) {
      const focusTarget = exercise.current?.querySelector(".trace_cube_view") || exercise.current;
      focusTarget?.focus({ preventScroll: true });
    }
  }, []);

  function advance(count, skipped = false) {
    const next = position + count;
    const complete = next === round.targets.length;
    const shown = round.targets.slice(complete ? 0 : position, next).map(({ letter }) => letter).join(" ");
    const firstTry = count - (missed || revealed || skipped ? 1 : 0);
    setScore((previous) => ({ firstTry: previous.firstTry + firstTry, total: previous.total + count }));
    setFeedback(skipped ? `Shown · ${step.letter}` : !identify && complete ? `${shown} · Complete` : `${shown} ✓`);
    clearTyped();
    setRevealed(false);
    setMissed(false);
    if (complete) {
      setRound(makeRound(identify ? step.sticker : undefined));
      setPosition(0);
    } else {
      setPosition(next);
    }
  }

  function checkAnswer(value, allowSequence = false) {
    if (!value.trim() || !step) return;
    const remaining = allowSequence ? round.targets.slice(position) : [step];
    const expected = [];
    for (const target of remaining) {
      expected.push(target.letter);
      if (matchesTraceAnswer(value, expected)) {
        advance(expected.length);
        return;
      }
    }
    setMissed(true);
    clearTyped();
    setFeedback("Try again");
  }

  function handleReveal() {
    if (revealed) {
      advance(1, true);
    } else {
      clearTyped();
      setMissed(true);
      setRevealed(true);
      setFeedback(`${step.sticker} · ${step.letter}`);
    }
  }

  if (!step) return <p className="trace_practice_empty">No targets available for this letter scheme.</p>;

  return (
    <div className="trace_exercise" ref={exercise} tabIndex={-1} role="group" aria-label="Trace exercise">
      <TraceCube slotMap={round.slotMap} highlight={step.source} orientation={settings.CUBE_OREINTATION} />
      <div className="trace_answer_panel">
        <div className="trace_progress">
          <span>{identify ? (pieceType === "edge" ? "Edge sticker" : "Corner sticker") : `${round.buffer} buffer · ${position + 1} of ${round.targets.length}`}</span>
          <button type="button" className="trace_reveal" onClick={handleReveal}>
            {revealed ? "Next" : "Reveal"}
          </button>
        </div>
        {!identify && (
          <div className="trace_sequence" aria-label="Trace so far">
            {round.targets.map(({ letter }, index) => (
              <span key={index} className={index === position ? "trace_sequence_current" : ""}>
                {index < position ? letter : "·"}
              </span>
            ))}
          </div>
        )}
        <LetterPad letters={letters} onLetter={checkAnswer} />
        <div className="trace_result">
          <span className={missed && !revealed ? "trace_feedback trace_missed" : "trace_feedback"}
            role="status" aria-live="polite" aria-atomic="true">{typed || feedback}</span>
          {score.total > 0 && <span className="trace_score">{score.firstTry}/{score.total} first try</span>}
        </div>
      </div>
    </div>
  );
}

export default function TracePractice({ settings = {} }) {
  const containerRef = useRef(null);
  const [pieceType, setPieceType] = useState("edge");
  const [mode, setMode] = useState("identify");
  const exerciseKey = JSON.stringify([mode, pieceType, settings.LETTER_PAIRS_DICT,
    settings.CORNER_BUFFER, settings.EDGES_BUFFER, settings.CUBE_OREINTATION]);
  return (
    <section className="trace_practice" ref={containerRef} aria-label="Trace practice">
      <div className="trace_toolbar">
        <div className="trace_choices" role="group" aria-label="Exercise">
          {modes.map(([value, label, shortLabel]) => (
            <button key={value} type="button" aria-label={label} aria-pressed={mode === value} onClick={() => setMode(value)}>
              <span className="trace_long_label">{label}</span><span className="trace_short_label">{shortLabel}</span>
            </button>
          ))}
        </div>
        <div className="trace_choices" role="group" aria-label="Pieces">
          <button type="button" aria-pressed={pieceType === "edge"} onClick={() => setPieceType("edge")}>Edges</button>
          <button type="button" aria-pressed={pieceType === "corner"} onClick={() => setPieceType("corner")}>Corners</button>
        </div>
      </div>
      <TraceExercise key={exerciseKey} containerRef={containerRef} settings={settings} mode={mode} pieceType={pieceType} />
    </section>
  );
}
