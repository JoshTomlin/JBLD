import { readSolveBackup } from "./solveBackup";
import { createBackupBlob } from "./backupExport";
import { buildMemoDeck, nextMemoCard, rateMemoCard, normalizeMemoReviews } from "./memoDrill";

const rows = [
  ["edge", "AB", "Abe"], ["edge", "BA", "Barb"], ["edge", "DC", "abe"],
  ["corner", "AB", "Abbey"], ["corner", "FD", ""], ["flip", "CF", "Calf"],
].map(([piece_type, case_code, memo_word]) => ({ id: piece_type + case_code, piece_type, case_code, memo_word }));

it("keeps ordered pairs, directions and phases distinct and accepts every saved reverse mapping", () => {
  const mixed = buildMemoDeck(rows, "all", "mixed");
  expect(new Set(mixed.map((c) => c.key)).size).toBe(7);
  const shared = mixed.find((c) => c.direction === "reverse" && c.phase === "edge" && c.cue === "Abe");
  expect(shared.mappings.map((m) => m.pair)).toEqual(["AB", "DC"]);
  expect(buildMemoDeck(rows, "corner", "forward").map((c) => c.cue)).toEqual(["AB"]);
  const trace = buildMemoDeck(rows, "all", "trace", { edge: new Map([["BA", ["UR", "UB"]]]) });
  expect(trace).toHaveLength(1);
  expect(trace[0].stickers).toEqual(["UR", "UB"]);
  expect(trace[0].cue).toBe("BA");
});

it("brings difficult prompts back after intervening cards and prioritises due reviews on return", () => {
  const deck = buildMemoDeck(rows, "all", "mixed");
  const [first] = deck;
  const now = 1000000;
  const missed = rateMemoCard(null, "missed", now);
  const instant = rateMemoCard(null, "instant", now);
  const reviews = { [first.key]: missed };
  const options = { now, random: () => 0 };
  const next = nextMemoCard(deck, reviews, { [first.key]: 3 }, 1, first, options);
  expect(next.mappings.some((m) => m.pair === "AB")).toBe(false);
  expect(nextMemoCard(deck, reviews, { [first.key]: 3 }, 3, next, options)).toBe(first);
  expect(nextMemoCard(deck, reviews, {}, 0, null, { now: missed.due })).toBe(first);
  expect(rateMemoCard(instant, "instant", now).due - now).toBeGreaterThan(instant.due - now);
  expect(rateMemoCard(instant, "hesitated", now).due).toBeLessThan(instant.due);
  expect(nextMemoCard([first], { [first.key]: instant }, {}, 1, first, options)).toBeNull();
  expect(nextMemoCard([first], { [first.key]: instant }, {}, 1, first, { ...options, extra: true })).toBe(first);
  expect(normalizeMemoReviews({ ...reviews, wrong: "bad" })).toEqual(reviews);
});

it("round-trips review progress in a JBLD backup and accepts older backups without progress", async () => {
  const fields = { sessions: [{ id: "a", solves: [] }], practiceSolves: [], libraryEntries: [] };
  const card = buildMemoDeck(rows, "edge", "forward")[0];
  const progress = { [card.key]: rateMemoCard(null, "hesitated", 1234) };
  const restored = await readSolveBackup(await createBackupBlob({ ...fields, memoReviews: progress }));
  expect(normalizeMemoReviews(restored.memoReviews)).toEqual(progress);
  expect((await readSolveBackup(await createBackupBlob(fields))).memoReviews).toBeUndefined();
});

it("preserves recent self-ratings per prompt without guessing outcomes from a legacy streak", () => {
  const legacy = { due: 90000, streak: 2 };
  const next = rateMemoCard(legacy, "instant", 100);
  expect(next).toMatchObject({ recentRatings: "I", streak: 3, due: 100 + 4 * 86400000 });
  const difficult = rateMemoCard(rateMemoCard(next, "missed", 200), "hesitated", 300);
  expect(difficult).toMatchObject({ recentRatings: "IMH", streak: 0, due: 600300 });
  let recent = difficult;
  for (let i = 0; i < 15; i++) recent = rateMemoCard(recent, "instant", i);
  expect(recent.recentRatings).toBe("H" + "I".repeat(15));
  const key = buildMemoDeck(rows, "edge", "forward")[0].key;
  expect(normalizeMemoReviews({ [key]: { ...legacy, recentRatings: "?" } })[key]).toEqual(legacy);
});
