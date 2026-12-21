const { extractAlgLibraryEntriesFromWorkbook, importAlgWorkbookFile } = require("./algWorkbookImport");
const { exportAlgLibraryWorkbook } = require("./algWorkbookExport");

it("round-trips both occurrences of a Sydney clock time in exported Last Seen cells", async () => {
  const instants = ["2026-04-04T15:30:15.123Z", "2026-04-04T16:30:15.123Z"];
  const { buffer } = exportAlgLibraryWorkbook(instants.map((lastSeen, index) => ({
    piece_type: "edge", case_code: ["AB", "CD"][index], alg: "R", last_seen_at: lastSeen,
  })));
  const XLSX = require("xlsx/dist/xlsx.full.min.js");
  const { Sheets } = XLSX.read(buffer, { type: "array" });
  expect([Sheets.Edges.G2.v, Sheets.Edges.G3.v]).toEqual([
    "2026-04-05T02:30:15.123+11:00", "2026-04-05T02:30:15.123+10:00",
  ]);
  const restored = await importAlgWorkbookFile(new File([buffer], "library.xlsx"), { restoreBackup: true });
  expect(restored.map((entry) => entry.last_seen_at)).toEqual(instants);
});

it("restores edited workbook cells literally, including memo-only cases", async () => {
  const { buffer } = exportAlgLibraryWorkbook([
    { piece_type: "edge", case_code: "AB", description: "My notation", alg: "(R U)2", memo_word: "My memo", notes: "Test note" },
    { piece_type: "corner", case_code: "CD", description: "", alg: "", memo_word: "Only a memo" },
  ]);
  const file = new File([buffer], "jbld-alg-library.xlsx");
  expect(await importAlgWorkbookFile(file, { restoreBackup: true })).toEqual(expect.arrayContaining([
    expect.objectContaining({ piece_type: "edge", case_code: "AB", alg: "(R U)2", memo_word: "My memo", notes: "Test note" }),
    expect.objectContaining({ piece_type: "corner", case_code: "CD", alg: "", description: "", memo_word: "Only a memo" }),
  ]));
});

it("round-trips alternate algorithms in separate cells alongside the preferred algorithm", async () => {
  const alternateAlgs = ["[M' : [L' S L, U]]", "R U R'\nU'", "(U M U M')2"];
  const { buffer } = exportAlgLibraryWorkbook([
    { piece_type: "edge", case_code: "AB", alg: "M2 U", alternate_algs: alternateAlgs, memo_word: "Abe" },
    { piece_type: "edge", case_code: "CD", alg: "R2 U2", alternate_algs: [] },
    { piece_type: "corner", case_code: "AB", alg: "R U R'", alternate_algs: ["L U L'"] },
  ]);
  const XLSX = require("xlsx/dist/xlsx.full.min.js");
  const { Sheets } = XLSX.read(buffer, { type: "array" });
  expect(Sheets.Edges.H1.v).toBe("Alternate Alg 1");
  expect(Sheets.Edges.J1.v).toBe("Alternate Alg 3");
  expect(Sheets.Corners.I1).toBeUndefined();
  const file = new File([buffer], "library.xlsx");
  const [edge, other, corner] = await importAlgWorkbookFile(file, { restoreBackup: true });
  expect(edge).toMatchObject({ alg: "M2 U", memo_word: "Abe", alternate_algs: alternateAlgs });
  expect(other).not.toHaveProperty("alternate_algs");
  expect(corner).toMatchObject({ alg: "R U R'", alternate_algs: ["L U L'"] });
  const [imported] = await importAlgWorkbookFile(file);
  expect(imported.alternateAlgs).toEqual(alternateAlgs);
});

it("preserves local alternates for old and blank rows and respects numbered column order", () => {
  const XLSX = require("xlsx/dist/xlsx.full.min.js");
  const original = ["Case", "Description", "Alg", "Memo Word", "Category", "Notes", "Last Seen"];
  const workbook = {
    SheetNames: ["Edges", "Corners"],
    Sheets: {
      Edges: XLSX.utils.aoa_to_sheet([original, ["AB", "", "R", "Abe"]]),
      Corners: XLSX.utils.aoa_to_sheet([
        [...original, "Alternate Alg 3", "Alternate Alg 1", "Alternate Alg 2"],
        ["AB", "", "U", "Abe", "", "", "", "  ", "", ""],
        ["CD", "", "D", "", "", "", "", "L U", "R U", ""],
      ]),
    },
  };
  const [legacy, blank, edited] = extractAlgLibraryEntriesFromWorkbook(workbook, { restoreBackup: true });
  expect(legacy).not.toHaveProperty("alternate_algs");
  expect(blank).not.toHaveProperty("alternate_algs");
  expect(edited.alternate_algs).toEqual(["R U", "L U"]);
});

