import { buildCaseKey } from "./commIdentity";
import { normalizeAlgLibraryCaseCode } from "./algLibrarySpecialCases";
import { normalizeNotationText } from "./commNotation";
import { isDnfValue, readMeasurement, successfulTime } from "./solveAverages";

const mean = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[sorted.length % 2 ? mid : mid - 1]) / 2;
}

export function attemptWindow(solves) {
  const recent = solves.slice(-20);
  function summary(rows) {
    const successes = rows.filter((row) => !isDnfValue(row.DNF));
    const times = successes.map(successfulTime).filter(Number.isFinite);
    return { total: rows.length, successes: successes.length, median: median(times), timed: times.length };
  }
  const current = summary(recent.slice(-10));
  const previous = summary(recent.slice(0, -10));
  const comparable = previous.total === 10 && current.timed >= 5 && previous.timed >= 5;
  return { recent, total: summary(recent), current, previous, comparable };
}

export function libraryKey({ pieceType, caseCode }) {
  return JSON.stringify([pieceType, normalizeAlgLibraryCaseCode(pieceType, caseCode)]);
}

const usable = (solve) => !solve.manualResult && !solve.parseError && !solve.recordingContext?.warnings?.length;
const byTime = (a, b) => b.when - a.when || b.index - a.index;
const piece = (sticker) => [...String(sticker || "")].sort().join("");

// A repeated target cubie can be a cycle break or a correction. Keep it separate
// from ordinary gaps without treating it as proof of a particular memo route.
function gapContext(rows, index) {
  const row = rows[index], previous = rows[index - 1];
  if (!previous || previous.phase === "unknown") return null;
  if (previous.phase !== row.phase) return "transition";
  if (row.is_cycle_break || row.isCycleBreak) return "break";
  if (!row.special_type && Array.isArray(row.raw_comm) && row.raw_comm.length === 3) {
    const target = piece(row.raw_comm[1]);
    if (rows.slice(index + 1).some((later) => later?.phase === row.phase && !later.special_type &&
      Array.isArray(later.raw_comm) && later.raw_comm.slice(1).some((token) => piece(token) === target))) {
      return "repeat";
    }
  }
  return "ordinary";
}

