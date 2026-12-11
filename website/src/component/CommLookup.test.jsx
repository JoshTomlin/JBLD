import React from "react";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import CommLookup from "./CommLookup";

const dialogPrototype = Object.getPrototypeOf(document.createElement("dialog"));
const originalShowModal = dialogPrototype.showModal;
const originalClose = dialogPrototype.close;

beforeAll(() => {
  dialogPrototype.showModal = function () { this.setAttribute("open", ""); };
  dialogPrototype.close = function () { this.removeAttribute("open"); };
});

afterAll(() => {
  if (originalShowModal) dialogPrototype.showModal = originalShowModal;
  else delete dialogPrototype.showModal;
  if (originalClose) dialogPrototype.close = originalClose;
  else delete dialogPrototype.close;
});

const entries = [
  { id: "edge-wx", piece_type: "edge", case_code: "WX", memo_word: "Cabin" },
  { id: "corner-ab", piece_type: "corner", case_code: "AB", memo_word: "Abe" },
  { id: "edge-ba", piece_type: "edge", case_code: "BA", memo_word: "Boa" },
  { id: "edge-ab", piece_type: "edge", case_code: "AB", memo_word: "Abyss", description: "[R, U]", alg: "R U R' U'", alternate_algs: ["R U R' U'", "F U F' U'"] },
  { id: "twist-ap", piece_type: "twist", case_code: "AP", memo_word: "AP-Twist", description: "R   U", alg: "R U" },
];

function search(view, value) {
  fireEvent.change(view.getByRole("searchbox", { name: "Search comms" }), { target: { value } });
}

it("searches the saved entries once per opening, with exact ordered pairs ahead of memo fragments", async () => {
  const loadEntries = jest.fn().mockResolvedValue(entries);
  const onClose = jest.fn();
  const view = render(<CommLookup loadEntries={loadEntries} onClose={onClose} />);
  await waitFor(() => expect(view.queryByText("Loading comms…")).toBeNull());
  expect(view.queryByRole("list")).toBeNull();
  search(view, " ab ");
  const results = view.getAllByRole("listitem");
  expect(results.map((row) => row.querySelector(".comm_lookup_pair").textContent)).toEqual(["AB", "AB", "WX"]);
  expect(within(results[0]).getByText("Corner")).toBeTruthy();
  expect(within(results[1]).getByText("Edge")).toBeTruthy();
  search(view, "BYs");
  expect(view.getAllByRole("listitem")).toHaveLength(1);
  expect(view.getByText("Abyss")).toBeTruthy();
  search(view, "Edge BA");
  expect(view.getAllByRole("listitem")).toHaveLength(1);
  expect(view.getByText("Boa")).toBeTruthy();
  expect(loadEntries).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(view.getByRole("searchbox"), { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("recognizes special aliases and shows only distinct notation, expanded moves and saved alternates", async () => {
  const view = render(<CommLookup loadEntries={async () => entries} onClose={jest.fn()} />);
  search(view, "PA rotation");
  const twist = await view.findByRole("listitem");
  expect(within(twist).getByText("Twist")).toBeTruthy();
  expect(within(twist).getAllByText("R U")).toHaveLength(1);
  search(view, "Abyss");
  const result = view.getByRole("listitem");
  expect(within(result).getByText("[R, U]")).toBeTruthy();
  expect(within(result).getAllByText("R U R' U'")).toHaveLength(1);
  const details = result.querySelector("details");
  expect(details.open).toBe(false);
  fireEvent.click(within(details).getByText("Alternates (1)"));
  expect(details.open).toBe(true);
  expect(within(details).getByText("F U F' U'")).toBeTruthy();
  search(view, "Missing pair");
  expect(view.getByRole("status").textContent).toBe("No matching comms.");
  search(view, " ");
  expect(view.queryByRole("list")).toBeNull();
  expect(view.queryByRole("status")).toBeNull();
});

it("distinguishes an empty saved library from a failed read", async () => {
  const empty = render(<CommLookup loadEntries={async () => []} onClose={jest.fn()} />);
  expect(await empty.findByText("Your comm library is empty.")).toBeTruthy();
  empty.unmount();
  const failed = render(<CommLookup loadEntries={jest.fn().mockRejectedValue(new Error())} onClose={jest.fn()} />);
  expect(await failed.findByText("Couldn’t load comms.")).toBeTruthy();
});