describe("algWorkbookImport", () => {
  it("extracts corner and edge entries and expands comm notation", () => {
    const workbook = {
      SheetNames: ["Corners", "Edges"],
      Sheets: {
        Corners: {},
        Edges: {},
      },
    };

    const spy = jest.spyOn(require("xlsx/dist/xlsx.full.min.js").utils, "sheet_to_json");

    spy
      .mockImplementationOnce(() => [
        ["AB", "[R' D' R , U2]"],
        ["AD", "[U' : [R D R' , U2]]"],
      ])
      .mockImplementationOnce(() => [["AB", "[R2 U' : [S , R2']]"]]);

    const entries = extractAlgLibraryEntriesFromWorkbook(workbook);

    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pieceType: "corner",
          caseCode: "AB",
          notation: "[R' D' R , U2]",
          expandedAlg: "R' D' R U2 R' D R U2",
        }),
        expect.objectContaining({
          pieceType: "corner",
          caseCode: "AD",
          notation: "[U' : [R D R' , U2]]",
          expandedAlg: "U' R D R' U2 R D' R' U'",
        }),
        expect.objectContaining({
          pieceType: "edge",
          caseCode: "AB",
          notation: "[R2 U' : [S , R2']]",
          expandedAlg: "R2 U' S R2' S' R2 U R2",
        }),
      ])
    );

    spy.mockRestore();
  });

  it("repairs workbook rows with a missing trailing closing bracket", () => {
    const workbook = {
      SheetNames: ["Corners"],
      Sheets: {
        Corners: {},
      },
    };

    const spy = jest.spyOn(require("xlsx/dist/xlsx.full.min.js").utils, "sheet_to_json");

    spy.mockImplementationOnce(() => [["IN", "[R' F' R D U : [U2 , R' D' R]"]]);

    const entries = extractAlgLibraryEntriesFromWorkbook(workbook);

    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pieceType: "corner",
          caseCode: "IN",
          notation: "[R' F' R D U : [U2 , R' D' R]",
          expandedAlg: "R' F' R D U' R' D' R U2 R' D R U' D' R' F R",
        }),
      ])
    );

    spy.mockRestore();
  });

  it("keeps memo words and metadata on the same workbook entry when those columns exist", () => {
    const workbook = {
      SheetNames: ["Corners"],
      Sheets: {
        Corners: {},
      },
    };

    const spy = jest.spyOn(require("xlsx/dist/xlsx.full.min.js").utils, "sheet_to_json");

    spy.mockImplementationOnce(() => [
      ["Pair", "Description", "Alg", "Memo", "Category", "Notes", "Last Seen"],
      [
        "AB",
        "[R' B' R : [R D R' , U']]",
        "R' B' R2 D R' U' R D' R' U R' B R",
        "Abe",
        "Main set",
        "Fast",
        "2026-07-14T09:30:00.000Z",
      ],
    ]);

    const entries = extractAlgLibraryEntriesFromWorkbook(workbook);

    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pieceType: "corner",
          caseCode: "AB",
          description: "[R' B' R : [R D R' , U']]",
          alg: "R' B' R2 D R' U' R D' R' U R' B R",
          memoWord: "Abe",
          category: "Main set",
          notes: "Fast",
          lastSeenAt: "2026-07-14T09:30:00.000Z",
        }),
      ])
    );

    spy.mockRestore();
  });

  it("expands repeated grouped alg notation and recognizes twist sheets", () => {
    const workbook = {
      SheetNames: ["Twists"],
      Sheets: {
        Twists: {},
      },
    };

    const spy = jest.spyOn(require("xlsx/dist/xlsx.full.min.js").utils, "sheet_to_json");

    spy.mockImplementationOnce(() => [["N", "(U M U M')2"]]);

    const entries = extractAlgLibraryEntriesFromWorkbook(workbook);

    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pieceType: "twist",
          caseCode: "N",
          expandedAlg: "U M U M' U M U M'",
        }),
      ])
    );

    spy.mockRestore();
  });

  it("expands repeated grouped alg notation from a dedicated workbook alg column", () => {
    const workbook = {
      SheetNames: ["Edges"],
      Sheets: {
        Edges: {},
      },
    };

    const spy = jest.spyOn(require("xlsx/dist/xlsx.full.min.js").utils, "sheet_to_json");

    spy.mockImplementationOnce(() => [
      ["Name", "Description", "Alg"],
      ["BS", "(U M U M')2", "(U M U M')2"],
      ["SM", "M2' : (U M U M')2", ""],
    ]);

    const entries = extractAlgLibraryEntriesFromWorkbook(workbook);

    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pieceType: "edge",
          caseCode: "BS",
          alg: "U M U M' U M U M'",
          expandedAlg: "U M U M' U M U M'",
        }),
        expect.objectContaining({
          caseCode: "SM",
          expandedAlg: "M2' U M U M' U M U M",
        }),
      ])
    );

    spy.mockRestore();
  });
});
