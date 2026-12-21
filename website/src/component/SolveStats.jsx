import React, { useMemo, useState } from "react";
import { formatSydneyDateTime } from "../utils/sydneyTime";
import { metrics, progressPath, recentCount, solveStats } from "../utils/solveStats";
import { AttemptWindow } from "./PracticeInsights";
import "./SolveStats.css";

function display(key, value, format) {
  if (!Number.isFinite(value)) return "—";
  if (key === "accuracy") return Number(value.toFixed(1)) + "%";
  if (key === "algs") return String(Number(value.toFixed(1)));
  if (key === "tps") return value.toFixed(2);
  return format(Math.round(value * 100) / 100);
}

function Plot({ rows, metric, format, onOpen }) {
  const [cursor, setCursor] = useState(null);
  const chart = useMemo(() => rows.length > 1 && progressPath(rows, metric), [rows, metric]);
  if (!chart) return <div className="solve_plot_empty">Two results needed for a trend.</div>;
  const selected = cursor ?? rows.length - 1;
  const row = rows[selected];
  const label = (value) => display(metric, value, format);
  const detail = metric === "accuracy" ? row.rolling + "/" + row.window + " · " : "";
  const date = "#" + row.number + " · " + formatSydneyDateTime(row.solve.date, { includeYear: true });
  const readout = detail + label(row[metric]);
  const x = chart.x(selected), y = chart.y(selected);
  return (
    <div className="solve_plot">
      <div className="solve_plot_axis" aria-hidden="true">
        {chart.min === chart.max ? <span>{label(chart.min)}</span> : <>
          <span>{label(chart.max)}</span><span>{label(chart.min)}</span>
        </>}
      </div>
      <div className="solve_plot_track">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 0 H100 M0 50 H100 M0 100 H100" stroke="var(--line)" />
          <path d={chart.path + " L100 100 L0 100 Z"} fill="var(--accent)" fillOpacity=".06" />
          <path d={chart.path} fill="none" stroke="var(--accent)" strokeWidth="2" />
          <path d={"M" + x + " 0 V100"} stroke="var(--accent)" strokeOpacity=".45" />
        </svg>
        <i style={{ left: x + "%", top: y + "%" }} />
        <input type="range" min={0} max={rows.length - 1} value={selected} aria-label="Inspect progress"
          aria-valuetext={date + " · " + readout} onChange={(event) => setCursor(Number(event.target.value))} />
      </div>
      <button type="button" className="solve_plot_readout" onClick={() => onOpen(row.solve)}
        aria-label={"Open solve " + date + " · " + readout}>
        <span>{date}</span><strong>{readout}</strong>
      </button>
    </div>
  );
}

function Progress({ rows, format, onOpen }) {
  const [metric, setMetric] = useState("accuracy");
  const [recent, setRecent] = useState(false);
  const measured = useMemo(() => rows.filter((row) => Number.isFinite(row[metric])), [rows, metric]);
  const points = useMemo(() => recent ? measured.slice(-recentCount) : measured, [recent, measured]);
  return (
    <section className="solve_progress" aria-label="Progress">
      <div className="solve_progress_controls">
        <select aria-label="Progress metric" value={metric} onChange={(event) => setMetric(event.target.value)}>
          <option value="accuracy">Accuracy · {rows.length >= recentCount ? "rolling 20" : "running"}</option>
          {Object.entries(metrics).map(([id, name]) => (
            <option key={id} value={id}>{name}</option>
          ))}
        </select>
        {measured.length > recentCount && (
          <div role="group" aria-label="Progress range">
            <button type="button" aria-pressed={recent} onClick={() => setRecent(true)}>Last 20</button>
            <button type="button" aria-pressed={!recent} onClick={() => setRecent(false)}>All</button>
          </div>
        )}
      </div>
      <Plot key={metric + "-" + recent + "-" + points.length} rows={points}
        metric={metric} format={format} onOpen={onOpen} />
    </section>
  );
}

function BestSolves({ ranked, format, onOpen }) {
  if (!ranked.length) return null;
  return (
    <details className="solve_ranked">
      <summary><span>Best solves</span><strong>{display("total", ranked[0].total, format)}</strong></summary>
      <div className="solve_rank_line" aria-hidden="true">
        <span>#</span><span>Date</span><span>Memo</span><span>Exec</span><span>Total</span>
      </div>
      {ranked.map((row, index) => (
        <button type="button" className="solve_rank_line" key={row.solve.id ?? row.number}
          onClick={() => onOpen(row.solve)}>
          <span>{index + 1}</span>
          <span>{formatSydneyDateTime(row.solve.date, { includeYear: true })}</span>
          <span>{display("memo", row.memo, format)}</span>
          <span>{display("exec", row.exec, format)}</span>
          <strong>{display("total", row.total, format)}</strong>
        </button>
      ))}
    </details>
  );
}

export default function SolveStats({ solves, measure, onOpen, format }) {
  const { rows, successes, ranked, stats } = useMemo(() => solveStats(solves, measure), [solves, measure]);
  if (!rows.length) return <p className="secondary_caption">No solves yet</p>;
  const dnfs = rows.length - successes;
  const latest = rows[rows.length - 1];
  return (
    <div className="solve_statistics">
      <div className="solve_accuracy">
        <strong>{display("accuracy", 100 * successes / rows.length)} <small>accuracy</small></strong>
        <span>{successes}/{rows.length} successful<br />{dnfs} {dnfs === 1 ? "DNF" : "DNFs"}</span>
      </div>
      <Progress rows={rows} format={format} onOpen={onOpen} />
      <BestSolves ranked={ranked} format={format} onOpen={onOpen} />
      <details className="solve_recent">
        <summary><span>Recent attempts</span><span>{latest.rolling}/{latest.window}</span></summary>
        <AttemptWindow solves={solves} onOpen={onOpen} />
      </details>
      {successes > 0 && (
        <table className="solve_metric_table" aria-label="Successful solves">
          <thead><tr><th>Successes</th><th>Count</th><th>Mean</th><th>Best</th></tr></thead>
          <tbody>
            {Object.entries(metrics).map(([key, name]) => {
              const { best, sum, count } = stats[key];
              const record = best && display(key, best[key], format);
              return (
                <tr key={key}>
                  <th scope="row">{name}</th>
                  <td>{count}</td>
                  <td className="solve_metric_mean">{display(key, count ? sum / count : null, format)}</td>
                  <td>{best ? <button type="button" onClick={() => onOpen(best.solve)}
                    aria-label={"Open best " + name + " · " + record}>{record}</button> : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
