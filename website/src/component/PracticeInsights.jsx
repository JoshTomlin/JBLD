import React, { useMemo, useState } from "react";
import { attemptWindow, commHistory, libraryKey, practicePlan } from "../utils/practiceInsights";
import { isDnfValue } from "../utils/solveAverages";
import { formatSydneyDateTime } from "../utils/sydneyTime";
import "./PracticeInsights.css";

const names = { edge: "Edge", corner: "Corner", flip: "Flip", twist: "Twist", parity: "Parity" };
const context = { transition: "Phase change", repeat: "Repeated target", break: "Cycle break", ordinary: "Between comms" };
const seconds = (number) => Number.isFinite(number) ? number.toFixed(2) + "s" : "—";

export function PracticeScope({ value, onChange }) {
  return (
    <div className="insight_switch" role="group" aria-label="Practise results">
      {[["all", "All"], ["edges", "Edges"], ["corners", "Corners"]].map(([id, name]) =>
        <button type="button" key={id} aria-pressed={value === id} onClick={() => onChange(id)}>{name}</button>)}
    </div>
  );
}

export function AttemptWindow({ solves, onOpen }) {
  if (!solves.length) return null;
  const { recent, total, current, previous, comparable } = attemptWindow(solves);
  return (
    <section className="insight_section" aria-label="Recent attempts">
      <div className="insight_heading">
        <strong>Last {recent.length} {recent.length === 1 ? "attempt" : "attempts"}</strong>
        <span>{total.successes}/{total.total} successful</span>
      </div>
      <div className="attempt_marks">
        {recent.map((solve, index) => {
          const dnf = isDnfValue(solve.DNF);
          const label = [dnf ? "DNF" : "Success", solve.time_solve != null ? seconds(Number(solve.time_solve)) : "",
            solve.date ? formatSydneyDateTime(solve.date) : ""].filter(Boolean).join(" · ");
          return <button type="button" key={solve.id || index} aria-label={label} title={label}
            className={dnf ? "attempt_dnf" : ""} onClick={() => onOpen(solve)}>{dnf ? "×" : "✓"}</button>;
        })}
      </div>
      {previous.total === 10 && (
        <div className="insight_summary">
          {comparable && <span>Median success {seconds(previous.median)} → {seconds(current.median)}</span>}
          <span>Previous 10 to latest 10 · {previous.successes}/10 → {current.successes}/10 successful</span>
          {!comparable && <span>Median comparison needs five timed successes in each group.</span>}
        </div>
      )}
    </section>
  );
}

function Evidence({ row }) {
  if (row.metric === "reliability") {
    const notes = [];
    if (row.misses) notes.push(row.misses + (row.misses === 1 ? " confirmed DNF" : " confirmed DNFs") +
      " in " + row.seen + (row.seen === 1 ? " attempt" : " attempts") + " with this case");
    if (row.issues) notes.push(row.issues + "/" + row.count + " drills needed review");
    if (row.retries) notes.push(row.retries + (row.retries === 1 ? " retry" : " retries"));
    if (row.skips) notes.push(row.skips + " skipped");
    if (row.peeks) notes.push(row.peeks + (row.peeks === 1 ? " peek" : " peeks"));
    if (row.lastClean) notes.push("Clean first try " + formatSydneyDateTime(row.lastClean));
    return <span>{notes.join(" · ")}</span>;
  }
  if (!row.metric) return <span>{Number.isFinite(row.gap) ? context[row.context] + " · " + seconds(row.gap) + " gap"
    : "Recorded case"}{Number.isFinite(row.exec) && " · " + seconds(row.exec) + " execution"}</span>;
  return (
    <span>
      {row.metric === "exec" ? "Execution" : context[row.context] + " gap"} · {row.n} samples in {row.attempts} attempts
      {" · "}{seconds(row.typical)} vs {seconds(row.baseline)} across {row.peerCount} similar comms
      {" · ≈"}{row.score.toFixed(1)}s per 100 attempts
    </span>
  );
}

