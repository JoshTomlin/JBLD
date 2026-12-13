import React from "react";
import { act, fireEvent, render, within } from "@testing-library/react";
import { SolveReplay } from "./SolveReplay";

jest.mock("./ReplayCube", () => () => null);
jest.mock("../utils/solveReplay", () => ({ buildSolveReplay: jest.fn() }));

const timeline = {
  scramble: "R U",
  moves: ["F", "R", "U'", "R'", "F'"],
  segments: [
    { start: 0, end: 2, label: "LU", phase: "edge" },
    { start: 2, end: 5, label: "JF", phase: "corner" },
  ],
};

function openReplay() {
  const view = render(<SolveReplay timeline={timeline} onClose={jest.fn()} />);
  return within(view.getByRole("dialog", { name: "Replay" }));
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterAll(() => {
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
});

it("keeps the comm, next turn, and scrubber in sync when stepping in either direction", () => {
  const replay = openReplay();
  const click = (name) => fireEvent.click(replay.getByRole("button", { name }));
  const slider = replay.getByRole("slider", { name: "Move position" });
  const corner = replay.getByRole("button", { name: /JF, moves 3 to 5/ });
  expect(replay.getByRole("button", { name: "Previous move" }).disabled).toBe(true);
  fireEvent.click(corner);
  expect(slider.value).toBe("2");
  expect(corner.getAttribute("aria-current")).toBe("step");
  expect(corner.querySelector(".replay_next_move").textContent).toBe("U'");
  click("Next move");
  expect(slider.value).toBe("3");
  click("Previous comm");
  expect(slider.value).toBe("2");
  click("Previous comm");
  expect(slider.value).toBe("0");
  click("Next comm");
  expect(slider.value).toBe("2");
  click("Previous move");
  expect(slider.value).toBe("1");
  fireEvent.change(slider, { target: { value: "5" } });
  expect(replay.getByRole("button", { name: "Next comm" }).disabled).toBe(true);
  expect(corner.getAttribute("aria-current")).toBe("step");
  click("Previous comm");
  expect(slider.value).toBe("2");
});

it("pauses playback when seeking and can play again from the end", () => {
  jest.useFakeTimers();
  try {
    const replay = openReplay();
    const slider = replay.getByRole("slider");
    const click = (name) => fireEvent.click(replay.getByRole("button", { name }));
    click("Play");
    act(() => { jest.runOnlyPendingTimers(); });
    expect(slider.value).toBe("1");
    click("Pause");
    act(() => { jest.runOnlyPendingTimers(); });
    expect(slider.value).toBe("1");
    click("Play");
    fireEvent.change(slider, { target: { value: "4" } });
    act(() => { jest.runOnlyPendingTimers(); });
    expect(slider.value).toBe("4");
    click("Play");
    act(() => { jest.runOnlyPendingTimers(); });
    expect(slider.value).toBe("5");
    click("Play");
    expect(slider.value).toBe("0");
    expect(replay.getByRole("button", { name: "Pause" })).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});
