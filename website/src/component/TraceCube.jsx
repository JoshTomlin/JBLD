import React, { useEffect, useRef, useState } from "react";
import "./TraceCube.css";

// Each grid is seen from outside its face, starting at the upper left.
const grids = {
  U: "UBL UB UBR UL U UR UFL UF UFR",
  D: "DFL DF DFR DL D DR DBL DB DBR",
  F: "FUL FU FUR FL F FR FDL FD FRD",
  B: "BUR BU BUL BR B BL BRD BD BLD",
  R: "RFU RU RBU RF R RB RFD RD RBD",
  L: "LBU LU LFU LB L LF LDB LD LFD",
};
const directions = { U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1], R: [1, 0, 0], L: [-1, 0, 0] };
const standardColors = { U: "white", D: "yellow", F: "green", B: "blue", R: "red", L: "orange" };
const opposite = { white: "yellow", yellow: "white", green: "blue", blue: "green", red: "orange", orange: "red" };
const alternateCornerOrder = (slot) => slot.length === 3 ? slot[0] + slot[2] + slot[1] : slot;

function faceColors(orientation) {
  const [top, front] = (orientation || "yellow-green").split("-");
  const faceOf = (color) => Object.keys(standardColors).find((face) => standardColors[face] === color);
  const up = directions[faceOf(top)];
  const forward = directions[faceOf(front)];
  if (!up || !forward || top === front || opposite[top] === front) return standardColors;
  const right = [
    up[1] * forward[2] - up[2] * forward[1],
    up[2] * forward[0] - up[0] * forward[2],
    up[0] * forward[1] - up[1] * forward[0],
  ];
  const rightColor = standardColors[Object.keys(directions).find((face) =>
    directions[face].every((value, index) => value === right[index])
  )];
  return { U: top, D: opposite[top], F: front, B: opposite[front], R: rightColor, L: opposite[rightColor] };
}

function viewFor(slot) {
  // Look at the entire cubie with a slight emphasis on the marked sticker.
  const toward = [0, 0, 0];
  for (const [index, face] of Array.from(slot || "UFR").entries()) {
    directions[face].forEach((value, axis) => { toward[axis] += value * (index === 0 ? 1.5 : 1); });
  }
  const [x, y, z] = toward.map((value) => value || 0.45);
  return { yaw: -Math.atan2(x, z) * 180 / Math.PI, pitch: -Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI };
}

function refocus(previous, target) {
  const shortestTurn = ((target.yaw - previous.yaw) % 360 + 540) % 360 - 180;
  return { yaw: previous.yaw + shortestTurn, pitch: target.pitch };
}

const controls = [
  { label: "Rotate left", glyph: "←", key: "ArrowLeft", yaw: -45, pitch: 0 },
  { label: "Rotate up", glyph: "↑", key: "ArrowUp", yaw: 0, pitch: -35 },
  { label: "Refocus sticker", glyph: "↺", key: "Home" },
  { label: "Rotate down", glyph: "↓", key: "ArrowDown", yaw: 0, pitch: 35 },
  { label: "Rotate right", glyph: "→", key: "ArrowRight", yaw: 45, pitch: 0 },
];

export default function TraceCube({ slotMap, highlight, orientation }) {
  const [view, setView] = useState(() => viewFor(highlight));
  const [dragging, setDragging] = useState(false);
  const drag = useRef(null);
  useEffect(() => {
    drag.current = null;
    setDragging(false);
    setView((previous) => refocus(previous, viewFor(highlight)));
  }, [highlight, slotMap]);

  const colors = faceColors(orientation);
  const occupant = (slot) => slotMap?.[slot] || slotMap?.[alternateCornerOrder(slot)] || slot;
  const marked = highlight && occupant(highlight);
  const description = marked
    ? `Marked sticker: ${colors[marked[0]]}. Other colors on its piece: ${Array.from(marked.slice(1), (face) => colors[face]).join(" and ")}. Top center: ${colors.U}. Front center: ${colors.F}.`
    : `Cube with ${colors.U} top and ${colors.F} front.`;
  function rotate(yaw, pitch) {
    setView((previous) => ({
      yaw: previous.yaw + yaw,
      pitch: Math.max(-80, Math.min(80, previous.pitch + pitch)),
    }));
  }
  function moveView({ key, yaw, pitch }) {
    if (key === "Home") setView((previous) => refocus(previous, viewFor(highlight)));
    else rotate(yaw, pitch);
  }
  function endDrag(event) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  }

  return (
    <div className="trace_cube">
      <div className="trace_cube_view" tabIndex={0} role="group" aria-label="Cube view" onKeyDown={(event) => {
        const control = controls.find((item) => item.key === event.key);
        if (control) { event.preventDefault(); moveView(control); }
      }} onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        // Keep the answer field and its mobile keyboard active while inspecting the cube.
        event.preventDefault();
        drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setDragging(true);
      }} onPointerMove={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        const { x, y } = drag.current;
        drag.current.x = event.clientX;
        drag.current.y = event.clientY;
        rotate((event.clientX - x) * 0.7, (y - event.clientY) * 0.7);
      }} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
        <div className="trace_cube_body" role="img" aria-label={description}
          data-dragging={dragging} style={{ transform: `rotateX(${view.pitch}deg) rotateY(${view.yaw}deg)` }}>
          {Object.entries(grids).map(([face, grid]) => (
            <div key={face} className={`trace_cube_face trace_cube_face_${face}`} aria-hidden="true">
              {grid.split(" ").map((slot) => (
                <span key={slot} className="trace_cube_sticker" data-slot={slot} data-color={colors[occupant(slot)[0]]}
                  data-marked={slot === highlight || alternateCornerOrder(slot) === highlight} />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="trace_cube_controls" role="group" aria-label="Rotate cube">
        {controls.map((control) => (
          <button type="button" key={control.key} aria-label={control.label} title={control.label} onClick={() => moveView(control)}>
            <span aria-hidden="true">{control.glyph}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
