jest.mock("cubing/alg", () => ({}));
jest.mock("cubing/kpuzzle", () => ({}));
jest.mock("cubing/puzzles", () => ({}));

import React from "react";
import { fireEvent, render, within } from "@testing-library/react";
import { createTraceRound } from "../utils/traceTrainer";
import MemoTracePrompt from "./MemoTracePrompt";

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
