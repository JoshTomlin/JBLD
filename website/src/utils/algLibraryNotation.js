import { getBundledAlgLibraryEntries } from "../data/bundledAlgLibrary";
import { expandCommNotation, expandLibraryNotation, normalizeNotationText } from "./commNotation";

const oldCaseNotation = {
  "corner-ai": "[r D' U : [R D R' , U2]]",
  "corner-gh": "[D R' : [F' , R D' R']]",
  "corner-kw": "[U R' D' : [U' , R' D R]]",
  "corner-nt": "[R' F' R D' U : [R' D R , U2]]",
  "corner-si": "[D R' D : [F2 , D' R D R']]",
  "corner-tn": "[R' F' R D' U' : [R' D R , U2]]",
  "corner-wl": "[D' R2 : [R' U' R , D']]",
  "edge-dr": "[U' : [R E2 R' , U']]",
  "edge-gh": "[U S U' , L']",
  "edge-ma": "[U M U' : [M , U2]]",
  "edge-ne": "[L' F' : [E , L2]]",
  "edge-nl": "[L2' : [E , L U' L']]",
  "edge-ou": "[R' F : [E , R2]]",
  "edge-vd": "R' U' R U R U R U R U' R' U'",
  "edge-wd": "[l' M' : [U L U' , M2']]",
};
const correctedCases = new Map(getBundledAlgLibraryEntries()
  .filter((entry) => oldCaseNotation[entry.id])
  .map((entry) => [entry.id, {
    oldDescription: normalizeNotationText(oldCaseNotation[entry.id]),
    oldMoves: comparableMoves(oldCaseNotation[entry.id]),
    description: entry.description,
    alg: entry.alg,
  }]));

function comparableMoves(text) {
  return expandCommNotation(text).replace(/2'/g, "2");
}

export function repairStoredLibraryCase(pieceType, caseCode, description, savedAlg) {
  const id = `${pieceType}-${String(caseCode).toLowerCase()}`;
  const correction = correctedCases.get(id);
  let alg = repairLegacyExpandedAlg(description, savedAlg);
  if (correction) {
    if (normalizeNotationText(description) === correction.oldDescription) {
      description = correction.description;
    }
    try {
      if (comparableMoves(alg) === correction.oldMoves) alg = correction.alg;
    } catch {
      // Preserve a separately edited algorithm even if it uses unsupported notation.
    }
  }
  return { description, alg };
}

// The former parser stopped at the first unbracketed separator, saving only the
// setup. An explicitly supplied algorithm can differ legitimately from the comm.
export function repairLegacyExpandedAlg(notation = "", savedAlg = "") {
  if (!savedAlg) return savedAlg;

  try {
    let depth = 0;
    for (let index = 0; index < notation.length; index++) {
      const char = notation[index];
      if (char === "[" || char === "(") depth++;
      if (char === "]" || char === ")") depth--;
      if (depth === 0 && (char === ":" || char === ",")) {
        const setup = notation.slice(0, index);
        if (comparableMoves(setup) === comparableMoves(savedAlg)) {
          return expandLibraryNotation(notation);
        }
        break;
      }
    }
    if (/\binverse\s*$/i.test(savedAlg) || /(?:'2|3)(?=\s|$)/.test(savedAlg)) {
      return expandCommNotation(savedAlg);
    }
  } catch {
    // A description may be a name or a note. Keep its explicit algorithm.
  }
  return savedAlg;
}
