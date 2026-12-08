import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import TracePractice from "./TracePractice";
import { DEFAULT_LETTER_PAIRS } from "../utils/letterScheme";

jest.mock("cubing/alg", () => ({}));
jest.mock("cubing/kpuzzle", () => ({}));
jest.mock("cubing/puzzles", () => ({}));
jest.mock("./TraceCube", () => ({ slotMap, highlight }) => (
  <output data-testid="cube" data-marked={highlight} data-occupant={slotMap[highlight]} />
));

const currentSlot = () => screen.getByTestId("cube").dataset.marked;
const answer = () => DEFAULT_LETTER_PAIRS[screen.getByTestId("cube").dataset.occupant];
const pad = () => within(screen.getByRole("group", { name: "Letter pad" }));
const tapLetter = (name) => fireEvent.click(pad().getByRole("button", { name, exact: true }));
const pressKey = (key) => fireEvent.keyDown(document.body, { key });

afterEach(() => jest.restoreAllMocks());

it("shows the alphabet in order and advances on a correct tap without opening an input", () => {
  render(<TracePractice />);
  expect(screen.queryByRole("textbox")).toBeNull();
  const keys = pad().getAllByRole("button");
  expect(keys.map((key) => key.textContent).join("")).toBe("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  expect(pad().getByRole("button", { name: "Y" }).disabled).toBe(true);
  expect(pad().getByRole("button", { name: "Z" }).disabled).toBe(true);

  const originalSlot = currentSlot();
  tapLetter(answer() === "A" ? "B" : "A");
  expect(screen.getByText("Try again")).toBeTruthy();
  expect(currentSlot()).toBe(originalSlot);
  tapLetter(answer());
  expect(currentSlot()).not.toBe(originalSlot);
  expect(screen.getByText("0/1 first try")).toBeTruthy();
  tapLetter(answer());
  expect(screen.getByText("1/2 first try")).toBeTruthy();
});

it("follows the indicated sticker from the configured buffer after revealing a target", () => {
  render(<TracePractice settings={{ EDGES_BUFFER: "RU" }} />);
  fireEvent.click(screen.getByRole("button", { name: "Trace pair" }));
  expect(currentSlot()).toBe("RU");
  const firstTarget = screen.getByTestId("cube").dataset.occupant;
  const firstLetter = answer();
  fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
  expect(screen.getByText(`${firstTarget} · ${firstLetter}`)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(currentSlot()).toBe(firstTarget);
  expect(screen.getByLabelText("Trace so far").textContent).toBe(firstLetter + "·");
  const secondLetter = answer();
  tapLetter(secondLetter);
  expect(screen.getByText(`${firstLetter} ${secondLetter} · Complete`)).toBeTruthy();
  expect(screen.getByText("1/2 first try")).toBeTruthy();
  expect(currentSlot()).toBe("RU");
});

it.each(["Sea", "戸", "Z"])("accepts the configured sticker label %s in a single tap", (label) => {
  jest.spyOn(Math, "random").mockReturnValue(.2); // Select the UF sticker.
  render(<TracePractice settings={{ LETTER_PAIRS_DICT: JSON.stringify({ UF: label }) }} />);
  expect(currentSlot()).toBe("UF");
  tapLetter(label);
  expect(screen.getByText("1/1 first try")).toBeTruthy();
  expect(currentSlot()).not.toBe("UF");
});

it("accepts a multi-character hardware answer as soon as the last character is typed", () => {
  jest.spyOn(Math, "random").mockReturnValue(.2);
  render(<TracePractice settings={{ LETTER_PAIRS_DICT: JSON.stringify({ UF: "Sea" }) }} />);
  pressKey("s");
  pressKey("e");
  expect(currentSlot()).toBe("UF");
  expect(screen.queryByText("Try again")).toBeNull();
  pressKey("a");
  expect(screen.getByText("1/1 first try")).toBeTruthy();
});

it("lets a keyboard user confirm a short label shared with a longer label", () => {
  jest.spyOn(Math, "random").mockReturnValue(.2);
  render(<TracePractice settings={{ LETTER_PAIRS_DICT: JSON.stringify({ UF: "S", LU: "Sea" }) }} />);
  pressKey("s");
  expect(currentSlot()).toBe("UF");
  expect(screen.queryByText(/first try/)).toBeNull();
  pressKey("Enter");
  expect(screen.getByText("1/1 first try")).toBeTruthy();
});

it("accepts unmodified hardware letters while preserving shortcuts and typing in other controls", () => {
  render(<><input aria-label="Other control" /><TracePractice /></>);
  const originalSlot = currentSlot();
  const key = answer().toLowerCase();
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Other control" }), { key });
  fireEvent.keyDown(document.body, { key, ctrlKey: true });
  fireEvent.keyDown(document.body, { key, metaKey: true });
  fireEvent.keyDown(document.body, { key, altKey: true });
  fireEvent.keyDown(document.body, { key, repeat: true });
  expect(currentSlot()).toBe(originalSlot);
  expect(screen.queryByText(/first try/)).toBeNull();
  pressKey(key);
  expect(currentSlot()).not.toBe(originalSlot);
  expect(screen.getByText("1/1 first try")).toBeTruthy();
});
