import { isDnfValue } from "./solveAverages";

export const metrics = {
  total: "Total", memo: "Memo", exec: "Exec", edges: "Edges", corners: "Corners",
  tps: "TPS", algs: "Algs", pauses: "Pauses",
};

const keys = Object.keys(metrics);
export const recentCount = 20;

// Accuracy includes every attempt. Measurements and records are for successes
// only, with a separate denominator for each available measurement.
export function solveStats(solves, measure) {
  const stats = Object.fromEntries(keys.map((key) => [key, { count: 0, sum: 0, best: null }]));
  const ranked = [];
  let successes = 0;
  let rolling = 0;
  const rows = solves.map((solve, index) => {
    const success = !isDnfValue(solve.DNF);
    if (success) {
      successes += 1;
      rolling += 1;
    }
    if (index >= recentCount && !isDnfValue(solves[index - recentCount].DNF)) rolling -= 1;
    const window = Math.min(index + 1, recentCount);
    const row = { solve, number: index + 1, rolling, window, accuracy: 100 * rolling / window };
    if (!success) return row;
    const values = measure(solve);
    for (const key of keys) {
      const value = values[key];
      if (!Number.isFinite(value) || value < 0 || (key === "total" && value === 0)) continue;
      row[key] = value;
      const metric = stats[key];
      metric.count += 1;
      metric.sum += value;
      if (!metric.best || (key === "tps" ? value > metric.best[key] : value < metric.best[key])) {
        metric.best = row;
      }
    }
    // Keep the ten fastest in chronological tie order without sorting history.
    if (row.total != null && (ranked.length < 10 || row.total < ranked[9].total)) {
      const position = ranked.findIndex((other) => row.total < other.total);
      ranked.splice(position < 0 ? ranked.length : position, 0, row);
      if (ranked.length > 10) ranked.pop();
    }
    return row;
  });
  return { rows, successes, stats, ranked };
}

// Keep the highs and lows of each bucket on long histories. The cursor
// can still select every original result.
export function progressPath(rows, key) {
  let min = key === "accuracy" ? 0 : Infinity;
  let max = key === "accuracy" ? 100 : -Infinity;
  const indexes = [0];
  const step = Math.ceil(rows.length / 200);
  for (let i = 0; i < rows.length; i += step) {
    let low = i;
    let high = i;
    for (let j = i + 1; j < Math.min(i + step, rows.length); j += 1) {
      if (rows[j][key] < rows[low][key]) low = j;
      if (rows[j][key] > rows[high][key]) high = j;
    }
    min = Math.min(min, rows[low][key]);
    max = Math.max(max, rows[high][key]);
    indexes.push(Math.min(low, high));
    if (low !== high) indexes.push(Math.max(low, high));
  }
  indexes.push(rows.length - 1);
  const x = (i) => i * 100 / (rows.length - 1);
  const y = (i) => min === max ? 50 : 100 * (max - rows[i][key]) / (max - min);
  const path = indexes.map((i) => x(i).toFixed(2) + " " + y(i).toFixed(2)).join(" L ");
  return { x, y, path: "M " + path, min, max };
}
