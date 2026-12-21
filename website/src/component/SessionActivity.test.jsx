import React from "react";
import { fireEvent, render, within } from "@testing-library/react";
import { rankInHistory } from "../utils/historyView";
import { ActivityHistory } from "./SessionActivity";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterAll(() => {
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
});

const morning = Date.parse("2026-12-20T21:00:00Z");
const at = minutes => morning + minutes * 60000;
const solves = Object.freeze([
  { id: "a", date: at(-1440), time_solve: 12 },
  { id: "b", date: at(-1430), time_solve: "9.85", DNF: "DNF" },
  { id: "c", date: at(0), time_solve: "100", DNF: 1 },
  { id: "d", date: at(10), time_solve: 10, result_penalty: 2, unpenalized_time: 8 },
  { id: "e", date: at(130), time_solve: 0, DNF: true },
]);

function history(rows = solves, props = {}) {
  return <ActivityHistory filterable solves={rows} gap={60} format={String}
    title="History" totalLabel={rows.length + " solves"} empty="Empty"
    renderSolve={(solve, withDate) => (
      <article key={solve.id} data-date={withDate} data-rank={rankInHistory(solve, rows)}>{solve.id}</article>
    )} {...props} />;
}

const order = view => view.queryAllByRole("article").map(row => row.textContent).join("");
function filter(view, ...choices) {
  const trigger = view.getByRole("button", { name: "Sort and filter history" });
  trigger.focus();
  fireEvent.click(trigger);
  const sheet = within(view.getByRole("dialog", { name: "Sort and filter" }));
  choices.forEach(name => fireEvent.click(sheet.getByRole(name === "Reset" ? "button" : "radio", { name })));
  fireEvent.click(sheet.getByRole("button", { name: "Done" }));
  expect(document.activeElement).toBe(trigger);
}

it("keeps Sydney days chronological and orders timed DNFs across days without changing the session", () => {
  const view = render(history());
  expect(order(view)).toBe("edcba");
  expect(view.getAllByRole("region")).toHaveLength(2);
  expect(view.queryByRole("combobox")).toBeNull();
  filter(view, "Oldest first");
  expect(order(view)).toBe("abcde");
  filter(view, "Fastest");
  expect(order(view)).toBe("bdace");
  expect(view.getByText("b").getAttribute("data-date")).toBe("true");
  filter(view, "Slowest");
  expect(order(view)).toBe("cadbe");
  filter(view, "DNFs only");
  expect(order(view)).toBe("cbe");
  expect(view.getByText("3 of 5 solves")).toBeTruthy();
  filter(view, "Solved only");
  expect(order(view)).toBe("ad");
  expect(view.getByText("a").getAttribute("data-rank")).toBe("2");
  filter(view, "Reset");
  expect(order(view)).toBe("edcba");
  expect(view.getByText("5 solves")).toBeTruthy();
  expect(solves.map(solve => solve.id).join("")).toBe("abcde");
});

it("keeps the chosen day and session ranks through sorting, filtering and result edits", () => {
  const view = render(history());
  fireEvent.click(view.getByRole("button", { name: /Sun 20 Dec/ }));
  filter(view, "Fastest", "Solved only");
  expect(order(view)).toBe("a");
  expect(view.getByText("a").getAttribute("data-rank")).toBe("2");
  expect(view.getByText("1 of 5 solves")).toBeTruthy();
  expect(view.getByText("Memo avg")).toBeTruthy();
  view.rerender(history([{ ...solves[0], DNF: true }, ...solves.slice(1)]));
  expect(view.getByText("0 of 5 solves")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Reset filters" }));
  expect(order(view)).toBe("ba");
  fireEvent.click(view.getByRole("button", { name: "All days" }));
  expect(order(view)).toBe("edcba");
});

it("shows single-day solves directly below the header, including filtered results", () => {
  const rows = solves.slice(2);
  const view = render(history(rows));
  expect(order(view)).toBe("edc");
  expect(view.queryByText("08:00–10:10")).toBeNull();
  expect(view.queryByLabelText("1/3 successful")).toBeNull();
  expect(view.getAllByRole("button")).toHaveLength(1);
  filter(view, "Fastest", "DNFs only");
  expect(order(view)).toBe("ce");
  expect(view.getByText("c").getAttribute("data-date")).toBe("false");
  expect(view.getByText("2 of 3 solves")).toBeTruthy();
  expect(view.queryByRole("region")).toBeNull();
});

it("keeps practice time ranges and gap grouping", () => {
  const view = render(history(solves.slice(2), { filterable: false, onGap: jest.fn() }));
  expect(view.queryByRole("button", { name: "Sort and filter history" })).toBeNull();
  expect(view.getByRole("combobox").value).toBe("60");
  expect(view.getAllByRole("region")).toHaveLength(2);
  fireEvent.click(view.getByRole("button", { name: /08:00–08:10/ }));
  expect(view.getByText("Memo avg")).toBeTruthy();
});
