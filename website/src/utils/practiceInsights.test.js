import { buildCaseKey } from "./commIdentity";
import { attemptWindow, commHistory, focusedQueue, observeSolve, practicePlan } from "./practiceInsights";

const row = (code, opts = {}) => ({
  phase: "edge", parse_text: code, exec: 1, recog: 0.34, alg_length: 8, ...opts,
});
const solve = (date, comm_stats, props = {}) => ({ id: String(date), date, comm_stats, ...props });
const observe = (s) => observeSolve(s, ({ comm_stats }) => comm_stats.map((r) => ({
  ...r, lookup: { phase: r.phase, pieceType: r.phase, caseCode: r.parse_text, label: r.parse_text },
})));

it("keeps physical directed cases separate, handles raw sticker aliases and remembers the newest label", () => {
  const corner = row("AB", { phase: "corner", exec: 3, raw_comm: ["UFR", "UBL", "URB"] });
  const newer = { ...corner, parse_text: "DE", raw_comm: ["URF", "ULB", "UBR"] };
  const inverse = { ...corner, raw_comm: ["UFR", "URB", "UBL"] };
  expect(buildCaseKey(corner)).toBe(buildCaseKey(newer));
  expect(buildCaseKey(corner)).not.toBe(buildCaseKey(inverse));
  const data = [solve(1, [corner]), solve(2, [newer]), solve(3, [row("AB")])].flatMap(observe);
  expect(commHistory(data)).toMatchObject([
    { token: "AB", phase: "edge", count: 1, avgExec: 1 },
    { token: "DE", phase: "corner", count: 2, avgExec: 3 },
  ]);
  expect(commHistory(data, "frequent")[0].token).toBe("DE");
  const twist = row("NT", { phase: "corner", special_type: "rotation", raw_comm: ["RBU", "BRD", "twist"] });
  expect(buildCaseKey(twist)).toBe(buildCaseKey({ ...twist, special_type: "twist" }));
  const parity = { phase: "parity", raw_comm: ["UF", "UR", "URB", "UFR"], parity_target_sticker: "RBU" };
  expect(buildCaseKey(parity)).not.toBe(buildCaseKey({ ...parity, parity_target_sticker: "BUR" }));
});

it("retains DNF observations, excludes structural and unmeasured gaps and separates transition contexts", () => {
  const data = observe(solve(1, [
    row("AB", { recog: 0 }), row("AB", { recog: 0.8, exec: null }), row("CD", { phase: "corner" }),
    row("AB", { phase: "corner", isCycleBreak: true }), row("?", { phase: "unknown" }),
    row("EF", { exec: null }), row("FG", { recog: null }),
  ], { DNF: true }));
  expect(data.map((r) => r.context)).toEqual([null, "ordinary", "transition", "break", null, "ordinary"]);
  expect(data.map((r) => r.gap)).toEqual([null, 0.8, 0.34, 0.34, null, null]);
  expect(commHistory(data).find((r) => r.phase === "edge" && r.token === "AB"))
    .toMatchObject({ count: 2, gapCount: 1, execCount: 1, avgExec: 1, avgRecog: 0.8 });
});

it("compares equal windows and avoids a trend on sparse or DNF-heavy samples", () => {
  const rows = Array.from({ length: 24 }, (_, i) => ({ time_solve: i, DNF: i === 23 ? "true" : false }));
  expect(attemptWindow(rows)).toMatchObject({
    comparable: true, previous: { median: 8.5, successes: 10 }, current: { median: 18, successes: 9 },
  });
  rows.slice(-6).forEach((s) => { s.DNF = true; });
  expect(attemptWindow(rows).comparable).toBe(false);
  expect(attemptWindow(rows.slice(0, 19)).comparable).toBe(false);
});

it("counts successful attempts independently of missing or malformed times", () => {
  const rows = ["0", " ", "2:15", false, -8, "6s", "10.5", 11.5].map((time_solve) => ({ time_solve }));
  expect(attemptWindow(rows).current).toEqual({ total: 8, successes: 8, timed: 2, median: 11 });
});

