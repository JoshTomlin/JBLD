import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import TracePractice from "./TracePractice";

jest.mock("cubing/alg", () => ({}));
jest.mock("cubing/kpuzzle", () => ({}));
jest.mock("cubing/puzzles", () => ({}));

afterEach(() => jest.restoreAllMocks());

it("keeps the original scramble through a first-edge cycle break after corners", () => {
  render(<TracePractice />);
  fireEvent.click(screen.getByRole("button", { name: "Full scramble" }));
  // This scramble has a flipped UF buffer and starts its edge trace at UR.
  let seed = 11;
  jest.spyOn(Math, "random").mockImplementation(() => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
  fireEvent.click(screen.getByRole("button", { name: "Untimed" }));

  const cube = screen.getByRole("img");
  const progress = within(screen.getByText("Corners · 1 of 8").closest(".trace_progress"));
  const colors = () => Object.fromEntries([...cube.querySelectorAll("[data-slot]")]
    .map(({ dataset }) => [dataset.slot, dataset.color]));
  const markedSlot = () => cube.querySelector('[data-marked="true"]').dataset.slot;
  const pad = within(screen.getByRole("group", { name: "Letter pad" }));
  const key = (letter) => pad.getByRole("button", { name: letter, exact: true });
  const tap = (letter) => fireEvent.click(key(letter));

  const scramble = colors();
  expect(Object.keys(scramble)).toHaveLength(54);
  expect(scramble.UR).toBe(scramble.R);
  expect(scramble.RU).toBe(scramble.B);
  for (const letter of "TNIGPAX") tap(letter);
  expect(screen.getByText("Corners · 8 of 8")).toBeTruthy();
  expect(colors()).toEqual(scramble);
  tap("A");

  expect(screen.getByText("Edges · 1 of 14")).toBeTruthy();
  expect(markedSlot()).toBe("UR");
  expect(colors()).toEqual(scramble);
  expect(progress.getByText("Cycle break · UR")).toBeVisible();
  // The slot is UR (B). The scrambled piece sitting there is RB (N).
  tap("N");
  expect(key("N").hasAttribute("data-rejected")).toBe(true);
  expect(screen.getByText("Edges · 1 of 14")).toBeTruthy();
  expect(colors()).toEqual(scramble);
  fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
  expect(key("B").getAttribute("aria-current")).toBe("true");
  expect(colors()).toEqual(scramble);

  tap("B");
  expect(screen.getByText("Edges · 2 of 14")).toBeTruthy();
  expect(progress.queryByText("Cycle break · UR")).toBeNull();
  expect(markedSlot()).toBe("UR");
  expect(colors()).toEqual(scramble);
  tap("N");
  expect(screen.getByText("Edges · 3 of 14")).toBeTruthy();
  expect(markedSlot()).toBe("RB");
  expect(colors()).toEqual(scramble);
});
