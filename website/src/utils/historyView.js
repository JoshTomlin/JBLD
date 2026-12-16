import { computeSessionAggregateStats, isDnfValue } from "./solveAverages";
import { formatSydneyIso } from "./sydneyTime";

// History updates replace the affected arrays. A timer tick or new cube turn
// can reuse the same summary without keeping old sessions alive.
const summaries = new WeakMap();
export function historyView(history, scope = "all") {
  let scopes = summaries.get(history);
  if (!scopes) {
    scopes = new Map();
    summaries.set(history, scopes);
  }
  if (scopes.has(scope)) return scopes.get(scope);
  const solves = scope === "all" ? history : history.filter((solve) => solve.practice_type === scope);
  const recent = solves.slice().reverse();
  const successful = solves.filter((solve) => !isDnfValue(solve.DNF));
  const timed = successful.filter((solve) => Number.isFinite(parseFloat(solve.time_solve)));
  const chartTimes = timed.slice(-20).map((solve) => parseFloat(solve.time_solve));
  const best = timed.reduce((min, solve) => Math.min(min, parseFloat(solve.time_solve)), Infinity);
  const summary = {
    solves, recent, chartTimes, best: timed.length ? best : null,
    completedCount: successful.length, dnfCount: solves.length - successful.length,
    edges: solves.filter((solve) => solve.practice_type === "edges").length,
    corners: solves.filter((solve) => solve.practice_type === "corners").length,
    stats: computeSessionAggregateStats(solves),
  };
  scopes.set(scope, summary);
  return summary;
}

const rankings = new WeakMap();
export function rankInHistory(solve, pool) {
  if (!solve || !Array.isArray(pool) || isDnfValue(solve.DNF)) return null;
  let ranks = rankings.get(pool);
  if (!ranks) {
    ranks = new Map();
    pool.filter((row) => !isDnfValue(row.DNF) && Number.isFinite(parseFloat(row.time_solve)))
      .sort((a, b) => parseFloat(a.time_solve) - parseFloat(b.time_solve))
      .forEach((row, i) => {
        if (row.id) ranks.set("id:" + row.id, i + 1);
        if (row.date && !ranks.has(row.date)) ranks.set(row.date, i + 1);
      });
    rankings.set(pool, ranks);
  }
  return ranks.get(solve.id ? "id:" + solve.id : solve.date) || null;
}

function field(value) {
  if (value == null) return "";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return '"' + text.replace(/"/g, '""') + '"';
}

export function sessionCsv(solves, averages) {
  const headers = [...new Set(solves.flatMap(Object.keys))];
  const summary = Object.keys(averages);
  const rows = [
    summary.join(","),
    summary.map((key) => field(averages[key]?.time ?? averages[key])).join(","),
    "",
    headers.map(field).join(","),
  ];
  for (const solve of solves) {
    rows.push(headers.map((key) => {
      const value = solve[key];
      return field(value != null && (key === "date" || key === "updatedAt") ? formatSydneyIso(value) : value);
    }).join(","));
  }
  return rows.join("\r\n");
}
