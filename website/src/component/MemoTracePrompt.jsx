import React, { useEffect, useRef, useState } from "react";
import { getDrillTargetGroups } from "../utils/drillTargets";
import { matchesTraceAnswer } from "../utils/traceTrainer";
import TraceCube from "./TraceCube";
import { LetterPad, useLetterKeys } from "./TracePractice";

export default function MemoTracePrompt({ round, settings = {}, onComplete }) {
  const containerRef = useRef(null);
  const [position, setPosition] = useState(0);
  const [feedback, setFeedback] = useState("");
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
      setFeedback("Try again");
      return;
    }
    const next = position + count;
    setFeedback("");
    setPosition(next);
    if (next === round.targets.length) onComplete();
  }

  if (!step) return null;

  return (
    <section className="trace_exercise" ref={containerRef} tabIndex={-1} aria-label="Trace memo pair">
      <TraceCube slotMap={round.slotMap} highlight={step.source} orientation={settings.CUBE_OREINTATION} />
      <div className="trace_answer_panel">
        <div className="trace_progress">
          <span>{round.buffer} buffer · {position + 1} of {round.targets.length}</span>
          <button type="button" className="trace_reveal" onClick={() => { clearTyped(); setFeedback(step.letter); }}>
            Reveal
          </button>
        </div>
        <LetterPad letters={letters} onLetter={checkAnswer} />
        <div className="trace_result" role="status" aria-live="polite" aria-atomic="true">
          {typed || feedback || round.targets.slice(0, position).map(({ letter }) => letter).join(" ")}
        </div>
      </div>
    </section>
  );
}
