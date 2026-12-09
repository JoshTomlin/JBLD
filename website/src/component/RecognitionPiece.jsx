import React from "react";
import { faceColors, faceToRight } from "../utils/cubeGeometry";
import "./TraceCube.css";
import "./RecognitionPiece.css";

export default function RecognitionPiece({ sticker, orientation }) {
  const colors = faceColors(orientation);
  const [top, neighbor, third] = sticker;
  const piece = third ? "corner" : "edge";
  // Sticker names can list the two neighbours in either order. Rotate the
  // cubie to put its marked sticker on top while keeping the corner physical.
  const faces = third && faceToRight(top, neighbor) !== third
    ? [top, third, neighbor] : Array.from(sticker);
  const [marked, ...others] = faces.map((face) => colors[face]);
  return (
    <div className="recognition_piece" role="img"
      aria-label={`Marked ${piece} sticker: ${marked}. Other ${third ? "colours" : "colour"}: ${others.join(" and ")}.`}>
      <div className="recognition_piece_body" data-piece={piece} aria-hidden="true">
        {faces.map((face, index) => (
          <span key={index} className="recognition_face" data-side={["top", "front", "right"][index]}
            data-marked={index === 0} data-color={colors[face]} />
        ))}
      </div>
    </div>
  );
}
