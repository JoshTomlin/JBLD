import { getBundledAlgLibraryEntries } from "../data/bundledAlgLibrary";
import { filterDrillTargets, getDrillTargetGroups } from "./drillTargets";

const corners = getDrillTargetGroups("corner");
const cornerEntries = getBundledAlgLibraryEntries().filter((entry) => entry.pieceType === "corner");
const ubr = ["UBR", "BUR", "RBU"];

it("groups physical stickers and excludes every orientation of the active buffer", () => {
  expect(corners).toHaveLength(7);
  expect(corners.find(({ piece }) => piece === "UBR").stickers)
    .toEqual([{ id: "UBR", letter: "B" }, { id: "BUR", letter: "Q" }, { id: "RBU", letter: "N" }]);
  const edges = getDrillTargetGroups("edge", { EDGES_BUFFER: "RU" });
  expect(edges).toHaveLength(11);
  expect(edges.map(({ piece }) => piece)).not.toContain("UR");
  expect(edges.find(({ piece }) => piece === "UB").stickers)
    .toEqual([{ id: "UB", letter: "A" }, { id: "BU", letter: "Q" }]);
  expect(getDrillTargetGroups("corner", { CORNER_BUFFER: "RUB" }).map(({ piece }) => piece))
    .not.toContain("UBR");
});

it("matches first sticker or the entire UBR piece, with both directions counted separately", () => {
  const oneSticker = filterDrillTargets(cornerEntries, corners, ["UBR"]);
  expect(oneSticker).toHaveLength(18);
  expect(oneSticker.every(({ caseCode }) => caseCode.startsWith("B"))).toBe(true);
  expect(filterDrillTargets(cornerEntries, corners, ubr)).toHaveLength(54);
  const bothDirections = filterDrillTargets(cornerEntries, corners, ubr, true);
  expect(bothDirections).toHaveLength(108);
  expect(bothDirections).toEqual(expect.arrayContaining([
    expect.objectContaining({ caseCode: "BA", memoWord: "Barb" }),
    expect.objectContaining({ caseCode: "AB", memoWord: "Abe" }),
  ]));
});

it("treats B, Q and N as three separate stickers for edges and counts overlapping pairs only once", () => {
  const edges = getDrillTargetGroups("edge");
  const entries = getBundledAlgLibraryEntries().filter((entry) => entry.pieceType === "edge");
  const selected = ["UR", "BU", "RB"];
  expect(filterDrillTargets(entries, edges, selected)).toHaveLength(60);
  const bothDirections = filterDrillTargets(entries, edges, selected, true);
  expect(bothDirections).toHaveLength(114);
  expect(bothDirections.filter(({ caseCode }) => caseCode === "BQ")).toHaveLength(1);
});

it("keeps the actual eligible rows, deduplicates overlaps, and never invents a missing inverse", () => {
  const rows = [
    { piece_type: "corner", case_code: "BA", memo_word: "mine" },
    { piece_type: "corner", case_code: "DB" },
    { piece_type: "corner", case_code: "BA" },
    { piece_type: "corner", case_code: "BQ" }, // Same physical piece.
    { piece_type: "corner", case_code: "BC" }, // Second target is on the buffer.
    { piece_type: "edge", case_code: "BA" },
  ];
  expect(filterDrillTargets(rows, corners, ["UBR", "UBL"], true)).toEqual([rows[0], rows[1]]);
});

it("uses complete tokens from the saved scheme, including an inverse with a multi-character letter", () => {
  const groups = getDrillTargetGroups("corner", { LETTER_PAIRS_DICT: JSON.stringify({ UBR: "ß1", UBL: "△" }) });
  expect(groups.find(({ piece }) => piece === "UBR").stickers[0].letter).toBe("ß1");
  const rows = ["ß1△", "△ß1", "△1ß", "BA"].map((caseCode) => ({ pieceType: "corner", caseCode }));
  expect(filterDrillTargets(rows, groups, ["UBR"])).toEqual([rows[0]]);
  expect(filterDrillTargets(rows, groups, ["UBR"], true)).toEqual([rows[0], rows[1]]);
});

it("reads alternate corner names from a saved scheme without swapping sticker faces", () => {
  const scheme = { URB: " Top ", BUR: " Back ", BRU: "unused", RBU: " ", RUB: "Right", BU: "back edge" };
  const settings = { LETTER_PAIRS_DICT: JSON.stringify(scheme) };
  const groups = getDrillTargetGroups("corner", settings);
  expect(groups.find(({ piece }) => piece === "UBR").stickers).toEqual([
    { id: "UBR", letter: "Top" }, { id: "BUR", letter: "Back" }, { id: "RBU", letter: "Right" },
  ]);
  expect(getDrillTargetGroups("edge", settings).find(({ piece }) => piece === "UB").stickers)
    .toEqual([{ id: "UB", letter: "A" }, { id: "BU", letter: "back edge" }]);
});

it("leaves unrestricted drills and special cases alone", () => {
  expect(filterDrillTargets(cornerEntries, corners, [], true)).toBe(cornerEntries);
  for (const special of ["flip", "twist", "parity"]) {
    const groups = getDrillTargetGroups(special);
    expect(groups).toEqual([]);
    expect(filterDrillTargets(cornerEntries, groups, ubr, true)).toBe(cornerEntries);
  }
  expect(getDrillTargetGroups("corner", { LETTER_PAIRS_DICT: "invalid" })).toEqual(corners);
});
