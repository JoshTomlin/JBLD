import React, { useEffect, useMemo, useRef, useState } from "react";
import { analyzeDnf, editedTurns, indexDnfCases } from "../utils/dnfAnalysis";
import { SolveReplay } from "./SolveReplay";
import "./DnfReview.css";

function Finish({ analysis }) {
  const { edges, corners } = analysis;
  const groups = [
    ["Edge cycles", edges.cycles.map((cycle) => cycle.join(" → "))],
    ["Corner cycles", corners.cycles.map((cycle) => cycle.join(" → "))],
    ["Flipped in place", edges.flipped],
    ["Twisted in place", corners.twisted.map(({ piece, direction }) => piece + " " + direction)],
  ].filter(([, values]) => values.length);
  return (
    <details className="dnf_finish">
      <summary>Unsolved pieces</summary>
      <dl>{groups.map(([label, values]) => (
        <div key={label}><dt>{label}</dt><dd>{values.join(" · ")}</dd></div>
      ))}</dl>
    </details>
  );
}

function describe(edit, total) {
  const { at, remove, insert, caseRef } = edit;
  const replacement = caseRef ? caseRef.pieceType + " " + caseRef.caseCode : insert[0];
  if (!remove.length) return at === total ? "Add " + replacement + " at the end"
    : "Insert " + replacement + " before turn " + (at + 1);
  if (remove.length === 1 && !caseRef) {
    return insert.length ? "Turn " + (at + 1) + " · " + remove[0] + " → " + replacement
      : "Remove " + remove[0] + " at turn " + (at + 1);
  }
  const range = "turns " + (at + 1) + "–" + (at + remove.length);
  return replacement ? "Replace " + range + " with " + replacement : "Remove " + range;
}

function openAtEdit(recording, edit, changed) {
  const { scramble } = recording;
  const moves = changed ? editedTurns(recording.moves, edit) : recording.moves;
  const end = edit.at + (changed ? edit.insert.length : edit.remove.length);
  const segments = [
    { start: 0, end: edit.at, label: "Before" },
    { start: edit.at, end, label: changed ? "Edit" : "Turn" },
    { start: end, end: moves.length, label: "After" },
  ].filter((part) => part.end > part.start);
  return {
    title: (changed ? "With change" : "Recorded") + " · " + describe(edit, recording.moves.length),
    initialPosition: Math.max(0, edit.at - 3),
    timeline: { scramble, moves, segments },
  };
}

export default function DnfReview({ solve, onEdit, loadLibrary }) {
  const [library, setLibrary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(0);
  const [replay, setReplay] = useState(null);
  const active = useRef(true);
  useEffect(() => () => { active.current = false; }, []);
  const analysis = useMemo(() => analyzeDnf(solve, library), [solve, library]);
  if (!analysis) return null;
  const { issue, solved, suggestions = [], recording, truncated } = analysis;
  const edit = suggestions[selected] || suggestions[0];
  const label = edit && describe(edit, recording.moves.length);
  const many = suggestions.length > 1;
  const reason = typeof solve.dnf_reason === "string" ? solve.dnf_reason : "";

  async function checkCases() {
    setLoading(true);
    setError("");
    try {
      const { entries, totalCount } = await loadLibrary();
      if (!entries?.length || totalCount > entries.length) throw new Error();
      const index = new Map();
      for (let i = 0; i < entries.length; i += 40) {
        if (!active.current) return;
        indexDnfCases(entries.slice(i, i + 40), index);
        await new Promise((resume) => setTimeout(resume, 0));
      }
      if (!active.current) return;
      setSelected(0);
      setLibrary(index);
    } catch {
      if (active.current) setError("Couldn’t load the full library. Try again.");
    } finally {
      if (active.current) setLoading(false);
    }
  }

  function reviewSuggestion(category) {
    const kind = edit.caseRef?.pieceType;
    onEdit(solve, {
      category,
      stage: kind ? kind[0].toUpperCase() + kind.slice(1) : "",
      label,
      confirmation: {
        version: 1, turnNumber: edit.at + 1, remove: edit.remove, insert: edit.insert,
        caseRef: edit.caseRef, orientation: recording.view, label,
        parserVersion: solve.recordingContext?.parserVersion,
        ambiguous: many, scope: library ? "library" : "quarter-turn",
      },
    });
  }

  return (
    <section className="dnf_review" aria-label="Why this DNF?">
      <div className="dnf_header">
        <h3>Why this DNF?</h3>
        <button type="button" aria-haspopup="dialog" onClick={() => onEdit(solve)}>
          {reason ? "Edit reason" : "Add reason"}
        </button>
      </div>
      {reason && <p className="dnf_saved">{reason}
        {typeof solve.dnf_confirmation?.label === "string" && <> · {solve.dnf_confirmation.label}</>}
      </p>}
      {issue ? <p>{issue}</p> : solved ? <p>The recorded moves finish solved. The DNF is unchanged.</p> : <>
        {edit ? <>
          <p>{many ? (truncated ? "At least " : "") + suggestions.length + " changes solve this recording. Check the alternatives."
            : "One " + (library ? "algorithm" : "quarter-turn") + " change solves this recording."}</p>
          {many ? (
            <select aria-label="Replay a possible change" value={suggestions.indexOf(edit)}
              onChange={(event) => setSelected(Number(event.target.value))}>
              {suggestions.map((item, index) => <option key={index} value={index}>
                {describe(item, recording.moves.length)}
              </option>)}
            </select>
          ) : <strong>{label}</strong>}
          <p>Turn numbers count individual face turns before display shortcuts.</p>
          <div className="dnf_actions">
            <button type="button" aria-haspopup="dialog" onClick={() => setReplay(openAtEdit(recording, edit, false))}>
              Replay original
            </button>
            <button type="button" aria-haspopup="dialog" onClick={() => setReplay(openAtEdit(recording, edit, true))}>
              Replay change
            </button>
            {!reason && <>
              <button type="button" aria-haspopup="dialog" onClick={() => reviewSuggestion("Wrong Exec")}>Use Wrong Exec</button>
              {edit.caseRef && <button type="button" aria-haspopup="dialog" onClick={() => reviewSuggestion("Forgot Memo")}>
                Use Forgot Memo
              </button>}
            </>}
          </div>
        </> : <>
          <p>{library ? "No single turn or library change at a comm boundary solved this recording."
            : "No single quarter-turn change solved this recording."}</p>
          {!library && <button className="dnf_library" type="button" disabled={loading} onClick={checkCases}>
            {loading ? "Checking algorithms…" : "Check my algorithms"}
          </button>}
          {error && <p role="alert">{error}</p>}
        </>}
        {recording.legacy && <p>Older recording. Cube connection quality is unknown.</p>}
        <Finish analysis={analysis} />
      </>}
      {replay && <SolveReplay {...replay} onClose={() => setReplay(null)} />}
    </section>
  );
}
