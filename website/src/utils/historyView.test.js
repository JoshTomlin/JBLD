import { historyView, rankInHistory, sessionCsv } from "./historyView";

const solves = [
  { id: "a", time_solve: 3, practice_type: "edges" },
  { id: "b", time_solve: 2, practice_type: "corners" },
  { id: "c", time_solve: 1, practice_type: "corners", DNF: true, dnf_reason: 'Memo, "A"' },
];

it("reuses summaries and ranks only for the same history", () => {
  const summary = historyView(solves);
  expect(historyView(solves)).toBe(summary);
  expect(summary).toMatchObject({ best: 2, chartTimes: [3, 2], dnfCount: 1, completedCount: 2 });
  expect(historyView(solves, "edges").best).toBe(3);
  expect(rankInHistory(solves[0], solves)).toBe(2);
  expect(rankInHistory(solves[2], solves)).toBeNull();
  const corrected = [...solves.slice(0, 2), { ...solves[2], DNF: false }];
  expect(historyView(corrected).best).toBe(1);
  expect(rankInHistory(solves[0], corrected)).toBe(3);
  expect(solves[0].id).toBe("a");
});

it("includes late-added columns and quotes CSV fields with commas and quotes", () => {
  const text = sessionCsv(solves, { best: { time: 2 } });
  expect(text).toContain('"dnf_reason"');
  expect(text).toContain('"Memo, ""A"""');
});

it("uses the same timed successes for the graph, PB, ranking and means without hiding records", () => {
  const rows = ["8.45", "1:22", 0, -3, "2s", 7, null].map((time_solve, i) => ({ time_solve, id: "s" + i }));
  expect(historyView(rows)).toMatchObject({
    chartTimes: [8.45, 7], completedCount: 7, dnfCount: 0, best: 7,
  });
  expect(historyView(rows).recent).toHaveLength(7);
  expect(rows.map((r) => rankInHistory(r, rows))).toEqual([2, null, null, null, null, 1, null]);
});
