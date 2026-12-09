import React from "react";
import { fireEvent, render } from "@testing-library/react";
import { DEFAULT_LETTER_PAIRS } from "../utils/letterScheme";
import TraceCube from "./TraceCube";

it("renders all stickers and maps an oriented scrambled corner to its visible colors", () => {
  const { container, getByRole } = render(
    <TraceCube slotMap={{ URB: "BUR", RBU: "URB", BUR: "RBU" }} highlight="URB" orientation="yellow-green" />
  );
  const stickers = [...container.querySelectorAll("[data-slot]")];
  expect(stickers.map((sticker) => sticker.dataset.slot).sort())
    .toEqual([...Object.keys(DEFAULT_LETTER_PAIRS), ..."URFDLB"].sort());
  const color = (slot) => container.querySelector(`[data-slot="${slot}"]`).dataset.color;
  expect([color("U"), color("R"), color("F")]).toEqual(["yellow", "orange", "green"]);
  expect([color("UBR"), color("RBU"), color("BUR")]).toEqual(["blue", "yellow", "orange"]);
  expect(container.querySelector('[data-marked="true"]').dataset.slot).toBe("UBR");
  expect(getByRole("img").getAttribute("aria-label")).toContain("Marked sticker: blue.");
});

it("describes the unmarked cube before a scramble starts", () => {
  const view = render(<TraceCube orientation="yellow-green" />);
  expect(view.getByRole("img").getAttribute("aria-label")).toBe("Cube with yellow top and green front.");
  expect(view.container.querySelector('[data-marked="true"]')).toBeNull();
});

it.each([
  ["edge", "UF", "UF", "BR", { UF: "BR", FU: "RB", BR: "UF", RB: "FU" }, "yellow-green"],
  ["corner", "URB", "UBR", "FDR", { URB: "FDR", RBU: "DRF", BUR: "RFD", FDR: "URB", DRF: "RBU", RFD: "BUR" }, "red-white"],
])("preserves the scramble when the %s marker moves to another slot",
  (_pieceType, highlight, cell, occupant, slotMap, orientation) => {
    const props = { highlight, slotMap, orientation };
    const view = render(<TraceCube {...props} />);
    const facelets = () => Object.fromEntries([...view.container.querySelectorAll("[data-slot]")]
      .map((tile) => [tile.dataset.slot, tile.dataset.color]));
    const mark = () => view.container.querySelector('[data-marked="true"]').dataset.slot;
    const live = facelets();
    expect(live[cell]).toBe(live[occupant[0]]);
    expect(live[cell]).not.toBe(live[cell[0]]);
    expect(mark()).toBe(cell);
    view.rerender(<TraceCube {...props} highlight={occupant} />);
    expect(facelets()).toEqual(live);
    expect(mark()[0]).toBe(occupant[0]);
    expect(mark().split("").sort()).toEqual(occupant.split("").sort());
    expect(view.getByRole("img").getAttribute("aria-label")).toContain(`Marked sticker: ${live[cell[0]]}.`);
  }
);

it("automatically shows every side of the marked piece and refocuses after manual rotation", () => {
  const view = render(<TraceCube highlight="UF" orientation="white-green" />);
  const camera = () => {
    const match = view.getByRole("img").style.transform.match(/rotateX\(([-.\d]+)deg\) rotateY\(([-.\d]+)deg\)/);
    return match.slice(1).map((v) => Number(v) * Math.PI / 180);
  };
  for (const slot of Object.keys(DEFAULT_LETTER_PAIRS)) {
    view.rerender(<TraceCube highlight={slot} orientation="white-green" />);
    const [pitch, yaw] = camera();
    const visible = {
      R: -Math.cos(pitch) * Math.sin(yaw), L: Math.cos(pitch) * Math.sin(yaw),
      U: -Math.sin(pitch), D: Math.sin(pitch),
      F: Math.cos(pitch) * Math.cos(yaw), B: -Math.cos(pitch) * Math.cos(yaw),
    };
    for (const face of slot) expect(visible[face]).toBeGreaterThan(0.4);
  }
  const focused = camera();
  fireEvent.click(view.getByRole("button", { name: "Rotate left" }));
  expect(camera()).not.toEqual(focused);
  fireEvent.keyDown(view.getByRole("group", { name: "Cube view" }), { key: "Home" });
  expect(camera()[0]).toBeCloseTo(focused[0]);
  expect(camera()[1]).toBeCloseTo(focused[1]);
});