// readRows supplies timing and lookup from the same paths as Solve details.
// A DNF is an attempt outcome, never a failure label for each observed comm.
export function observeSolve(solve, readRows) {
  const rows = readRows(solve);
  const settings = solve.recordingContext?.settings;
  const measured = usable(solve);
  const observations = [];
  rows.forEach((row, index) => {
    const code = row?.lookup?.caseCode;
    if (row?.phase === "unknown" || typeof code !== "string" || !code.trim() || code.includes("?")) return;
    const context = gapContext(rows, index);
    const execution = normalizeNotationText(row.alg).replace(/2'/g, "2");
    const length = readMeasurement(row.alg_length || row.moveCount);
    const moves = Number.isInteger(length) && length > 0 ? length : (execution ? execution.split(" ").length : 0);
    const exec = measured ? readMeasurement(row.exec) : null;
    observations.push({
      ...row.lookup, key: buildCaseKey(row, settings),
      token: row.lookup.label, phase: row.lookup.pieceType,
      when: new Date(solve.date || 0).getTime() || 0, index, moves, execution,
      gap: measured && context ? readMeasurement(row.recog) : null,
      exec: exec > 0 ? exec : null,
      context, mode: solve.practice_type || "full", solve,
    });
  });
  return observations;
}

function groupBy(values, key) {
  const groups = new Map();
  values.forEach((value) => {
    const id = key(value);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(value);
  });
  return [...groups.values()];
}

export function commHistory(observations, order = "recent", limit = 8) {
  return groupBy(observations, (obs) => obs.key).map((group) => {
    const latest = group.reduce((a, b) => byTime(a, b) < 0 ? a : b);
    const gaps = group.map((obs) => obs.gap).filter(Number.isFinite);
    const execs = group.map((obs) => obs.exec).filter(Number.isFinite);
    return { key: latest.key, token: latest.token, phase: latest.phase,
      lastSeen: latest.when || null, when: latest.when, index: latest.index,
      count: group.length, avgRecog: mean(gaps), avgExec: mean(execs),
      gapCount: gaps.length, execCount: execs.length };
  }).sort((a, b) => (order === "frequent" && b.count - a.count) || byTime(a, b)).slice(0, limit);
}

// The same directed case can have several algorithms. Separate executions by
// recorded sequence, or by length on older rows with no move text. A gap
// belongs to the case and its surrounding context, regardless of the algorithm.
function speedKey(item, metric) {
  const variant = metric === "gap" ? item.context : item.execution || item.moves;
  return JSON.stringify([item.key, item.mode, variant]);
}

function rankedSpeed(observations, solves, focus) {
  const results = [];
  for (const metric of ["gap", "exec"]) {
    const timed = observations.filter((item) => Number.isFinite(item[metric]));
    const key = (item) => speedKey(item, metric);
    const selected = focus && new Set(focus.map(key));
    // A correction can repeat the same case several times in one solve. Give
    // that solve one vote both in the case estimate and in peer comparisons.
    const groups = groupBy(timed, key).map((group) =>
      groupBy(group, (item) => item.solve).map((repeats) => repeats.length === 1 ? repeats[0] : {
        ...repeats[repeats.length - 1], [metric]: median(repeats.map((item) => item[metric])),
      }));
    const comparable = groups.flat();
    for (const samples of groups) {
      if (samples.length < 2) continue;
      const latest = samples[samples.length - 1];
      if (selected && !selected.has(key(latest))) continue;
      const moves = median(samples.map((item) => item.moves));
      const peers = comparable.filter((item) => item.key !== latest.key && item.mode === latest.mode &&
        item.phase === latest.phase && (metric === "gap" ? item.context === latest.context :
          (moves && item.moves && Math.abs(item.moves - moves) <= 2)));
      if (peers.length < 5) continue;
      const typical = median(samples.map((item) => item[metric]));
      const baseline = median(peers.map((item) => item[metric]));
      const attempts = solves.filter((s) => (s.practice_type || "full") === latest.mode).length;
      const n = samples.length;
      const score = (n * 100 / attempts) * (typical - baseline) * n / (n + 5);
      if (score > 0 && typical.toFixed(2) !== baseline.toFixed(2)) {
        results.push({ ...latest, metric, typical, baseline, n, attempts, score, peerCount: peers.length });
      }
    }
  }
  return results.sort((a, b) => b.score - a.score);
}

function reliability(records, solves, observations) {
  const confirmed = solves.filter((solve) => usable(solve) && isDnfValue(solve.DNF) &&
      solve.dnf_confirmation?.caseRef?.pieceType && solve.dnf_confirmation.caseRef.caseCode)
    .map((solve) => ({ ...solve.dnf_confirmation.caseRef, confirmed: true, solve }));
  // A missed comm may be absent from the reconstruction. Count that attempt
  // once, whether it was identified by the parser, the solver, or both.
  const exposures = new Map();
  for (const row of [...observations, ...confirmed]) {
    const key = libraryKey(row);
    if (!exposures.has(key)) exposures.set(key, new Set());
    exposures.get(key).add(row.solve);
  }
  const available = records.filter((r) => r?.pieceType && r.caseCode && r.mode !== "trace").slice(-1000);
  return groupBy([...available, ...confirmed], libraryKey).map((group) => {
    const attempts = group.filter((row) => !row.confirmed);
    const issues = attempts.filter((r) => r.skipped || r.matched === false || r.peeked || r.retries > 0);
    const clean = attempts.filter((r) => r.matched && !r.skipped && !r.retries && r.peeked === false);
    const misses = group.length - attempts.length;
    const count = attempts.length;
    const latest = group[group.length - 1];
    const seen = exposures.get(libraryKey(latest))?.size || 0;
    return { ...latest, metric: "reliability", misses, seen, count,
      issues: issues.length, skips: attempts.filter((r) => r.skipped).length,
      peeks: attempts.filter((r) => r.peeked).length,
      retries: attempts.reduce((total, r) => total + (Number(r.retries) || 0), 0),
      lastClean: clean[clean.length - 1]?.completedAt,
      score: misses / (seen + 5) + issues.length / (count + 5) };
  }).filter((r) => r.score > 0).sort((a, b) => Number(b.misses > 0) - Number(a.misses > 0) || b.score - a.score);
}

function traceFocus(records, mode) {
  const reads = records.filter((row) => row?.mode === "trace" && row.sticker && row.caseCode &&
    row.timingExcluded !== "paste" && row.timingExcluded !== "batch" &&
    (typeof row.matched === "boolean" || row.revealed || row.skipped) &&
    (mode === "all" || mode === row.pieceType + "s")).slice(-1000);
  return groupBy(reads, (row) => row.sticker).map((history) => {
    // The user can change letter schemes. Only compare reads made since
    // this sticker last switched to its current answer.
    const latest = history[history.length - 1];
    let first = history.length - 1;
    while (first > 0 && history[first - 1].caseCode === latest.caseCode) first--;
    const group = history.slice(first);
    const misses = group.filter((row) => !row.matched || row.revealed || row.skipped);
    const errors = misses.filter((row) => row.firstError);
    const confusion = groupBy(errors, (row) => row.firstError).sort((a, b) => b.length - a.length)[0];
    return { ...latest, misses: misses.length, count: group.length,
      wrong: confusion?.[0]?.firstError, wrongCount: confusion?.length,
      score: misses.length / (group.length + 5) };
  }).filter((r) => r.misses >= 2).sort((a, b) => b.score - a.score)[0];
}

export function practicePlan(solves, records, observe, selected = null, scope = "all") {
  if (selected && !usable(selected)) {
    return { suggestions: [], measured: 0, retry: [], slow: [], trace: null };
  }
  const history = Array.isArray(records) ? records : [];
  const mode = selected?.practice_type || scope;
  const window = solves.filter((s) => usable(s) && (s.comm_stats?.length || s.dnf_confirmation?.caseRef) &&
    (mode === "all" || s.practice_type === mode)).slice(-50);
  const focus = selected ? observe(selected) : null;
  const focusRefs = new Set(focus?.map(libraryKey));
  if (selected?.dnf_confirmation?.caseRef) focusRefs.add(libraryKey(selected.dnf_confirmation.caseRef));
  const measured = window.flatMap(observe);
  const speed = rankedSpeed(measured, window, focus);
  const accuracy = reliability(history, selected ? [selected] : window, focus || measured)
    .filter((r) => (!selected || focusRefs.has(libraryKey(r))) &&
      (mode === "all" || (mode === "edges" ? ["edge", "flip"] : ["corner", "twist"]).includes(r.pieceType)));
  const recent = [...(focus || measured)].sort(byTime);
  const seen = new Set();
  function take(rows, limit) {
    const picks = [];
    for (const row of rows) {
      const id = libraryKey(row);
      if (seen.has(id)) continue;
      seen.add(id);
      picks.push(row);
      if (picks.length === limit) break;
    }
    return picks;
  }
  const retry = take(accuracy, 4);
  const slow = take(speed, 3);
  const suggestions = [...retry, ...slow];
  if (!suggestions.length) {
    const fallback = recent.sort((a, b) => (b.gap || 0) - (a.gap || 0));
    suggestions.push(...take(fallback, selected ? 1 : 3));
  }
  return { suggestions, measured: window.length, retry, slow, trace: selected ? null : traceFocus(history, mode) };
}

// Only the optional block adds coverage and a control. Clicking an individual
// case always selects just that case. Existing group and sticker filters stay intact.
export function focusedQueue(entries, suggestions, { block = false, scope = "all", random = Math.random } = {}) {
  const byKey = new Map();
  for (const entry of entries) {
    const kind = entry?.piece_type;
    if (!entry?.case_code || !entry.alg || !["edge", "corner", "flip", "twist", "parity"].includes(kind)) continue;
    if (scope === "edges" && !["edge", "flip"].includes(kind)) continue;
    if (scope === "corners" && !["corner", "twist"].includes(kind)) continue;
    byKey.set(libraryKey({ pieceType: kind, caseCode: entry.case_code }), entry);
  }
  const result = [];
  for (const suggestion of suggestions) {
    const key = libraryKey(suggestion);
    if (!byKey.has(key)) continue;
    result.push(byKey.get(key));
    byKey.delete(key);
  }
  if (!block || !result.length) return result;
  const remaining = [...byKey.values()].sort((a, b) =>
    (Date.parse(a.last_seen_at) || 0) - (Date.parse(b.last_seen_at) || 0));
  if (remaining.length) {
    const control = remaining.splice(Math.floor(random() * remaining.length), 1)[0];
    result.push(...remaining.slice(0, 9 - result.length), control);
  }
  return result;
}
