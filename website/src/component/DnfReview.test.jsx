import React from "react";
import { fireEvent, render, within } from "@testing-library/react";

Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
require("cubing/dist/bundle-global/cubing.bundle-global.js");
jest.mock("cubing/alg", () => global.cubing.alg);
jest.mock("cubing/kpuzzle", () => global.cubing.kpuzzle);
jest.mock("cubing/puzzles", () => global.cubing.puzzles);

const DnfReview = require("./DnfReview").default;
const { Alg } = require("cubing/alg");
const { getBundledAlgLibraryEntries } = require("../data/bundledAlgLibrary");

const recording = {
  DNF: true, solve: "U F D L R'", scramble: "R' L' D' F' U'",
  recordingContext: { recordedScramble: "R' L' D' F' U'" },
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterAll(() => {
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
});

test("the original and edited replays start before the changed turn and keep separate moves", () => {
  const onEdit = jest.fn();
  const view = render(<DnfReview solve={recording} onEdit={onEdit} />);
  for (const [name, expected] of [["Replay original", "R'"], ["Replay change", "R"]]) {
    fireEvent.click(view.getByRole("button", { name }));
    const dialog = within(view.getByRole("dialog"));
    const slider = dialog.getByRole("slider");
    expect(slider.value).toBe("1");
    fireEvent.change(slider, { target: { value: "4" } });
    expect(dialog.getByRole("button", { name: /moves 5 to 5/ }).querySelector(".replay_next_move").textContent).toBe(expected);
    fireEvent.click(dialog.getByRole("button", { name: /Close/ }));
  }
  expect(onEdit).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "Use Wrong Exec" }));
  expect(onEdit).toHaveBeenCalledWith(recording, expect.objectContaining({
    category: "Wrong Exec", confirmation: expect.objectContaining({ turnNumber: 5, insert: ["R"] }),
  }));
});

test("conflicting explanations are selectable and an existing human reason takes priority", () => {
  const onEdit = jest.fn();
  const solve = { ...recording, solve: "R' R R U", scramble: "R'", recordingContext: { recordedScramble: "R'" },
    dnf_reason: "My own reason" };
  const view = render(<DnfReview solve={solve} onEdit={onEdit} />);
  const select = view.getByRole("combobox");
  expect(select.options.length).toBeGreaterThan(1);
  fireEvent.change(select, { target: { value: "1" } });
  expect(select.value).toBe("1");
  expect(view.queryByText("Use Wrong Exec")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Edit reason" }));
  expect(onEdit).toHaveBeenCalledWith(solve);
});

test("only an explicit library check proposes a comm, then the solver picks the cause", async () => {
  const onEdit = jest.fn();
  const entry = getBundledAlgLibraryEntries().find((item) => item.id === "corner-ag");
  const loadLibrary = jest.fn().mockResolvedValue({ entries: [entry], totalCount: 1 });
  const solve = { DNF: true, solve: "U U'", recordingContext: { recordedScramble: Alg.fromString(entry.alg).invert().toString() } };
  const view = render(<DnfReview solve={solve} onEdit={onEdit} loadLibrary={loadLibrary} />);
  expect(loadLibrary).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "Check my algorithms" }));
  const button = await view.findByRole("button", { name: "Use Forgot Memo" });
  expect(onEdit).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(onEdit).toHaveBeenCalledWith(solve, expect.objectContaining({
    category: "Forgot Memo", stage: "Corner",
    confirmation: expect.objectContaining({ caseRef: { pieceType: "corner", caseCode: "AG" }, ambiguous: true }),
  }));
});

test("missing or uncertain data leaves manual annotation available without any suggestion", () => {
  const onEdit = jest.fn();
  const solve = { ...recording, recordingContext: { warnings: ["Lost events"] } };
  const view = render(<DnfReview solve={solve} onEdit={onEdit} />);
  expect(view.getByText(/Lost events/)).toBeTruthy();
  expect(view.getAllByRole("button")).toHaveLength(1);
  fireEvent.click(view.getByRole("button", { name: "Add reason" }));
  expect(onEdit).toHaveBeenCalledWith(solve);
});
