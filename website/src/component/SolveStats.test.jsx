import React from "react";
import { fireEvent, render } from "@testing-library/react";
import SolveStats from "./SolveStats";

const format = (seconds) => seconds.toFixed(2);
const asMeasured = (solve) => solve;

it("shows the success rate and split means, and opens original solves from rankings, records, and recent attempts", () => {
  const onOpen = jest.fn();
  const solves = [
    { total: 50, memo: 20, exec: 30, algs: 8, tps: 2.1 },
    { DNF: true, total: 1 },
    { date: "2026-12-31T14:30:00Z", total: 40, memo: 10, exec: 30, edges: 15, corners: 15, tps: 1.9 },
  ];
  const view = render(<SolveStats solves={solves} measure={asMeasured} format={format} onOpen={onOpen} />);
  expect(view.container.querySelector(".solve_accuracy").textContent).toMatch(/66.7%.*2\/3 successful.*1 DNF/);
  expect(Array.from(view.container.querySelectorAll(".solve_metric_mean"), (cell) => cell.textContent))
    .toEqual(["45.00", "15.00", "30.00", "15.00", "15.00", "2.00", "8", "—"]);
  fireEvent.click(view.getByLabelText("Open best TPS · 2.10"));
  expect(onOpen.mock.calls[0][0]).toBe(solves[0]);
  fireEvent.click(view.getByText("Best solves"));
  const top = view.container.querySelectorAll("button.solve_rank_line");
  expect(top).toHaveLength(2);
  expect(top[0].textContent).toMatch(/1 Jan 2027.*01:30/);
  fireEvent.click(top[0]);
  expect(onOpen.mock.calls[1][0]).toBe(solves[2]);
  fireEvent.click(view.getByText("Recent attempts"));
  fireEvent.click(view.getByLabelText(/^DNF/));
  expect(onOpen.mock.calls[2][0]).toBe(solves[1]);
});

it("scrubs exact attempts and switches ranges and metrics without remeasuring a stable history", () => {
  const solves = Array.from({ length: 24 }, (_, i) => ({ DNF: i < 2, total: 40, memo: i }));
  const measure = jest.fn(asMeasured);
  const onOpen = jest.fn();
  const props = { solves, measure, onOpen, format };
  const view = render(<SolveStats {...props} />);
  const slider = () => view.getByLabelText("Inspect progress");
  expect(slider().getAttribute("aria-valuetext")).toContain("20/20 · 100%");
  fireEvent.change(slider(), { target: { value: 1 } });
  fireEvent.click(view.getByLabelText(/^Open solve #2 ·/));
  expect(onOpen.mock.calls[0][0]).toBe(solves[1]);
  fireEvent.click(view.getByText("Last 20"));
  expect(slider().max).toBe("19");
  fireEvent.change(view.getByLabelText("Progress metric"), { target: { value: "memo" } });
  fireEvent.click(view.getByText("All"));
  expect(slider().max).toBe("21");
  fireEvent.change(slider(), { target: { value: 0 } });
  fireEvent.click(view.getByLabelText(/^Open solve #3 ·.*2\.00/));
  expect(onOpen.mock.calls[1][0]).toBe(solves[2]);
  view.rerender(<SolveStats {...props} />);
  expect(measure).toHaveBeenCalledTimes(22);
  view.rerender(<SolveStats {...props} solves={solves.slice(-2)} />);
  expect(slider().value).toBe("1");
});

it("handles empty sessions, solo attempts, and all-DNF sessions without presenting false bests", () => {
  const props = { format, measure: asMeasured, onOpen: jest.fn() };
  const view = render(<SolveStats {...props} solves={[]} />);
  expect(view.getByText("No solves yet")).toBeTruthy();
  view.rerender(<SolveStats {...props} solves={[{ DNF: true }]} />);
  expect(view.queryByLabelText("Inspect progress")).toBeNull();
  view.rerender(<SolveStats {...props} solves={[{ DNF: true }, { DNF: 1 }]} />);
  expect(view.getByLabelText("Inspect progress").getAttribute("aria-valuetext")).toContain("0/2 · 0%");
  expect(view.queryByText("Best solves")).toBeNull();
  expect(view.queryByRole("table")).toBeNull();
});
