import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Move } from "cubing/alg";
import { KPuzzle } from "cubing/kpuzzle";
import { experimentalCube3x3x3KPuzzle } from "cubing/puzzles";
import { directions, faceColors } from "../utils/cubeGeometry";
import { buildSlotStickerMapFromState, reidCornerOrder, reidEdgeOrder } from "../utils/solveRecommender";
import "./ReplayCube.css";

const centers = ["U", "L", "F", "R", "B", "D"]; // Center orbit order in cubing's 3×3 definition.
const colors = faceColors("white-green");
const faces = Object.keys(directions);
const homeView = { pitch: -24, yaw: -34 };

const cubies = [...reidCornerOrder, ...reidEdgeOrder, ...centers].map((piece) => {
  const coordinates = [0, 0, 0];
  const slots = {};
  for (let i = 0; i < piece.length; i += 1) {
    const face = piece[i];
    slots[face] = piece.slice(i) + piece.slice(0, i);
    directions[face].forEach((n, axis) => { coordinates[axis] += n; });
  }
  const [x, y, z] = coordinates;
  const distance = (n) => `calc(var(--replay-unit) * ${n})`;
  return { piece, slots, coordinates, transform: `translate3d(${distance(x)}, ${distance(-y)}, ${distance(z)})` };
});

function buildFrames(scramble, moves) {
  const cube = new KPuzzle(experimentalCube3x3x3KPuzzle);
  const setup = Array.isArray(scramble) ? scramble : (scramble || "").trim().split(/\s+/);
  function applyTurn(token) {
    const move = new Move(token);
    if (move.family === "b" || move.family === "Bw") {
      // cubing 0.20.2 defines both back-wide aliases incorrectly. B and S' rotate the two back layers.
      cube.applyMove(new Move("B", move.amount));
      cube.applyMove(new Move("S", -move.amount));
    } else {
      cube.applyMove(move);
    }
  }
  try {
    setup.filter(Boolean).forEach(applyTurn);
    const frames = [cube.state];
    for (const move of moves) {
      applyTurn(move);
      frames.push(cube.state);
    }
    return frames;
  } catch {
    return null;
  }
}

// CSS y points down. Angles here turn clockwise as viewed from the named face.
const turns = {
  R: [0, 1, 90], L: [0, -1, -90], M: [0, 0, -90], x: [0, 1, 90],
  U: [1, 1, -90], D: [1, -1, 90], E: [1, 0, 90], y: [1, 1, -90],
  F: [2, 1, 90], B: [2, -1, -90], S: [2, 0, 90], z: [2, 1, 90],
};
function movingLayer(token) {
  const match = /^([URFDLB](?:w|v)?|[urfdlbMESxyz])(\d*)('?)$/.exec(token);
  if (!match) return null;
  const [, family, amount, prime] = match;
  const base = family[0];
  const [axis, layer, angle] = turns[base] || turns[base.toUpperCase()];
  const whole = /[xyzv]/.test(family);
  const wide = !whole && (family.endsWith("w") || base !== base.toUpperCase());
  return {
    axis, angle: angle * Number(amount || 1) * (prime ? -1 : 1),
    includes: ({ coordinates }) => whole || coordinates[axis] === layer || (wide && coordinates[axis] === 0),
  };
}

export default function ReplayCube({ scramble, moves, position, animate = true, transitionMs = 180 }) {
  const frames = useMemo(() => buildFrames(scramble, moves), [scramble, moves]);
  const index = Math.max(0, Math.min(position, moves.length));
  const stickers = useMemo(() => {
    if (!frames) return null;
    const state = frames[index];
    const map = buildSlotStickerMapFromState(state);
    centers.forEach((face, i) => { map[face] = centers[state.CENTERS.permutation[i]]; });
    return map;
  }, [frames, index]);
  const model = useRef(null);
  const previous = useRef(null);
  const drag = useRef(null);
  const [view, setView] = useState(homeView);

  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { frames, index };
    const delta = last && index - last.index;
    if (!model.current || !animate || !transitionMs || frames !== last?.frames || Math.abs(delta) !== 1 ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const turn = movingLayer(moves[Math.min(last.index, index)]);
    if (!turn) return;
    // The stickers already show the destination. Start the moving layer one turn back.
    const from = `rotate${"XYZ"[turn.axis]}(${-turn.angle * delta}deg)`;
    const animations = [];
    for (let i = 0; i < cubies.length; i += 1) {
      const pivot = model.current.children[i];
      if (turn.includes(cubies[i]) && pivot.animate) {
        animations.push(pivot.animate([{ transform: from }, { transform: "none" }], {
          duration: transitionMs, easing: "ease-in-out",
        }));
      }
    }
    return () => animations.forEach((animation) => animation.cancel());
  }, [animate, frames, index, moves, transitionMs]);

  function rotate(dx, dy) {
    setView((last) => ({ yaw: last.yaw + dx, pitch: Math.max(-88, Math.min(88, last.pitch + dy)) }));
  }
  function finishDrag(event) {
    if (drag.current?.id === event.pointerId) drag.current = null;
  }

  if (!stickers) return <p role="status">Cube unavailable for this notation.</p>;
  return (
    <div className="replay_cube" role="group" aria-label="Rotate replay cube" tabIndex={0}
      onKeyDown={(event) => {
        const arrows = { ArrowLeft: [-30, 0], ArrowRight: [30, 0], ArrowUp: [0, -25], ArrowDown: [0, 25] };
        if (!arrows[event.key] && event.key !== "Home") return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Home") setView(homeView);
        else rotate(...arrows[event.key]);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (drag.current?.id !== event.pointerId) return;
        rotate((event.clientX - drag.current.x) * 0.65, (drag.current.y - event.clientY) * 0.65);
        drag.current.x = event.clientX;
        drag.current.y = event.clientY;
      }}
      onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag}>
      <div className="replay_cube_model" ref={model} data-position={index}
        role="img" aria-label={`Replay cube after ${index} of ${moves.length} moves. ${colors[stickers.U]} top center, ${colors[stickers.F]} front center.`}
        style={{ transform: `rotateX(${view.pitch}deg) rotateY(${view.yaw}deg)` }}>
        {cubies.map(({ piece, slots, transform }) => (
          <div className="replay_cube_pivot" key={piece} aria-hidden="true">
            <div className="replay_cubie" style={{ transform }}>
              {faces.map((face) => (
                <div key={face} className={`replay_cubie_side replay_cubie_${face}`}>
                  {slots[face] && <span data-face={face} data-slot={slots[face]} data-color={colors[stickers[slots[face]][0]]} />}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
