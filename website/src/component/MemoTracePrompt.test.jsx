import React from "react";
import { fireEvent, render, within } from "@testing-library/react";
import { createTraceRound } from "../utils/traceTrainer";
import MemoTracePrompt from "./MemoTracePrompt";

jest.mock("cubing/alg", () => ({}));
jest.mock("cubing/kpuzzle", () => ({}));
jest.mock("cubing/puzzles", () => ({}));

it("prompts for the memo word after tracing both targets, including a retry", () => {
  const settings = { LETTER_PAIRS_DICT: { UB: "△", UR: "Br" } };
  const round = createTraceRound({ pieceType: "edge", targetStickers: ["UB", "UR"], settings });
  const onComplete = jest.fn();
  const view = render(<MemoTracePrompt round={round} settings={settings} onComplete={onComplete} />);
  const pad = within(view.getByRole("group", { name: "Letter pad" }));
  fireEvent.click(pad.getByRole("button", { name: "Br" }));
  expect(view.getByText("Try again")).toBeTruthy();
  expect(view.getByText("UF buffer · 1 of 2")).toBeTruthy();
  fireEvent.click(pad.getByRole("button", { name: "△" }));
  expect(view.getByText("UF buffer · 2 of 2")).toBeTruthy();
  expect(onComplete).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: "b" });
  fireEvent.keyDown(document.body, { key: "r" });
  expect(onComplete).toHaveBeenCalledTimes(1);
});

it("keeps the traced prefix and the revealed second letter through retries", () => {
  const settings = { LETTER_PAIRS_DICT: { UB: "△", UR: "Br" } };
  const round = createTraceRound({ pieceType: "edge", targetStickers: ["UB", "UR"], settings });
  const onComplete = jest.fn();
  const view = render(<MemoTracePrompt round={round} settings={settings} onComplete={onComplete} />);
  const pad = within(view.getByRole("group", { name: "Letter pad" }));
  const wrong = pad.getByRole("button", { name: "△" });
  fireEvent.click(wrong);
  fireEvent.click(wrong);
  expect(view.getByRole("status").textContent).toMatch(/△ · Try again/);
  expect(wrong.hasAttribute("data-rejected")).toBe(true);
  fireEvent.click(view.getByRole("button", { name: "Reveal" }));
  fireEvent.click(wrong);
  expect(view.getByRole("status").textContent).toContain("△ · Br");
  expect(pad.getByRole("button", { name: "Br" }).getAttribute("aria-current")).toBe("true");
  fireEvent.click(view.getByRole("button", { name: "Reveal" }));
  expect(view.getByText("UF buffer · 2 of 2")).toBeTruthy();
  expect(onComplete).toHaveBeenCalledTimes(0);
  fireEvent.click(pad.getByRole("button", { name: "Br" }));
  expect(onComplete).toHaveBeenCalledTimes(1);
});
