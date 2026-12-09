import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import TracePractice, { LetterPad } from "./TracePractice";
import { DEFAULT_LETTER_PAIRS } from "../utils/letterScheme";

jest.mock("cubing/alg", () => ({}));
jest.mock("cubing/kpuzzle", () => ({}));
jest.mock("cubing/puzzles", () => ({}));
jest.mock("./TraceCube", () => ({ slotMap, highlight }) => (
  <output data-testid="cube" data-marked={highlight} data-occupant={slotMap?.[highlight]} />
));

const currentSlot = () => screen.getByTestId("cube").dataset.marked;
const answer = () => DEFAULT_LETTER_PAIRS[screen.getByTestId("cube").dataset.occupant];
const pad = () => within(screen.getByRole("group", { name: "Letter pad" }));
const tapLetter = (name) => fireEvent.click(pad().getByRole("button", { name, exact: true }));
const pressKey = (key) => fireEvent.keyDown(document.body, { key });

afterEach(() => jest.restoreAllMocks());

it("offers four rows of six assigned Speffz letters and advances immediately on a correct tap", () => {
  render(<TracePractice />);
  expect(screen.queryByRole("textbox")).toBeNull();
  const keys = pad().getAllByRole("button");
  const letters = keys.map((key) => key.textContent);
  expect(letters).toHaveLength(24);
  expect([0, 6, 12, 18].map((i) => letters.slice(i, i + 6).join("")))
    .toEqual(["ABCDEF", "GHIJKL", "MNOPQR", "STUVWX"]);
  expect(keys.every((key) => !key.disabled)).toBe(true);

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

it("marks each rejected tap or hardware letter, keeps reveal available and accepts the next correct input", () => {
  render(<TracePractice />);
  const start = currentSlot();
  const correct = answer();
  const wrong = correct === "A" ? "B" : "A";
  const key = pad().getByRole("button", { name: wrong });
  tapLetter(wrong);
  const firstMark = key.querySelector(".trace_key_error");
  expect(firstMark).toBeTruthy();
  pressKey(wrong.toLowerCase());
  expect(pad().getByRole("button", { name: wrong })).toBe(key);
  expect(key.querySelector(".trace_key_error")).not.toBe(firstMark);
  expect(screen.getByText("Try again").textContent).toContain("attempt 2");
  expect(currentSlot()).toBe(start);
  const markedKey = () => screen.getByRole("group", { name: "Letter pad" }).querySelector('[aria-current="true"]');
  expect(markedKey()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
  const revealedKey = pad().getByRole("button", { name: correct });
  expect(markedKey()).toBe(revealedKey);
  expect(key.hasAttribute("data-rejected")).toBe(false);
  tapLetter(wrong);
  expect(markedKey()).toBe(revealedKey);
  expect(screen.getByText(start + " · " + correct)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Next" }).disabled).toBe(false);
  fireEvent.click(revealedKey);
  expect(markedKey()).toBeNull();
  expect(currentSlot()).not.toBe(start);
  expect(key.hasAttribute("data-rejected")).toBe(false);
  expect(screen.getByText("0/1 first try")).toBeTruthy();
});

it("lets the tracer choose the exact corner sticker when two break positions share a label", () => {
  render(<TracePractice settings={{ LETTER_PAIRS_DICT: { DBL: "Same", DBR: "Same" } }} />);
  fireEvent.click(screen.getByRole("button", { name: "Full scramble" }));
  // The buffer corner is twisted in place and the two back-down corners are swapped.
  jest.spyOn(Math, "random").mockReturnValue(.999).mockReturnValueOnce(.8);
  fireEvent.click(screen.getByRole("button", { name: "Untimed" }));
  expect(currentSlot()).toBe("UFR");
  expect(answer()).toBe("J");
  tapLetter("J");

  const choices = within(screen.getByRole("group", { name: "Choose cycle break" }));
  const buttons = choices.getAllByRole("button");
  expect(buttons).toHaveLength(24);
  expect(buttons.filter((button) => !button.disabled)).toHaveLength(6);
  expect(choices.getByRole("button", { name: "C · UFR" }).disabled).toBe(true);
  expect(choices.getByRole("button", { name: "Same · DBL" }).disabled).toBe(false);
  fireEvent.click(choices.getByRole("button", { name: "Same · DBR" }));
  expect(currentSlot()).toBe("DBR");
  expect(screen.getByRole("group", { name: "Letter pad" })).toBeTruthy();
});

it("keeps one active key for each distinct configured label, preserving its spelling", () => {
  const onLetter = jest.fn();
  const letters = ["Z", "Y", "y", "É", "E\u0301", "Sea", "戸", " "];
  const view = render(<LetterPad letters={letters} onLetter={onLetter} />);
  expect(pad().getAllByRole("button")).toHaveLength(5);
  for (const letter of ["Z", "Y", "É", "Sea", "戸"]) {
    tapLetter(letter);
    expect(onLetter).toHaveBeenLastCalledWith(letter);
  }
  view.rerender(<LetterPad letters={["C", "D"]} onLetter={onLetter} />);
  expect(pad().getAllByRole("button").map((key) => key.textContent)).toEqual(["C", "D"]);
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

it.each(["Sea", "戸", "Y", "Z"])("accepts the configured sticker label %s in a single tap", (label) => {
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

it("starts a fresh chain with precisely the selected target count", () => {
  render(<TracePractice />);
  fireEvent.click(screen.getByRole("button", { name: "Trace chain" }));
  for (const n of [1, 3, 6]) {
    fireEvent.change(screen.getByLabelText("Chain length"), { target: { value: String(n) } });
    expect(screen.getByLabelText("Trace so far").children).toHaveLength(n);
    for (let i = 0; i < n; i++) tapLetter(answer());
    expect(screen.getByText(/· Complete$/)).toBeTruthy();
    expect(screen.getByText(`${n}/${n} first try`)).toBeTruthy();
  }
});

it("starts the timer on demand, measures each phase and freezes it on the last edge", () => {
  let now = 7000;
  jest.spyOn(performance, "now").mockImplementation(() => now);
  render(<TracePractice />);
  fireEvent.click(screen.getByRole("button", { name: "Full scramble" }));
  // Swap two non-buffer corners so choosing their cycle break takes measurable time.
  jest.spyOn(Math, "random").mockReturnValue(.999).mockReturnValueOnce(.8);
  expect(screen.queryByRole("timer")).toBeNull();
  expect(screen.queryByRole("group", { name: "Letter pad" })).toBeNull();
  now += 12000;
  fireEvent.click(screen.getByRole("button", { name: "Start timed" }));
  const start = now;
  let cornerTime = null;
  let selections = 0;
  let reads = 0;
  while (!screen.queryByRole("region", { name: "Trace result" })) {
    expect(selections + reads).toBeLessThan(40);
    const corner = Boolean(screen.queryByText(/^Corners · \d+ of \d+$/));
    if (!corner && cornerTime === null) cornerTime = now - start;
    now += corner ? 400 : 700;
    const choices = screen.queryByRole("group", { name: "Choose cycle break" });
    if (choices) {
      const enabled = within(choices).getAllByRole("button").find((button) => !button.disabled);
      fireEvent.click(enabled);
      selections++;
    } else {
      tapLetter(answer());
      reads++;
    }
  }
  expect(cornerTime).toBeGreaterThan(0);
  const expectedTotal = ((now - start) / 1000).toFixed(2);
  now += 90000;
  expect(screen.queryByRole("timer")).toBeNull();
  expect(screen.getByLabelText("Total time").textContent).toBe(expectedTotal);
  expect(screen.getByLabelText("Corners time").textContent).toBe((cornerTime / 1000).toFixed(2));
  expect(screen.getByLabelText("Edges time").textContent).toBe((Number(expectedTotal) - cornerTime / 1000).toFixed(2));
  expect(selections).toBeGreaterThan(0);
  expect(screen.getByText(`${reads}/${reads} first try`)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "New scramble" }));
  fireEvent.click(screen.getByRole("button", { name: "Untimed" }));
  expect(screen.getByRole("group", { name: "Letter pad" })).toBeTruthy();
  expect(screen.queryByRole("timer")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Restart" }));
  expect(screen.getByRole("button", { name: "Start timed" })).toBeTruthy();
});
