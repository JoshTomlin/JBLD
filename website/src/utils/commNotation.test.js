const { expandCommNotation, hasCommNotation, normalizeNotationText } = require("./commNotation");

describe("commNotation", () => {
  it("detects commutator-style notation", () => {
    expect(hasCommNotation("[R U R', D]")).toBe(true);
    expect(hasCommNotation("R U R'")).toBe(false);
  });

  it("normalizes spacing around commutator punctuation", () => {
    expect(normalizeNotationText("[R' D' R,U2]")).toBe("[ R' D' R , U2 ]");
  });

  it("expands a commutator", () => {
    expect(expandCommNotation("[R' D' R , U2]", { simplify: false })).toBe(
      "R' D' R U2 R' D R U2"
    );
  });

  it("expands a conjugated commutator and preserves cancellations", () => {
    expect(expandCommNotation("[U' : [R D R' , U2]]")).toBe(
      "U' R D R' U2 R D' R' U'"
    );
  });

  it("handles nested workbook notation with cancellations across boundaries", () => {
    expect(expandCommNotation("[R' B' R : [R D R' , U']]")).toBe(
      "R' B' R2 D R' U' R D' R' U R' B R"
    );
  });

  it("expands the SM setup, both passes through the group, and the inverse setup", () => {
    expect(hasCommNotation("(U M U M')2")).toBe(true);
    expect(expandCommNotation("M2’ : (U M U M′)2", { simplify: false })).toBe(
      "M2' U M U M' U M U M' M2"
    );
    expect(expandCommNotation("M2' : (U M U M')2")).toBe("M2' U M U M' U M U M");
  });

  it("accepts a bare setup around a nested or abbreviated commutator", () => {
    const expected = "F R U R' U' F'";
    expect(expandCommNotation("F : [R, U]")).toBe(expected);
    expect(expandCommNotation("F : R, U")).toBe(expected);
    expect(expandCommNotation("[F : R, U]")).toBe(expected);
  });

  it("expands invertible nested groups and the workbook inverse suffix", () => {
    expect(expandCommNotation("((R U)' F)2")).toBe("U' R' F U' R' F");
    expect(expandCommNotation("[R, U] inverse")).toBe("U R U' R'");
    expect(expandCommNotation("D3 U'2")).toBe("D' U2");
  });

  it.each(["M2 : ", "[R, U] ]", "[R, U] prose", "(U M2", "R, U, F", "U : [J Perm]"])(
    "rejects unfinished or non-move text throughout an expression: %s",
    (notation) => expect(() => expandCommNotation(notation)).toThrow()
  );
});
