import React from "react";

export default function LastSolve({ solve, summary, practice, onOpen }) {
  const title = practice ? "Last practise solve" : "Last solve";
  if (!solve) {
    return (
      <div className="last_solve_block last_solve_empty">
        <div className="last_solve_heading">{title}</div>
        <p>{practice ? "Your next practise result will appear here." : "Your next result and letter pairs will appear here."}</p>
      </div>
    );
  }

  return (
    <button type="button" className="last_solve_block last_solve_link"
      aria-label={`Open ${title.toLowerCase()} details`} onClick={() => onOpen(solve)}>
      <span className="last_solve_heading">{title}<span className="last_solve_disclosure">View details <span aria-hidden="true">→</span></span></span>
      <span className="last_solve_metrics">
        {summary.metrics.map((metric) => (
          <span key={metric.label} className="last_solve_metric">
            <span className="split_metric_label">{metric.label}</span>
            <span className="split_metric_value">{metric.value}</span>
          </span>
        ))}
      </span>
      <span className="last_solve_summary">
        {summary.lines.map((line) => (
          <span key={line.label} className="last_solve_comm_line">
            <span className="last_solve_comm_label">{line.label}</span>
            <span className="last_solve_comm_value">{line.value}</span>
          </span>
        ))}
      </span>
    </button>
  );
}
