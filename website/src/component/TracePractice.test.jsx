import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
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

afterEach(() => jest.restoreAllMocks());

it("keeps focus for single-letter repetitions and lets the user correct a miss", () => {
  render(<TracePractice />);
  const field = screen.getByLabelText("Sticker letter");
  field.focus();
  const originalSlot = currentSlot();
  fireEvent.change(field, { target: { value: "?" } });
  expect(screen.getByText("Try again")).toBeTruthy();
  expect(currentSlot()).toBe(originalSlot);
  fireEvent.change(field, { target: { value: answer().toLowerCase() } });
  expect(screen.getByText("0/1 first try")).toBeTruthy();
  expect(currentSlot()).not.toBe(originalSlot);
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: answer() } });
  expect(screen.getByText("1/2 first try")).toBeTruthy();
});

it("follows the occupant from the configured buffer and carries the revealed letter into the trace", () => {
  render(<TracePractice settings={{ EDGES_BUFFER: "RU" }} />);
  fireEvent.click(screen.getByRole("button", { name: "Trace pair" }));
  const field = screen.getByLabelText("Where does this sticker go?");
  expect(currentSlot()).toBe("RU");
  const firstTarget = screen.getByTestId("cube").dataset.occupant;
  const firstLetter = answer();
  act(() => field.focus());
  const reveal = screen.getByRole("button", { name: "Reveal" });
  act(() => reveal.focus());
  fireEvent.click(reveal);
  expect(document.activeElement).toBe(field);
  expect(screen.getByText(`${firstTarget} · ${firstLetter}`)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(currentSlot()).toBe(firstTarget);
  expect(screen.getByLabelText("Trace so far").textContent).toBe(firstLetter + "·");
  const secondLetter = answer();
  fireEvent.change(field, { target: { value: secondLetter } });
  expect(screen.getByText(`${firstLetter} ${secondLetter} · Complete`)).toBeTruthy();
  expect(screen.getByText("1/2 first try")).toBeTruthy();
  expect(currentSlot()).toBe("RU");
});

it("allows typing an entire custom buffer label before checking", () => {
  jest.spyOn(Math, "random").mockReturnValue(.2); // Pick UF, the first sticker of the third edge.
  render(<TracePractice settings={{ EDGES_BUFFER: "UF", LETTER_PAIRS_DICT: JSON.stringify({ UF: "Sea" }) }} />);
  expect(currentSlot()).toBe("UF");
  const field = screen.getByLabelText("Sticker letter");
  fireEvent.change(field, { target: { value: "S" } });
  expect(field.value).toBe("S");
  expect(screen.queryByText("Try again")).toBeNull();
  fireEvent.change(field, { target: { value: "sea" } });
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
  expect(screen.getByText("1/1 first try")).toBeTruthy();
});

it("lets the user confirm a composed answer from the mobile keyboard", () => {
  jest.spyOn(Math, "random").mockReturnValue(.2);
  render(<TracePractice settings={{ LETTER_PAIRS_DICT: JSON.stringify({ UF: "戸" }) }} />);
  const field = screen.getByLabelText("Sticker letter");
  fireEvent.compositionStart(field);
  fireEvent.change(field, { target: { value: "戸" } });
  expect(field.value).toBe("戸");
  fireEvent.compositionEnd(field);
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
  expect(screen.getByText("1/1 first try")).toBeTruthy();
});

it("fits the visual viewport only while typing on a short touch screen", () => {
  const descriptor = Object.getOwnPropertyDescriptor(window, "visualViewport");
  const previousMedia = window.matchMedia;
  const viewport = Object.assign(new EventTarget(), { width: 360, height: 780, offsetTop: 0, scale: 1 });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
  window.matchMedia = (query) => ({ matches: query === "(pointer: coarse)" });
  try {
    render(<TracePractice />);
    const input = screen.getByLabelText("Sticker letter");
    act(() => input.focus());
    expect(screen.queryByRole("button", { name: "Hide keyboard" })).toBeNull();
    act(() => {
      Object.assign(viewport, { height: 385, offsetTop: 42 });
      viewport.dispatchEvent(new Event("resize"));
    });
    const compact = input.closest('[data-keyboard="open"]');
    expect(compact.style.getPropertyValue("--trace-keyboard-height")).toBe("385px");
    expect(compact.style.getPropertyValue("--trace-keyboard-top")).toBe("42px");
    fireEvent.click(screen.getByRole("button", { name: "Hide keyboard" }));
    expect(input.closest('[data-keyboard="open"]')).toBeNull();
  } finally {
    if (descriptor) Object.defineProperty(window, "visualViewport", descriptor);
    else delete window.visualViewport;
    window.matchMedia = previousMedia;
  }
});