export function PractiseNext({ solves, observe, records, onStart, selected = null, scope = "all" }) {
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const plan = useMemo(() => practicePlan(solves, records, observe, selected, scope), [solves, records, observe, selected, scope]);
  const { trace } = plan;
  if (!plan.suggestions.length && !trace) return null;
  const hasEvidence = plan.retry.length || plan.slow.length || trace;
  async function start(mode, rows) {
    setError("");
    setLoading(true);
    try {
      await onStart(rows, mode, scope);
    } catch (error) {
      setError(error.message || "Couldn’t open practice. Try again.");
      setLoading(false);
    }
  }
  return (
    <section className="insight_section" aria-label="Practise next">
      <div className="insight_heading">
        <strong>Practise next</strong>
        {!selected && plan.suggestions.length > 0 && <button type="button" disabled={loading} onClick={() => start("block", plan.suggestions)}>
          Start mixed review
        </button>}
      </div>
      {trace && <div className="practice_pick">
        <div><strong>Trace · {trace.sticker}</strong>
          <span>{trace.misses}/{trace.count} reads needed a retry or reveal
            {trace.wrong && " · First answer " + trace.wrong + " on " + trace.wrongCount}</span>
        </div>
        <div className="practice_pick_actions">
          <button type="button" disabled={loading} onClick={() => start("trace", [trace])}>Identify</button>
        </div>
      </div>}
      {plan.suggestions.slice(0, selected ? 2 : 7).map((row) => {
        const name = names[row.pieceType] + " " + row.caseCode;
        return (
          <div key={libraryKey(row)} className="practice_pick">
            <div><strong>{name}</strong><Evidence row={row} /></div>
            <div className="practice_pick_actions">
              {["edge", "corner"].includes(row.pieceType) && (
                <button type="button" disabled={loading} onClick={() => start("memo", [row])} aria-label={"Memo " + name}>Memo</button>
              )}
              <button type="button" disabled={loading} onClick={() => start("review", [row])} aria-label={"Drill " + name}>Drill</button>
            </div>
          </div>
        );
      })}
      {!hasEvidence ? <span className="insight_hint">Recent cases for review. Too few comparable timings for a trend.</span> : null}
      <details className="insight_hint">
        <summary>How cases are chosen</summary>
        <p>Cases you confirmed on a DNF come first. Each attempt where the case was parsed or confirmed counts once.
          A DNF alone never counts against a comm.</p>
        <p>We rank by confirmed misses and drills needing retries, peeks or skips. We add five to each denominator
          before adding the two rates, to give less weight to sparse results.</p>
        {trace && <p>Identify practises every sticker of the piece that needed the most help across recent Trace reads.</p>}
        <p>Speed uses {plan.measured} recorded attempts, up to 50. Each mode is measured separately.
          We compare median gaps in the same context and execution
          within two moves of similar cases. A gap can include a regrip or correction. The first comm has no preceding gap.</p>
        <p>Estimated seconds per 100 use timed appearances per 100 × excess median seconds × samples / (samples + 5).
          This gives less weight to sparse results.</p>
        {!selected && <p>Mixed review fills up to ten slots with these cases, less recently seen algorithms and one random comparison.</p>}
      </details>
      {error && <span role="alert" className="insight_error">{error}</span>}
    </section>
  );
}

export function CaseHistory({ solves, observe, title }) {
  const [order, setOrder] = useState("recent");
  const cases = useMemo(() => commHistory(solves.flatMap(observe), order), [solves, observe, order]);
  return (
    <section className="chart_card" aria-label={title}>
      <div className="chart_card_header">
        <div className="chart_card_title">{title}</div>
        <div className="insight_switch" role="group" aria-label="Order comms">
          {["recent", "frequent"].map((key) => <button type="button" key={key} aria-pressed={order === key}
            onClick={() => setOrder(key)}>{key === "recent" ? "Recent" : "Frequent"}</button>)}
        </div>
      </div>
      {cases.length ? <div className="stats_comm_list">
        {cases.map((entry) => (
          <article key={entry.key} className="stats_comm_card">
            <div className="stats_comm_identity">
              <div className="stats_comm_title_row">
                <div className="stats_comm_token">{entry.token}</div>
                <div className={`stats_comm_phase stats_comm_phase_${entry.phase}`}>{entry.phase}</div>
              </div>
              <div className="stats_comm_meta">
                Seen {entry.count} {entry.count === 1 ? "time" : "times"}
                {entry.lastSeen ? " · " + formatSydneyDateTime(entry.lastSeen) : ""}
              </div>
            </div>
            <div className="stats_comm_metrics">
              <div className="stats_comm_metric">
                <span>Gap ({entry.gapCount})</span><strong>{seconds(entry.avgRecog)}</strong>
              </div>
              <div className="stats_comm_metric">
                <span>Exec ({entry.execCount})</span><strong>{seconds(entry.avgExec)}</strong>
              </div>
            </div>
          </article>
        ))}
      </div> : <div className="empty_chart_state">No comms yet</div>}
    </section>
  );
}
