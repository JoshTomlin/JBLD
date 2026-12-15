// Relative to the centre of the cube, a wide turn moves the opposite
// outer face. The centre travels with the wide turn and changes which
// physical faces the following moves address.
const projection = {
  r: [["L"], "x"],
  l: [["R"], "x'"],
  u: [["D"], "y"],
  d: [["U"], "y'"],
  f: [["B"], "z"],
  b: [["F"], "z'"],
  M: [["L'", "R"], "x'"],
  E: [["D'", "U"], "y'"],
  S: [["B", "F'"], "z"],
  x: [[], "x"],
  y: [[], "y"],
  z: [[], "z"],
};
export const faceCycles = { x: "FUBD", y: "RFLB", z: "URDL" };

function rotateFrame(frame, rotation, prime) {
  const cycle = faceCycles[rotation[0]];
  const step = rotation.endsWith("2") ? 2 : rotation.endsWith("'") !== prime ? 3 : 1;
  const before = { ...frame };
  for (let i = 0; i < 4; i++) {
    frame[cycle[(i + step) % 4]] = before[cycle[i]];
  }
}

function project(tokens) {
  if (!Array.isArray(tokens)) return null;
  const frame = { U: "U", R: "R", F: "F", D: "D", L: "L", B: "B" };
  const output = [];
  for (const token of tokens) {
    if (typeof token !== "string" || !/^([URFDLBurfdlb]w?|[MESxyz])2?'?$/.test(token)) return null;
    const base = token[1] === "w" ? token[0].toLowerCase() : token[0];
    const [faces, rotation] = projection[base] || [[base]];
    const prime = token.endsWith("'");
    const count = token.includes("2") ? 2 : 1;
    for (let i = 0; i < count; i++) {
      for (const face of faces) {
        output.push(frame[face[0]] + (face.endsWith("'") !== prime ? "'" : ""));
      }
      if (rotation) rotateFrame(frame, rotation, prime);
    }
  }
  return { frame, output };
}

const aligned = (frame) => frame.U === "U" && frame.F === "F";
const oppositeWide = { L: "r", R: "l", U: "d", D: "u", F: "b", B: "f" };
const rotations = ["x", "y", "z"].flatMap((axis) => [axis, axis + "'", axis + "2"]);

// Return the quarter turns the cube can report for a complete algorithm.
export function projectToFaceTurns(tokens) {
  const result = project(tokens);
  return result && aligned(result.frame) ? result.output : null;
}

// The parser converts pairs to slices separately for each comm. If a matching
// slice has cancelled against an outer turn, the next comm still starts in
// the sensor's original frame. Only restore it for a verified face recording.
export function restoreSliceFrame(tokens, recorded) {
  if (!tokens?.some((turn) => /^[MES]/.test(turn)) || tokens.some((turn) => /^[a-z]/.test(turn))) return null;
  const result = project(tokens);
  if (!result || aligned(result.frame) || faceTurnKey(result.output) !== faceTurnKey(recorded)) return null;

  // Fold the regrip into the last turn when possible, e.g. L x = r = M' R.
  const last = tokens[tokens.length - 1];
  const wide = oppositeWide[last[0]];
  if (wide) {
    const folded = [...tokens.slice(0, -1), wide + last.slice(1)];
    if (projectToFaceTurns(folded)) return folded;
  }

  // Any cube orientation can be restored with at most two rotations.
  for (const first of [null, ...rotations]) {
    const from = { ...result.frame };
    if (first) rotateFrame(from, first, false);
    for (const second of rotations) {
      const frame = { ...from };
      rotateFrame(frame, second, false);
      if (aligned(frame)) return first ? [...tokens, first, second] : [...tokens, second];
    }
  }
  return null;
}

// Opposite faces can report in either order. Keep the full history on each
// face, including corrections, allowing a half turn in either direction.
export function faceTurnKey(tokens) {
  if (!Array.isArray(tokens)) return null;
  const runs = [];
  let run;
  for (const token of tokens) {
    if (typeof token !== "string" || !/^[URFDLB]2?'?$/.test(token)) return null;
    const face = token[0];
    if (!run || !run.axis.includes(face)) {
      run = { axis: ["LR", "UD", "FB"].find((axis) => axis.includes(face)), turns: [[], []] };
      runs.push(run);
    }
    const turns = run.turns[run.axis.indexOf(face)];
    const quarter = face + (token.endsWith("'") ? "'" : "");
    turns.push(quarter);
    if (token.includes("2")) turns.push(quarter);
  }
  return runs.flatMap(({ turns }) => turns.flatMap((group) =>
    group.length === 2 && group[0] === group[1] ? group[0][0] + "2" : group
  )).join(" ");
}