it("requires repeated evidence across solves and limits each correction to one vote", () => {
  const repeat = row("EF", { exec: 4 });
  const peers = Array.from({ length: 5 }, (_, i) => solve(i, [row("AB")]));
  const one = solve(6, [repeat, row("EF", { exec: 8 }), repeat]);
  const two = solve(7, [row("EF", { exec: 2 })]);
  expect(practicePlan([...peers, one], [], observe).slow).toEqual([]);
  expect(practicePlan([...peers, one, two], [], observe).slow[0])
    .toMatchObject({ n: 2, typical: 3, attempts: 7, peerCount: 5 });
  const onePeer = solve(5, Array.from({ length: 5 }, () => row("AB")));
  expect(practicePlan([onePeer, one, two], [], observe).slow).toEqual([]);
});

it("separates observed executions of a case while treating half-turn spellings as equivalent", () => {
  const peers = Array.from({ length: 5 }, (_, i) => solve(i, [row("AB")]));
  const first = solve(6, [row("EF", { alg: "U M2' U'", exec: 4 })]);
  const other = solve(7, [row("EF", { alg: "D M2 D'", exec: 3 })]);
  const same = solve(8, [row("EF", { alg: "U  M2 U’", exec: 6 })]);
  const once = [...peers, first, other];
  const twice = [...once, same];
  expect(practicePlan(once, [], observe).slow).toEqual([]);
  expect(practicePlan(twice, [], observe).slow[0])
    .toMatchObject({ n: 2, typical: 5, metric: "exec", execution: "U M2 U'" });
  expect(practicePlan(twice, [], observe, other).slow).toEqual([]);
  expect(practicePlan(twice, [], observe, same).slow[0]).toMatchObject({ n: 2, typical: 5 });
  expect(commHistory(twice.flatMap(observe))[0]).toMatchObject({ token: "EF", count: 3 });
});

it("keeps the selected case's phase transition separate from ordinary slow gaps", () => {
  const peers = Array.from({ length: 5 }, (_, i) => solve(i, [row("AB"), row("CD")]));
  const ordinary = [6, 7].map((i) => solve(i, [row("AB"), row("EF", { recog: 3 })]));
  const transition = solve(8, [row("AB", { phase: "corner" }), row("EF", { recog: 3 })]);
  const all = [...peers, ...ordinary, transition];
  expect(practicePlan(all, [], observe).slow[0]).toMatchObject({ context: "ordinary", metric: "gap" });
  expect(practicePlan(all, [], observe, transition).slow).toEqual([]);
});

it("scores recoverable time from 50 comparable attempts, without attributing any DNF to a case", () => {
  const rows = Array.from({ length: 51 }, (_, i) => solve(i, [row("XY"), i < 7 ?
    row("JF", { recog: 0.83 }) : row("AB")], { DNF: i % 3 === 0 }));
  const plan = practicePlan(rows, [], observe);
  expect(plan.slow[0]).toMatchObject({ metric: "gap", n: 6, typical: 0.83, baseline: 0.34, attempts: 50, caseCode: "JF" });
  expect(plan.slow[0].score).toBeCloseTo(3.2073);
  expect(plan.retry).toEqual([]);
  expect(practicePlan(rows, [], observe, rows[50]).slow).toEqual([]);
  expect(practicePlan(rows.slice(0, 2), [], observe).slow).toEqual([]);
});

it("matches move count and mode, abstains on suspect clocks, and never compares Flow timing to solves", () => {
  const peers = Array.from({ length: 7 }, (_, i) => solve(i, [row("XY")]));
  const test = [solve(8, [row("EF", { exec: 3 })]), solve(9, [row("EF", { exec: 4 })])];
  expect(practicePlan([...peers, ...test], [], observe).slow[0]).toMatchObject({ metric: "exec", typical: 3.5 });
  const both = [...peers, ...test].map((s) => ({ ...s, practice_type: "edges" }));
  both.push({ ...peers[0], practice_type: "corners" });
  expect(practicePlan(both, [], observe).slow[0]).toMatchObject({ caseCode: "EF", attempts: 9 });
  const warnings = { recordingContext: { warnings: ["gap"] } };
  for (const props of [{ practice_type: "edges" }, warnings, { manualResult: true }]) {
    expect(practicePlan([...peers.map((s) => ({ ...s, ...props })), ...test], [], observe).slow).toEqual([]);
  }
  peers.forEach((s) => { s.comm_stats[0].alg_length = 14; });
  const flow = { pieceType: "edge", caseCode: "EF", mode: "memo-flow", execTime: 23, matched: true };
  expect(practicePlan([...peers, ...test], [flow], observe).slow).toEqual([]);
});

