import React, { useEffect, useRef, useState } from "react";
import { getDrillTargetGroups } from "../utils/drillTargets";
import { matchesTraceAnswer } from "../utils/traceTrainer";
import TraceCube from "./TraceCube";
import { LetterPad, useLetterKeys, useLetterRejection } from "./TracePractice";

export default function MemoTracePrompt({ round, settings = {}, onComplete }) {
  const containerRef = useRef(null);
  const [position, setPosition] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [rejection, rejectLetter] = useLetterRejection();
  const letters = getDrillTargetGroups(round.pieceType, settings, { includeBuffer: true })
    .flatMap(({ stickers }) => stickers.map(({ letter }) => letter));
  const step = round.targets[position];
  const [typed, clearTyped] = useLetterKeys({
    letters,
    containerRef,
    onLetter: (value) => checkAnswer(value),
    onPasteAnswer: (value) => checkAnswer(value, true),
    disabled: !step,
  });
  useEffect(() => {
    containerRef.current?.focus({ preventScroll: true });
  }, []);

  function checkAnswer(value, allowPair = false) {
    if (!step) return;
    clearTyped();
    const remaining = round.targets.slice(position).map(({ letter }) => letter);
    const count = allowPair && matchesTraceAnswer(value, remaining) ? remaining.length
      : matchesTraceAnswer(value, [step.letter]) ? 1 : 0;
    if (!count) {
      rejectLetter(value);
      return;
    }
    const next = position + count;
    rejectLetter(null);
    setRevealed(false);
    setPosition(next);
    if (next === round.targets.length) onComplete();
  }

  function handleReveal() {
    clearTyped();
    rejectLetter(null);
    setRevealed(true);
  }

  if (!step) return null;
  const prefix = round.targets.slice(0, position).map(({ letter }) => letter).join(" ");
  const cue = typed || (revealed ? step.letter : rejection && "Try again");

  return (
    <section className="trace_exercise" ref={containerRef} tabIndex={-1} aria-label="Trace memo pair">
      <TraceCube slotMap={round.slotMap} highlight={step.source} orientation={settings.CUBE_OREINTATION} />
      <div className="trace_answer_panel">
        <div className="trace_progress">
          <span>{round.buffer} buffer · {position + 1} of {round.targets.length}</span>
          <button type="button" className="trace_reveal" onClick={handleReveal}>
            Reveal
          </button>
        </div>
        <LetterPad letters={letters} onLetter={checkAnswer} rejection={rejection} revealedLetter={revealed && step.letter} />
        <div className="trace_result" role="status" aria-live="polite" aria-atomic="true">
          <span className="trace_feedback">
            {prefix && (!revealed || rejection) && <span>{prefix}{cue && " · "}</span>}
            {cue && <span className={rejection && !revealed ? "trace_missed" : undefined}>{cue}</span>}
            {rejection && <span className="trace_feedback_detail">
              {revealed ? " Try again." : ""} {rejection.letter}, attempt {rejection.attempt}.
            </span>}
          </span>
        </div>
      </div>
    </section>
  );
}
