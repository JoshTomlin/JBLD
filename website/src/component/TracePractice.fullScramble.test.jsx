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
  // This scramble has a flipped UF buffer and three disjoint edge cycles.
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
  expect(scramble.UR).toBe(scramble.R);
  expect(scramble.RU).toBe(scramble.B);
  expect(screen.getByText("Corners · 1 of 8")).toBeVisible();
  expect(markedSlot()).toBe("UFR");
  for (const letter of "TNIGP") tap(letter);
  expect(markedSlot()).toBe("RFD");
  tap("C"); // Buffer sticker at RFD.
  expect(markedSlot()).toBe("UBL");
  expect(screen.queryByRole("group", { name: "Choose cycle break" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Suggest" })).toBeNull();
  expect(colors()).toEqual(scramble);
  tap("X"); // The automatic break at UBL (A) holds DBL (X).
  expect(markedSlot()).toBe("DBL");
  tap("A");

  expect(screen.getByText("Edges · 1 of 12")).toBeVisible();
  expect(markedSlot()).toBe("UF");
  expect(colors()).toEqual(scramble);
  tap("I"); // The UF buffer is flipped in place.
  expect(screen.getByText("Edges · 2 of 12")).toBeVisible();
  expect(markedSlot()).toBe("UR");
  tap("B"); // UR (B) holds RB (N). Only reading the occupant advances.
  expect(key("B")).toHaveAttribute("data-rejected", "true");
  expect(markedSlot()).toBe("UR");
  expect(colors()).toEqual(scramble);
  fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
  expect(key("N")).toHaveAttribute("aria-current", "true");
  expect(colors()).toEqual(scramble);
  tap("N");
  expect(markedSlot()).toBe("RB");
  for (const letter of "KJM") tap(letter); // RU (M) closes the cycle opened at UR (B).
  expect(markedSlot()).toBe("UB");
  for (const letter of "XLRSQ") tap(letter);
  expect(markedSlot()).toBe("UL");
  expect(colors()).toEqual(scramble);
  for (const letter of "OE") tap(letter);

  const result = within(screen.getByRole("region", { name: "Trace result" }));
  expect(result.getByText("TN IG PA XA")).toBeVisible();
  expect(result.getByText("BN KJ MA XL RS QD OE")).toBeVisible();
  expect(result.getByText("19/20 first try")).toBeVisible();
});
