export function hasCommNotation(algText = "") {
  return /[[\](),:]|\binverse\s*$/i.test(String(algText || ""));
}

export function normalizeNotationText(algText = "") {
  return String(algText || "")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/([[\](),:])/g, " $1 ")
    .replace(/\s+/g, " ")
    .trim();
}

const TURN_SUFFIXES = [null, "", "2", "'"];

function moveAmount(move) {
  if (move.includes("2")) return 2;
  return move.endsWith("'") ? 3 : 1;
}

function normalizeMove(token) {
  const match = /^([URFDLBurfdlb]w?|[MESxyz])(')?([\d]*)(')?$/.exec(token);
  if (!match || (match[2] && match[4])) throw new Error(`Invalid 3x3 move "${token}"`);

  const [, base, primeBefore, count, primeAfter] = match;
  const amount = Number(count || 1);
  if (!Number.isSafeInteger(amount)) throw new Error(`Invalid turn count in "${token}"`);
  const turns = amount % 4;
  const suffix = TURN_SUFFIXES[primeBefore || primeAfter ? (4 - turns) % 4 : turns];
  // Preserve the common 2' spelling in descriptions and imported algorithms.
  if (count === "2" && primeAfter) return base + "2'";
  return suffix === null ? "" : base + suffix;
}

function invertSequence(moves) {
  return moves.slice().reverse().map((move) => {
    const base = move.replace(/[2']+$/, "");
    return base + TURN_SUFFIXES[4 - moveAmount(move)];
  });
}

function simplifyMoves(moves) {
  const output = [];
  for (const move of moves) {
    const base = move.replace(/[2']+$/, "");
    const previous = output[output.length - 1];
    if (previous && previous.replace(/[2']+$/, "") === base) {
      output.pop();
      const suffix = TURN_SUFFIXES[(moveAmount(previous) + moveAmount(move)) % 4];
      if (suffix !== null) output.push(base + suffix);
    } else {
      output.push(move);
    }
  }
  return output;
}

export function expandCommNotation(algText = "", { simplify = true } = {}) {
  const normalized = normalizeNotationText(algText);
  if (!normalized) return "";

  const tokens = normalized.split(" ");
  const inverse = /^inverse$/i.test(tokens[tokens.length - 1]);
  if (inverse) tokens.pop();
  let index = 0;

  function readSequence() {
    const moves = [];
    while (index < tokens.length && !["]", ")", ":", ","].includes(tokens[index])) {
      const token = tokens[index++];
      if (token !== "(" && token !== "[") {
        const move = normalizeMove(token);
        if (move) moves.push(move);
        continue;
      }

      let group = readExpression(token === "[");
      const close = token === "(" ? ")" : "]";
      if (tokens[index++] !== close) throw new Error(`Expected "${close}"`);
      const repetition = /^(\d*)('?)$/.exec(tokens[index] || "end");
      let count = 1;
      if (repetition) {
        index += 1;
        count = Number(repetition[1] || 1);
        if (repetition[2]) group = invertSequence(group);
      }
      if (!Number.isSafeInteger(count) || count * group.length > 10000) {
        throw new Error("Repeated group is too long");
      }
      for (let repeat = 0; group.length && repeat < count; repeat += 1) moves.push(...group);
    }
    return moves;
  }

  function readExpression(requireOperator = false) {
    const start = index;
    const left = readSequence();
    const operator = tokens[index];
    if (operator !== ":" && operator !== ",") {
      if (requireOperator) throw new Error('Expected ":" or "," inside brackets');
      return left;
    }
    if (index === start) throw new Error(`Missing moves before "${operator}"`);
    index += 1;
    const rightStart = index;
    // setup: A, B is shorthand for [setup: [A, B]].
    const right = operator === ":" ? readExpression() : readSequence();
    if (index === rightStart) throw new Error(`Missing moves after "${operator}"`);
    const moves = left.concat(right, invertSequence(left));
    return operator === "," ? moves.concat(invertSequence(right)) : moves;
  }

  const expanded = readExpression();
  if (index !== tokens.length) throw new Error(`Unexpected "${tokens[index]}"`);
  const result = inverse ? invertSequence(expanded) : expanded;
  return (simplify ? simplifyMoves(result) : result).join(" ");
}

// Spreadsheets in the existing library sometimes have missing or extra trailing brackets.
export function expandLibraryNotation(algText = "") {
  const value = String(algText || "").trim();
  if (!hasCommNotation(value)) return value;

  try {
    return expandCommNotation(value);
  } catch (error) {
    const imbalance = (value.match(/\[/g) || []).length - (value.match(/\]/g) || []).length;
    if (imbalance > 0) return expandCommNotation(value + "]".repeat(imbalance));
    if (imbalance < 0) {
      let repaired = value;
      for (let i = 0; i < -imbalance && repaired.endsWith("]"); i += 1) {
        repaired = repaired.slice(0, -1).trimEnd();
      }
      if (repaired !== value) return expandCommNotation(repaired);
    }
    throw error;
  }
}
