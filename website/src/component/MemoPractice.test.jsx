import React from "react";
import { fireEvent, render, within } from "@testing-library/react";
import MemoPractice from "./MemoPractice";
import { readMemoReviews } from "../utils/memoDrill";

jest.mock("cubing/alg", () => ({}));
jest.mock("cubing/kpuzzle", () => ({}));
jest.mock("cubing/puzzles", () => ({}));

const row = (pair, word) => ({ id: "edge-" + pair, case_code: pair, piece_type: "edge", memo_word: word });
const press = (view, name) => fireEvent.click(view.getByRole("button", { name }));
const choose = (view, exercise) => fireEvent.change(view.getByLabelText("Exercise"), { target: { value: exercise } });
beforeEach(() => localStorage.clear());

it("edits a revealed word in the library, rates the edited mapping and restores review progress", async () => {
  let saved = row("AB", "Abe");
  const loadEntries = async () => [saved];
  const onSaveWord = jest.fn(async (entry, word) => { saved = { ...entry, memo_word: word }; return saved; });
  const props = { loadEntries, onSaveWord };
  const view = render(<MemoPractice {...props} />);
  choose(view, "forward");
  await view.findByText("AB");
  press(view, "Show word"); press(view, "Edit word");
  fireEvent.change(view.getByLabelText("Word for AB"), { target: { value: "Abbey" } });
  press(view, "Save word");
  await view.findByText("Abbey");
  expect(onSaveWord).toHaveBeenCalledWith(row("AB", "Abe"), "Abbey");
  press(view, "Instant");
  expect(view.getByText("All caught up.")).toBeTruthy();
  view.unmount();
  const restored = render(<MemoPractice {...props} />);
  choose(restored, "forward");
  await restored.findByText("All caught up.");
  press(restored, "Keep practising");
  expect(restored.getByText("AB")).toBeTruthy();
  choose(restored, "reverse");
  expect(restored.getByRole("heading", { name: "Abbey" })).toBeTruthy();
  expect(Object.keys(readMemoReviews())).toHaveLength(1);
});

it("accepts a second valid reverse mapping on the pad and refreshes words after the audit closes", async () => {
  let entries = [row("AB", "Abe"), row("DC", "Abe")];
  const props = { loadEntries: async () => entries, onOpenAudit: jest.fn() };
  const view = render(<MemoPractice {...props} />);
  choose(view, "reverse");
  await view.findByRole("heading", { name: "Abe" });
  const pad = within(view.getByRole("group", { name: "Letter pad" }));
  press(pad, "D"); press(pad, "C");
  expect(view.getByText("Correct")).toBeTruthy();
  expect(view.getByText("AB / DC")).toBeTruthy();
  press(view, "Memo audit");
  expect(props.onOpenAudit).toHaveBeenCalled();
  view.rerender(<MemoPractice {...props} auditOpen />);
  entries = [row("ZA", "Zapper")];
  view.rerender(<MemoPractice {...props} />);
  await view.findByRole("heading", { name: "Zapper" });
});

it("shows an empty state before grading when the selected piece type has no words", async () => {
  const view = render(<MemoPractice loadEntries={async () => [row("AB", "Abe")]} />);
  fireEvent.change(view.getByLabelText("Pieces"), { target: { value: "corner" } });
  await view.findByText("No memo words saved for these pieces.");
  expect(view.queryByRole("group", { name: "Rate recall" })).toBeNull();
});
