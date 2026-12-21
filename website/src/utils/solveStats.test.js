import { progressPath, solveStats } from "./solveStats";

const asMeasured = (solve) => solve;

it("tracks valid measurements independently, counting DNFs only towards accuracy", () => {
  const a = { total: 40, memo: 0, exec: 40, tps: 2.1, pauses: 0, algs: 8 };
  const b = { total: 36, memo: 15, exec: 21, tps: 2.4, edges: 10, corners: 11, algs: 9 };
  const log = [a, { DNF: true, total: 1 }, { DNF: "dnf", memo: 7 }, { DNF: 1 }, b,
    { total: 0, memo: null, exec: NaN, tps: Infinity, algs: -1 }];
  const { stats, ranked, rows, successes } = solveStats(log, asMeasured);
  expect(successes).toBe(3);
  expect(rows.map((row) => row.rolling)).toEqual([1, 1, 1, 1, 2, 3]);
  expect(rows[5].accuracy).toBe(50);
  expect(ranked.map((row) => row.solve)).toEqual([b, a]);
  expect(stats.total).toMatchObject({ count: 2, sum: 76, best: { solve: b } });
  expect(stats.memo).toMatchObject({ count: 2, sum: 15, best: { solve: a } });
  expect(stats.exec).toMatchObject({ count: 2, sum: 61, best: { solve: b } });
  expect(stats.edges).toMatchObject({ count: 1, sum: 10, best: { solve: b } });
  expect(stats.corners).toMatchObject({ count: 1, sum: 11, best: { solve: b } });
  expect(stats.tps).toMatchObject({ count: 2, best: { solve: b } });
  expect(stats.pauses).toMatchObject({ count: 1, sum: 0, best: { solve: a } });
  expect(stats.algs).toMatchObject({ count: 2, sum: 17, best: { solve: a } });
});

it("rolls accuracy after 20 attempts, and ranks equal times chronologically without sorting the log", () => {
  const log = Object.freeze(Array.from({ length: 24 }, (_, i) =>
    Object.freeze({ id: i, DNF: i < 3, total: 60 - Math.floor(i / 2) })));
  const { rows, ranked } = solveStats(log, asMeasured);
  expect(rows[19].accuracy).toBe(85);
  expect(rows[20].accuracy).toBe(90);
  expect(rows[23].accuracy).toBe(100);
  expect(ranked.map((row) => row.solve.id)).toEqual([22, 23, 20, 21, 18, 19, 16, 17, 14, 15]);
});

it("bounds the chart size on long histories without losing peaks and gives flat plots a stable scale", () => {
  const log = Array.from({ length: 10000 }, (_, i) => ({ total: 60 + i % 10 }));
  log[333].total = 30;
  log[334].total = 90;
  const chart = progressPath(log, "total");
  expect(chart.path.split(" L ").length).toBeLessThanOrEqual(402);
  expect(chart.path).toContain("3.33 100.00 L 3.34 0.00");
  expect(chart.x(9999)).toBe(100);
  expect(chart.y(335)).toBeCloseTo(41.6667);
  const flat = progressPath([{ memo: 5 }, { memo: 5 }], "memo");
  expect(flat.y(0)).toBe(50);
  expect(flat.path).not.toMatch(/NaN|Infinity/);
});
