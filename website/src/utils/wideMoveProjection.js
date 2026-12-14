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
  const step = rotation.endsWith("'") !== prime ? 3 : 1;
  const before = { ...frame };
  for (let i = 0; i < 4; i++) {
    frame[cycle[(i + step) % 4]] = before[cycle[i]];
  }
}

// Return the quarter turns the cube can report for a complete algorithm.
export function projectToFaceTurns(tokens) {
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
  // A residual rotation would leave the next comm in the wrong replay frame.
  return Object.keys(frame).every((face) => frame[face] === face) ? output : null;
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
