export const directions = {
  U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1], R: [1, 0, 0], L: [-1, 0, 0],
};

const standardColors = { U: "white", D: "yellow", F: "green", B: "blue", R: "red", L: "orange" };
const opposite = { white: "yellow", yellow: "white", green: "blue", blue: "green", red: "orange", orange: "red" };

// A physical rotation preserves this handedness: with U above F, R is on the right.
export function faceToRight(top, front) {
  const up = directions[top], forward = directions[front];
  if (!up || !forward) return undefined;
  const right = [
    up[1] * forward[2] - up[2] * forward[1],
    up[2] * forward[0] - up[0] * forward[2],
    up[0] * forward[1] - up[1] * forward[0],
  ];
  return Object.keys(directions).find((face) => directions[face].every((v, axis) => v === right[axis]));
}

export function faceColors(orientation) {
  const [top, front] = (orientation || "yellow-green").split("-");
  const faceOf = (color) => Object.keys(standardColors).find((face) => standardColors[face] === color);
  const right = standardColors[faceToRight(faceOf(top), faceOf(front))];
  if (!right) return standardColors;
  return { U: top, D: opposite[top], F: front, B: opposite[front], R: right, L: opposite[right] };
}
