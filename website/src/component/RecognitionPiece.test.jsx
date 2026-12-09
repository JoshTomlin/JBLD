import React from "react";
import { render } from "@testing-library/react";
import { DEFAULT_LETTER_PAIRS } from "../utils/letterScheme";
import RecognitionPiece from "./RecognitionPiece";

const clockwiseCorners = ["UFR", "URB", "UBL", "ULF", "DRF", "DFL", "DLB", "DBR"];

it.each([
  ["yellow-green", { U: "yellow", D: "white", F: "green", B: "blue", R: "orange", L: "red" }],
  ["red-white", { U: "red", D: "orange", F: "white", B: "yellow", R: "green", L: "blue" }],
])("shows just the physical piece, always marking the same facet, in %s orientation", (orientation, colors) => {
  const view = render(<RecognitionPiece sticker="UF" orientation={orientation} />);
  for (const sticker of Object.keys(DEFAULT_LETTER_PAIRS)) {
    view.rerender(<RecognitionPiece sticker={sticker} orientation={orientation} />);
    const image = view.getByRole("img");
    const faces = [...image.querySelectorAll("[data-color]")];
    let ordered = sticker;
    if (sticker.length === 3) {
      const piece = clockwiseCorners.find((corner) => [...sticker].every((face) => corner.includes(face)));
      const start = piece.indexOf(sticker[0]);
      ordered = piece.slice(start) + piece.slice(0, start);
    }
    expect(faces.map(({ dataset }) => dataset.side)).toEqual(["top", "front", "right"].slice(0, ordered.length));
    expect(faces.map(({ dataset }) => dataset.color)).toEqual([...ordered].map((face) => colors[face]));
    expect([...image.querySelectorAll('[data-marked="true"]')]).toEqual([faces[0]]);
    expect(image.getAttribute("aria-label")).toContain(`sticker: ${colors[sticker[0]]}.`);
    expect(image.textContent).toBe("");
  }
});
