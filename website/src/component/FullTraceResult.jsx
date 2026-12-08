import React, { useEffect, useRef, useState } from "react";

function formatCentiseconds(centiseconds) {
  const minutes = Math.floor(centiseconds / 6000);
  const seconds = Math.floor(centiseconds / 100) % 60;
  const fraction = String(centiseconds % 100).padStart(2, "0");
  return minutes ? `${minutes}:${String(seconds).padStart(2, "0")}.${fraction}` : `${seconds}.${fraction}`;
}

export function TraceClock({ startedAt }) {
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    const id = setInterval(() => setNow(performance.now()), 80);
    return () => clearInterval(id);
  }, [startedAt]);
  return <span className="trace_clock" role="timer" aria-label="Elapsed time">{formatCentiseconds(Math.floor((now - startedAt) / 10))}</span>;
}

function groupTargets(targets) {
  const pairs = [];
  for (let i = 0; i < targets.length; i += 2) {
    pairs.push(targets.slice(i, i + 2).map((target) => target.letter).join(""));
  }
  return pairs.join("  ");
}

export function FullTraceResult({ round, score, elapsed, cornerSplit, onNew }) {
  const totalTicks = elapsed === null ? null : Math.floor(elapsed / 10);
  const cornerTicks = Math.floor(cornerSplit / 10);
  const titleRef = useRef(null);
  useEffect(() => { titleRef.current?.focus({ preventScroll: true }); }, []);
  return (
    <section className="trace_summary" aria-label="Trace result">
      <h2 tabIndex={-1} ref={titleRef}>Trace complete</h2>
      {totalTicks !== null && <strong className="trace_total" aria-label="Total time">{formatCentiseconds(totalTicks)}</strong>}
      <div className="trace_summary_score">{score.firstTry}/{score.total} first try</div>
      {round.phases.map((phase) => {
        const corner = phase.pieceType === "corner";
        const name = corner ? "Corners" : "Edges";
        return (
          <div className="trace_phase_result" key={phase.pieceType}>
            <div><strong>{name}</strong>
              <span className="trace_pairs">{groupTargets(phase.targets) || "—"}</span>
              {phase.orientationLetters.length > 0 && <span>{corner ? "Twists" : "Flips"} · {phase.orientationLetters.join(" ")}</span>}
              {phase.parityLetter && <span>Parity · {phase.parityLetter}</span>}
            </div>
            {totalTicks !== null && <time aria-label={name + " time"}>{formatCentiseconds(corner ? cornerTicks : totalTicks - cornerTicks)}</time>}
          </div>
        );
      })}
      <button type="button" className="trace_start" onClick={onNew}>New scramble</button>
    </section>
  );
}
