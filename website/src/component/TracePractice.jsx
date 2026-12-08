import React, { useEffect, useRef, useState } from "react";
import TraceCube from "./TraceCube";
import { getDrillTargetGroups } from "../utils/drillTargets";
import { createTraceRound, matchesTraceAnswer } from "../utils/traceTrainer";
import "./TracePractice.css";

const modes = [
  ["identify", "Identify"],
  ["pair", "Trace pair"],
  ["chain", "Trace chain"],
];

function TraceExercise({ settings, mode, pieceType }) {
  const makeRound = (previousSticker) => createTraceRound({ settings, mode, pieceType, previousSticker });
  const [round, setRound] = useState(() => makeRound());
  const [position, setPosition] = useState(0);
  const [input, setInput] = useState("");
  const [feedback, setFeedback] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [missed, setMissed] = useState(false);
  const [score, setScore] = useState({ firstTry: 0, total: 0 });
  const answerField = useRef(null);
  const composing = useRef(false);
  const [editing, setEditing] = useState(false);
  const [keyboardFrame, setKeyboardFrame] = useState(null);
  const step = round.targets[position];
  const identify = mode === "identify";
  const [autoCheck] = useState(() => getDrillTargetGroups(pieceType, settings, { includeBuffer: identify })
    .every(({ stickers }) => stickers.every(({ letter }) => Array.from(letter).length === 1)));

  useEffect(() => {
    if (window.matchMedia?.("(pointer: fine)").matches) {
      answerField.current?.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    if (!editing || !window.matchMedia?.("(pointer: coarse)").matches) {
      setKeyboardFrame(null);
      return;
    }
    // Android Chrome may resize only the visual viewport when its keyboard opens.
    const viewport = window.visualViewport;
    function fitKeyboard() {
      const height = Math.round(viewport?.height ?? window.innerHeight);
      const width = viewport?.width ?? window.innerWidth;
      if (height > 520 || width > 960 || (viewport?.scale ?? 1) > 1.05) {
        setKeyboardFrame(null);
        return;
      }
      const top = Math.round(viewport?.offsetTop ?? 0);
      setKeyboardFrame((frame) => frame?.height === height && frame.top === top ? frame : { height, top });
    }
    fitKeyboard();
    viewport?.addEventListener("resize", fitKeyboard);
    viewport?.addEventListener("scroll", fitKeyboard);
    window.addEventListener("resize", fitKeyboard);
    return () => {
      viewport?.removeEventListener("resize", fitKeyboard);
      viewport?.removeEventListener("scroll", fitKeyboard);
      window.removeEventListener("resize", fitKeyboard);
    };
  }, [editing]);

  function advance(count, skipped = false) {
    const next = position + count;
    const complete = next === round.targets.length;
    const shown = round.targets.slice(complete ? 0 : position, next).map(({ letter }) => letter).join(" ");
    const firstTry = count - (missed || revealed || skipped ? 1 : 0);
    setScore((previous) => ({ firstTry: previous.firstTry + firstTry, total: previous.total + count }));
    setFeedback(skipped ? `Shown · ${step.letter}` : !identify && complete ? `${shown} · Complete` : `${shown} ✓`);
    setInput("");
    setRevealed(false);
    setMissed(false);
    if (complete) {
      setRound(makeRound(identify ? step.sticker : undefined));
      setPosition(0);
    } else {
      setPosition(next);
    }
  }

  function checkAnswer(value) {
    if (!value.trim() || !step) return;
    const remaining = round.targets.slice(position).map(({ letter }) => letter);
    for (let count = 1; count <= remaining.length; count += 1) {
      if (matchesTraceAnswer(value, remaining.slice(0, count))) {
        advance(count);
        return;
      }
    }
    setMissed(true);
    setInput("");
    setFeedback("Try again");
  }

  function submit(event) {
    event.preventDefault();
    if (!composing.current) checkAnswer(input);
    answerField.current?.focus({ preventScroll: true });
  }

  function handleReveal() {
    if (revealed) {
      advance(1, true);
    } else {
      setMissed(true);
      setRevealed(true);
      setFeedback(`${step.sticker} · ${step.letter}`);
    }
    if (editing) answerField.current?.focus({ preventScroll: true });
  }

  if (!step) return <p className="trace_practice_empty">No targets available for this letter scheme.</p>;

  return (
    <div className="trace_exercise" data-keyboard={keyboardFrame ? "open" : undefined}
      style={keyboardFrame ? {
        "--trace-keyboard-top": `${keyboardFrame.top}px`,
        "--trace-keyboard-height": `${keyboardFrame.height}px`,
      } : undefined}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setEditing(false); }}>
      {keyboardFrame && (
        <button type="button" className="trace_hide_keyboard" onClick={() => {
          setEditing(false);
          answerField.current?.blur();
        }}>Hide keyboard</button>
      )}
      <TraceCube slotMap={round.slotMap} highlight={step.source} orientation={settings.CUBE_OREINTATION} />
      <div className="trace_answer_panel">
        <div className="trace_progress">
          <span>{identify ? (pieceType === "edge" ? "Edge sticker" : "Corner sticker") : `${round.buffer} buffer · ${position + 1} of ${round.targets.length}`}</span>
          {score.total > 0 && <span>{score.firstTry}/{score.total} first try</span>}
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
        <form onSubmit={submit} className="trace_answer_form">
          <label htmlFor="trace-answer">{identify ? "Sticker letter" : "Where does this sticker go?"}</label>
          <div className="trace_input_row">
            <input id="trace-answer" ref={answerField} value={input} onFocus={() => setEditing(true)}
              aria-describedby="trace-feedback" placeholder={identify ? "Letter" : "Target letter"}
              autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
              enterKeyHint="go" onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
              onChange={(event) => {
                const value = event.target.value;
                setInput(value);
                if (autoCheck && !composing.current && !event.nativeEvent.isComposing) checkAnswer(value);
              }} />
            {(!autoCheck || input.trim()) && <button type="submit" className="trace_check" disabled={!input.trim()}>Check</button>}
            <button type="button" className="trace_reveal" onClick={handleReveal}>
              {revealed ? "Next" : "Reveal"}
            </button>
          </div>
        </form>
        <div id="trace-feedback" className={missed && !revealed ? "trace_feedback trace_missed" : "trace_feedback"}
          role="status" aria-live="polite" aria-atomic="true">{feedback}</div>
      </div>
    </div>
  );
}

export default function TracePractice({ settings = {} }) {
  const [pieceType, setPieceType] = useState("edge");
  const [mode, setMode] = useState("identify");
  const exerciseKey = JSON.stringify([mode, pieceType, settings.LETTER_PAIRS_DICT,
    settings.CORNER_BUFFER, settings.EDGES_BUFFER, settings.CUBE_OREINTATION]);
  return (
    <section className="trace_practice" aria-label="Trace practice">
      <div className="trace_toolbar">
        <div className="trace_choices" role="group" aria-label="Exercise">
          {modes.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>{label}</button>
          ))}
        </div>
        <div className="trace_choices" role="group" aria-label="Pieces">
          <button type="button" aria-pressed={pieceType === "edge"} onClick={() => setPieceType("edge")}>Edges</button>
          <button type="button" aria-pressed={pieceType === "corner"} onClick={() => setPieceType("corner")}>Corners</button>
        </div>
      </div>
      <TraceExercise key={exerciseKey} settings={settings} mode={mode} pieceType={pieceType} />
    </section>
  );
}
