import React from "react";

export default function RecordingSummary({ solve }) {
  const context = solve.recordingContext;
  if (!context) return null;
  const count = solve.move_timeline?.length || 0;
  return (
    <details className="solve_recommendation_note">
      <summary>{solve.manualResult ? "Manual time · Splits unavailable"
        : context.warnings?.length ? "Check recording" : "Recording details"}</summary>
      {!solve.manualResult && <p>
        {context.timingSource === "last-cube-turn" ? "Timed to the last cube turn" : "Timed to stop"}
        {count > 0 && ` · ${context.timedMoves ?? 0}/${count} turns timed`}
        {Number.isFinite(context.longestGap) && ` · Longest gap ${context.longestGap.toFixed(2)}s`}
      </p>}
      {context.warnings?.map((message) => <p key={message}>{message}</p>)}
      {context.plannedScramble && <p>Planned · {context.plannedScramble}</p>}
      {context.recordedScramble && <p>Recorded · {context.recordedScramble}</p>}
    </details>
  );
}
