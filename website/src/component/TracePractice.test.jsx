import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import TracePractice, { LetterPad } from "./TracePractice";
import { DEFAULT_LETTER_PAIRS } from "../utils/letterScheme";

jest.mock("cubing/alg", () => ({}));
jest.mock("cubing/kpuzzle", () => ({}));
jest.mock("cubing/puzzles", () => ({}));
jest.mock("./TraceCube", () => ({ slotMap, highlight }) => (
  <div data-testid="prompt" data-marked={highlight} data-occupant={slotMap?.[highlight]} />
));
jest.mock("./RecognitionPiece", () => ({ sticker }) => (
  <div data-testid="prompt" data-occupant={sticker} />
));

const prompt = () => screen.getByTestId("prompt").dataset;
const currentSlot = () => prompt().marked || prompt().occupant;
const answer = () => DEFAULT_LETTER_PAIRS[prompt().occupant];
const pad = () => within(screen.getByRole("group", { name: "Letter pad" }));
const tapLetter = (name) => fireEvent.click(pad().getByRole("button", { name, exact: true }));
const pressKey = (key) => fireEvent.keyDown(document.body, { key });
const pasteAnswer = (text) => fireEvent.paste(document.body, { clipboardData: { getData: () => text } });

function seedFullScramble(seed) {
  jest.spyOn(Math, "random").mockImplementation(() => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
}

afterEach(() => jest.restoreAllMocks());

it("offers four rows of six assigned Speffz letters and advances immediately on a correct tap", () => {
  render(<TracePractice />);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(prompt().marked).toBeUndefined();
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
  expect(screen.getByRole("status").textContent).toContain(correct);
  expect(screen.getByRole("status").textContent).not.toContain(start + " · ");
  expect(screen.getByRole("button", { name: "Next" }).disabled).toBe(false);
  fireEvent.click(revealedKey);
  expect(markedKey()).toBeNull();
  expect(currentSlot()).not.toBe(start);
  expect(key.hasAttribute("data-rejected")).toBe(false);
  expect(screen.getByText("0/1 first try")).toBeTruthy();
});

it("automatically picks a corner break even when two possible opening stickers share a letter", () => {
  render(<TracePractice settings={{
    LETTER_PAIRS_DICT: { DBL: "Same", DBR: "Same" }, RECOMMENDED_CYCLE_BREAK_PRIORITY: ["Same"],
  }} />);
  fireEvent.click(screen.getByRole("button", { name: "Full scramble" }));
  // Both back-down corners are outside the UFR cycle and eligible for the first break.
  seedFullScramble(1);
  fireEvent.click(screen.getByRole("button", { name: "Untimed" }));
  expect(currentSlot()).toBe("UFR");
  const currentAnswer = () => ["DBL", "DBR"].includes(prompt().occupant) ? "Same" : answer();
  for (let i = 0; i < 8 && !screen.queryByText("Cycle break"); i++) tapLetter(currentAnswer());

  expect(screen.queryByRole("group", { name: "Choose cycle break" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Suggest" })).toBeNull();
  expect(screen.getByText("Cycle break")).toBeTruthy();
  expect(["DBL", "DBR"]).toContain(currentSlot());
  const occupant = prompt().occupant;
  tapLetter(currentAnswer());
  expect(currentSlot()).toBe(occupant);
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
  const firstTarget = prompt().occupant;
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
  const onReads = jest.fn();
  render(<TracePractice onReads={onReads} />);
  fireEvent.click(screen.getByRole("button", { name: "Full scramble" }));
  seedFullScramble(11);
  expect(screen.queryByRole("timer")).toBeNull();
  expect(screen.queryByRole("group", { name: "Letter pad" })).toBeNull();
  now += 12000;
  fireEvent.click(screen.getByRole("button", { name: "Start timed" }));
  const start = now;
  let cornerTime = null;
  let breaks = 0;
  let reads = 0;
  while (!screen.queryByRole("region", { name: "Trace result" })) {
    expect(reads).toBeLessThan(40);
    const corner = Boolean(screen.queryByText(/^Corners · \d+ of \d+$/));
    if (!corner && cornerTime === null) cornerTime = now - start;
    now += corner ? 400 : 700;
    const startsAtBreak = Boolean(screen.queryByText("Cycle break"));
    if (startsAtBreak) breaks++;
    tapLetter(answer());
    expect(onReads.mock.calls[reads][0][0]).toMatchObject({
      firstResponseMs: corner ? 400 : 700, timed: true, startsAtBreak,
    });
    reads++;
  }
  expect(cornerTime).toBeGreaterThan(0);
  const expectedTotal = ((now - start) / 1000).toFixed(2);
  now += 90000;
  expect(screen.queryByRole("timer")).toBeNull();
  expect(screen.getByLabelText("Total time").textContent).toBe(expectedTotal);
  expect(screen.getByLabelText("Corners time").textContent).toBe((cornerTime / 1000).toFixed(2));
  expect(screen.getByLabelText("Edges time").textContent).toBe((Number(expectedTotal) - cornerTime / 1000).toFixed(2));
  expect(breaks).toBeGreaterThan(0);
  expect(reads).toBe(20);
  expect(screen.getByText(`${reads}/${reads} first try`)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "New scramble" }));
  fireEvent.click(screen.getByRole("button", { name: "Untimed" }));
  expect(screen.getByRole("group", { name: "Letter pad" })).toBeTruthy();
  expect(screen.queryByRole("timer")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Restart" }));
  expect(screen.getByRole("button", { name: "Start timed" })).toBeTruthy();
});

it("times the first submission even after mistakes, Reveal and a repeat of the same sticker", () => {
  let now = 100;
  jest.spyOn(performance, "now").mockImplementation(() => now);
  jest.spyOn(Math, "random").mockReturnValue(0);
  const onReads = jest.fn();
  render(<TracePractice focus={{ pieceType: "edge", sticker: "FR" }} onReads={onReads} />);
  const sticker = currentSlot();
  now += 365;
  tapLetter("A");
  now += 530;
  tapLetter("B");
  fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
  now += 2000;
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(onReads.mock.calls[0][0][0]).toMatchObject({
    sticker, firstError: "A", firstResponseMs: 365, matched: false, revealed: true, skipped: true,
  });
  now += 380;
  pressKey(answer());
  expect(onReads.mock.calls[1][0][0]).toMatchObject({ sticker, firstError: null, firstResponseMs: 380, matched: true });
  now += 115;
  fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
  now += 500;
  tapLetter(answer());
  expect(onReads.mock.calls[2][0][0]).toMatchObject({
    matched: false, revealed: true, skipped: false, timingExcluded: "reveal", firstResponseMs: null,
  });
});

it("drops interrupted prompt times and resumes on the next prompt", () => {
  let now = 500;
  jest.spyOn(performance, "now").mockImplementation(() => now);
  const onReads = jest.fn();
  render(<TracePractice onReads={onReads} />);
  const modal = document.createElement("dialog");
  modal.setAttribute("open", "");
  document.body.appendChild(modal);
  fireEvent.focusIn(modal);
  modal.remove();
  now += 5000;
  tapLetter(answer());
  fireEvent(window, new Event("blur"));
  now += 20000;
  tapLetter(answer());
  fireEvent(document, new Event("visibilitychange"));
  now += 60000;
  fireEvent(document, new Event("visibilitychange"));
  tapLetter(answer());
  for (const [reads] of onReads.mock.calls) {
    expect(reads[0]).toMatchObject({ firstResponseMs: null, timingExcluded: "interrupted", matched: true });
  }
  now += 315;
  tapLetter(answer());
  expect(onReads.mock.calls[3][0][0]).toMatchObject({ firstResponseMs: 315, matched: true });
});

it("does not infer individual response times from pasted sequences or save clipboard text", () => {
  let now = 500;
  jest.spyOn(performance, "now").mockImplementation(() => now);
  const onReads = jest.fn();
  render(<TracePractice onReads={onReads} />);
  fireEvent.click(screen.getByRole("button", { name: "Full scramble" }));
  seedFullScramble(11);
  fireEvent.click(screen.getByRole("button", { name: "Untimed" }));
  now += 1500;
  pasteAnswer("XWQV");
  const [batch] = onReads.mock.calls[0];
  expect(batch).toHaveLength(4);
  for (const read of batch) {
    expect(read).toMatchObject({ firstResponseMs: null, timingExcluded: "batch", timed: false });
  }
  now += 900;
  pasteAnswer("private clipboard text");
  now += 400;
  tapLetter(answer());
  expect(onReads.mock.calls[1][0][0]).toMatchObject({
    matched: false, firstResponseMs: null, timingExcluded: "paste", firstError: null,
  });
  expect(JSON.stringify(onReads.mock.calls)).not.toContain("private clipboard text");
  now += 365;
  tapLetter(answer());
  expect(onReads.mock.calls[2][0][0]).toMatchObject({ firstResponseMs: 365, startsAtBreak: true });
});

it("preserves an earlier individual mistake when a batch finishes the remaining prompts", () => {
  let now = 100;
  jest.spyOn(performance, "now").mockImplementation(() => now);
  const onReads = jest.fn();
  render(<TracePractice onReads={onReads} />);
  fireEvent.click(screen.getByRole("button", { name: "Full scramble" }));
  seedFullScramble(11);
  fireEvent.click(screen.getByRole("button", { name: "Untimed" }));
  now += 325;
  tapLetter("A");
  fireEvent(window, new Event("blur"));
  now += 2000;
  pasteAnswer("XW");
  expect(onReads.mock.calls[0][0]).toMatchObject([
    { caseCode: "X", matched: false, firstError: "A", firstResponseMs: 325 },
    { caseCode: "W", firstError: null, firstResponseMs: null, timingExcluded: "batch" },
  ]);
});

it("drills the stickers of a selected piece and records corrected, revealed, and first-try reads", () => {
  const onReads = jest.fn();
  const random = jest.spyOn(Math, "random").mockReturnValue(0);
  render(<TracePractice focus={{ pieceType: "edge", sticker: "FR" }} onReads={onReads} />);
  const first = currentSlot();
  expect(["FR", "RF"]).toContain(first);
  tapLetter("A");
  tapLetter("B");
  tapLetter(answer());
  expect(onReads.mock.calls[0][0][0]).toMatchObject({
    mode: "trace", exercise: "identify", pieceType: "edge", sticker: first, matched: false,
    firstError: "A", revealed: false, skipped: false,
  });
  expect(currentSlot()).toBe(first);
  random.mockReturnValue(0.99);
  fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(onReads.mock.calls[1][0][0]).toMatchObject({ firstError: null, revealed: true, skipped: true, matched: false });
  expect(currentSlot()).toBe(first === "FR" ? "RF" : "FR");
  tapLetter(answer());
  expect(onReads.mock.calls[2][0][0]).toMatchObject({ firstError: null, revealed: false, skipped: false, matched: true });
});
