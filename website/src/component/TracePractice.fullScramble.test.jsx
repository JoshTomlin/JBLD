import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import TracePractice from "./TracePractice";

jest.mock("cubing/alg", () => ({}));
jest.mock("cubing/kpuzzle", () => ({}));
jest.mock("cubing/puzzles", () => ({}));

afterEach(() => jest.restoreAllMocks());

it("keeps reading occupants through automatic breaks on the original cube and records the complete memo", () => {
  render(<TracePractice />);
  fireEvent.click(screen.getByRole("button", { name: "Full scramble" }));
  // Both buffers move, and each phase has a second cycle.
  let seed = 11;
  jest.spyOn(Math, "random").mockImplementation(() => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
  fireEvent.click(screen.getByRole("button", { name: "Untimed" }));

  const cube = screen.getByRole("img");
  const colors = () => Object.fromEntries([...cube.querySelectorAll("[data-slot]")]
    .map(({ dataset }) => [dataset.slot, dataset.color]));
  const markedSlot = () => cube.querySelector('[data-marked="true"]')?.dataset.slot;
  const key = (letter) => within(screen.getByRole("group", { name: "Letter pad" }))
    .getByRole("button", { name: letter, exact: true });
  const tap = (letter) => fireEvent.click(key(letter));

  const scramble = colors();
  expect(Object.keys(scramble)).toHaveLength(54);
  expect(scramble.UR).toBe(scramble.L);
  expect(scramble.RU).toBe(scramble.B);
  expect(screen.getByText("Corners · 1 of 8")).toBeVisible();
  expect(markedSlot()).toBe("UFR");
  for (const letter of "XWQV") tap(letter);
  expect(markedSlot()).toBe("DFR");
  tap("M"); // DFR holds RFU, a sticker of the buffer corner.
  expect(markedSlot()).toBe("UBL");
  expect(screen.queryByRole("group", { name: "Choose cycle break" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Suggest" })).toBeNull();
  expect(colors()).toEqual(scramble);
  tap("F"); // The automatic break at UBL (A) holds LFU (F).
  expect(markedSlot()).toBe("LFU");
  for (const letter of "LR") tap(letter);

  expect(screen.getByText("Edges · 1 of 12")).toBeVisible();
  expect(markedSlot()).toBe("UF");
  expect(colors()).toEqual(scramble);
  for (const letter of "BHSATGVI") tap(letter);
  expect(screen.getByText("Edges · 9 of 12")).toBeVisible();
  expect(markedSlot()).toBe("UL");
  tap("D"); // UL (D) holds FR (J). Only reading the occupant advances.
  expect(key("D")).toHaveAttribute("data-rejected", "true");
  expect(markedSlot()).toBe("UL");
  expect(colors()).toEqual(scramble);
  fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
  expect(key("J")).toHaveAttribute("aria-current", "true");
  expect(colors()).toEqual(scramble);
  tap("J");
  expect(markedSlot()).toBe("FR");
  expect(colors()).toEqual(scramble);
  for (const letter of "UFE") tap(letter);

  const result = within(screen.getByRole("region", { name: "Trace result" }));
  expect(result.getByText("XW QV AF LR")).toBeVisible();
  expect(result.getByText("BH SA TG VD JU FE")).toBeVisible();
  expect(result.getByText("19/20 first try")).toBeVisible();
});
