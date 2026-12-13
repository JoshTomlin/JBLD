import React from "react";
import { fireEvent, render } from "@testing-library/react";

// Exercise the same 3×3 engine as the PWA using its bundled Jest-compatible entry point.
Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
require("cubing/dist/bundle-global/cubing.bundle-global.js");
jest.mock("cubing/alg", () => global.cubing.alg);
jest.mock("cubing/kpuzzle", () => global.cubing.kpuzzle);
jest.mock("cubing/puzzles", () => global.cubing.puzzles);
const ReplayCube = require("./ReplayCube").default;

it.each([
  ["R", { U: "white", UF: "white", UR: "green", UFR: "green", FRU: "yellow" }],
  ["M", { U: "blue", UF: "blue", UR: "white", UFR: "white" }],
  ["Rw", { U: "green", UF: "green", UR: "green", UL: "white" }],
  ["b", { U: "red", URB: "red", UFR: "white", UF: "white", UB: "red", B: "blue" }],
  ["z2", { U: "yellow", R: "orange", F: "green", UFR: "yellow" }],
])("shows the correct sticker and center colors after %s", (move, expected) => {
  const view = render(<ReplayCube scramble="" moves={[move]} position={1} />);
  expect(view.container.querySelectorAll("[data-slot]")).toHaveLength(54);
  for (const [slot, color] of Object.entries(expected)) {
    expect(view.container.querySelector(`[data-slot="${slot}"]`).dataset.color).toBe(color);
  }
});

it("applies a back-wide setup and its inverse as one step each", () => {
  const view = render(<ReplayCube scramble="Bw'" moves={["b2", "Bw'"]} position={2} />);
  for (const face of ["U", "R", "F", "D", "L", "B"]) {
    const stickers = [...view.container.querySelectorAll(`[data-face="${face}"]`)];
    expect(new Set(stickers.map((el) => el.dataset.color)).size).toBe(1);
  }
  expect(view.container.querySelector(".replay_cube_model").dataset.position).toBe("2");
});

it("seeks from the recorded scramble through wide, slice and whole-cube turns without resetting the camera", () => {
  const moves = ["r", "S2", "F", "y'"];
  const cube = (position) => <ReplayCube scramble="y F' S2 r'" moves={moves} position={position} />;
  const view = render(cube(0));
  const stickers = () => [...view.container.querySelectorAll("[data-slot]")].map((el) => el.dataset.color);
  const before = stickers();
  const image = view.getByRole("img");
  const originalCamera = image.style.transform;
  fireEvent.keyDown(view.getByRole("group"), { key: "ArrowRight" });
  const camera = image.style.transform;
  expect(camera).not.toBe(originalCamera);
  view.rerender(cube(4));
  for (const face of ["U", "R", "F", "D", "L", "B"]) {
    const colors = [...view.container.querySelectorAll(`[data-face="${face}"]`)].map((el) => el.dataset.color);
    expect(new Set(colors).size).toBe(1);
  }
  expect(stickers()).not.toEqual(before);
  view.rerender(cube(1));
  view.rerender(cube(0));
  expect(stickers()).toEqual(before);
  expect(image.style.transform).toBe(camera);
});

it("animates only the turning layer, reverses on back-step and snaps for scrubbed jumps", () => {
  const cancel = jest.fn();
  const original = Element.prototype.animate;
  Element.prototype.animate = jest.fn(() => ({ cancel }));
  try {
    const moves = ["r", "M", "y"];
    const cube = (position, animate = true) => <ReplayCube scramble="" moves={moves} position={position} animate={animate} />;
    const view = render(cube(0));
    const motion = Element.prototype.animate;
    view.rerender(cube(1));
    expect(motion).toHaveBeenCalledTimes(17);
    expect(motion.mock.calls[0][0][0].transform).toBe("rotateX(-90deg)");
    motion.mockClear();
    view.rerender(cube(2));
    expect(cancel).toHaveBeenCalledTimes(17);
    expect(motion).toHaveBeenCalledTimes(8);
    expect(motion.mock.calls[0][0][0].transform).toBe("rotateX(90deg)");
    motion.mockClear();
    view.rerender(cube(1));
    expect(motion.mock.calls[0][0][0].transform).toBe("rotateX(-90deg)");
    motion.mockClear();
    view.rerender(cube(3, false));
    expect(motion).not.toHaveBeenCalled();
  } finally {
    if (original) Element.prototype.animate = original;
    else delete Element.prototype.animate;
  }
});
