import { expandCommNotation, expandLibraryNotation } from "./commNotation";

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
        const setupMoves = expandCommNotation(setup).replace(/2'/g, "2");
        const savedMoves = expandCommNotation(savedAlg).replace(/2'/g, "2");
        if (setupMoves === savedMoves) {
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