it("distinguishes confirmed misses, skips, peeks and retries, and filters by selected case", () => {
  const caseRef = { pieceType: "corner", caseCode: "AB" };
  const rows = [solve(1, [row("AB")], { DNF: true, dnf_confirmation: { caseRef } })];
  const edge = { ...caseRef, pieceType: "edge", matched: true };
  const reviews = [{ ...edge, retries: 3 }, { ...edge, skipped: true }, { ...edge, peeked: true },
    { ...edge, peeked: false, completedAt: "2026-12-01" }, { ...edge, caseCode: "CD", matched: false }];
  const plan = practicePlan(rows, reviews, observe, rows[0]);
  expect(plan.retry).toMatchObject([{ pieceType: "corner", misses: 1 },
    { pieceType: "edge", count: 4, issues: 3, retries: 3, skips: 1, peeks: 1, lastClean: "2026-12-01" }]);
});

it("counts known opportunities once per solve even when a confirmed missed case was absent", () => {
  const caseRef = { pieceType: "edge", caseCode: "AB" };
  const miss = { DNF: true, dnf_confirmation: { caseRef } };
  const rows = [
    solve(1, [row("AB"), row("AB")]), solve(2, [row("AB")], miss), solve(3, [row("BA")], miss),
    solve(4, [row("AB")], { ...miss, recordingContext: { warnings: ["missing turns"] } }),
  ];
  expect(practicePlan(rows, [], observe).retry[0]).toMatchObject({ misses: 2, seen: 3 });
  expect(practicePlan(rows, [], observe, rows[3]).suggestions).toEqual([]);
});

it("preserves the exact library entry and alternates, deduplicating even in an optional block", () => {
  const entries = Array.from({ length: 15 }, (_, i) => ({
    case_code: String(i), piece_type: i === 0 ? "corner" : "edge", alg: "R", alternate_algs: ["L"],
    last_seen_at: new Date((i + 1) * 1000).toISOString(),
  }));
  const setup = [{ pieceType: "edge", caseCode: "9" }, { pieceType: "edge", caseCode: "9" }];
  expect(focusedQueue(entries, setup)).toEqual([entries[9]]);
  const block = focusedQueue(entries, setup, { block: true, random: () => 0.999, scope: "edges" });
  expect(block).toHaveLength(10);
  expect(block[0]).toBe(entries[9]);
  expect(block[1]).toBe(entries[1]);
  expect(block[9]).toBe(entries[14]);
  expect(new Set(block).size).toBe(10);
  expect(focusedQueue(entries, setup, { block: true, scope: "corners" })).toEqual([]);
});

it("uses trace history for targeted Identify practice without treating sticker reads as alg failures", () => {
  const missed = { mode: "trace", pieceType: "edge", caseCode: "J", sticker: "FR", matched: false, firstError: "P" };
  const history = [missed, missed, { ...missed, matched: true, firstError: null }];
  const plan = practicePlan([], history, observe);
  expect(plan.trace).toMatchObject({ sticker: "FR", misses: 2, count: 3, wrong: "P", wrongCount: 2 });
  expect(plan.retry).toEqual([]);
  expect(practicePlan([], history, observe, null, "corners").trace).toBeUndefined();
});

it("does not attribute stale confusions to a newly assigned Trace answer", () => {
  const old = { mode: "trace", pieceType: "edge", caseCode: "J", sticker: "FR", matched: false, firstError: "P" };
  const recent = { ...old, caseCode: "P", firstError: "J" };
  const switched = [old, old, old, recent];
  expect(practicePlan([], switched, observe).trace).toBeUndefined();
  expect(practicePlan([], [...switched, recent], observe).trace)
    .toMatchObject({ misses: 2, count: 2, wrong: "J", wrongCount: 2 });
  expect(practicePlan([], [...switched, old], observe).trace).toBeUndefined();
});

it("excludes pasted answers and batched reads from per-sticker accuracy without dropping legacy or assisted reads", () => {
  const row = { mode: "trace", pieceType: "edge", caseCode: "J", sticker: "FR", matched: false };
  const reads = [row, { ...row, timingExcluded: "paste" }, { ...row, timingExcluded: "batch", matched: true }];
  expect(practicePlan([], reads, observe).trace).toBeUndefined();
  const reveal = { ...row, revealed: true, timingExcluded: "reveal", firstResponseMs: null };
  expect(practicePlan([], [...reads, reveal], observe).trace).toMatchObject({ count: 2, misses: 2 });
});
