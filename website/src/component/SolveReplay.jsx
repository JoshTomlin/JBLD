import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildSolveReplay } from "../utils/solveReplay";
import Dialog from "./Dialog";
import ReplayCube from "./ReplayCube";
import "./SolveReplay.css";

const STEP_MS = 480;
const TURN_MS = 280;
const phaseNames = { edge: "Edges", corner: "Corners", parity: "Parity", flip: "Flips", twist: "Twists" };
const timing = (seconds) => Number.isFinite(seconds) ? seconds.toFixed(1) : "—";

function StepButton({ direction, comm, disabled, onClick }) {
  const previous = direction === "previous";
  const label = `${previous ? "Previous" : "Next"} ${comm ? "comm" : "move"}`;
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <g transform={previous ? "translate(24 0) scale(-1 1)" : undefined}>
          <path d={comm ? "M6 6l7 6-7 6" : "m9 6 7 6-7 6"} />
          {comm && <path d="M17 5v14" />}
        </g>
      </svg>
    </button>
  );
}

export function SolveReplay({ timeline, onClose, title = "Replay", initialPosition = 0 }) {
  const { scramble, moves, segments } = timeline;
  const total = moves.length;
  const [position, setPosition] = useState(() => Math.max(0, Math.min(total, initialPosition)));
  const [animate, setAnimate] = useState(false);
  const [playing, setPlaying] = useState(false);
  const listRef = useRef(null);
  const rowRef = useRef(null);
  const tokenRef = useRef(null);
  const finished = position === total;
  const currentIndex = finished ? segments.length - 1 : segments.findIndex((segment) => position < segment.end);
  const active = segments[currentIndex];
  const showTimes = segments.some((segment) => Number.isFinite(segment.recogDuration) || Number.isFinite(segment.execDuration));

  function seek(next, turn = false) {
    setPlaying(false);
    setAnimate(turn);
    setPosition(next);
  }

  function togglePlayback() {
    if (finished) seek(0);
    setPlaying(!playing);
  }

  useEffect(() => {
    if (!playing || finished) return;
    const tick = window.setTimeout(() => {
      setAnimate(true);
      setPosition(position + 1);
      if (position + 1 === total) setPlaying(false);
    }, STEP_MS);
    return () => window.clearTimeout(tick);
  }, [playing, finished, position, total]);

  useLayoutEffect(() => {
    const list = listRef.current;
    const row = rowRef.current;
    if (!row || !list) return;
    const viewport = list.getBoundingClientRect();
    const headingHeight = list.querySelector(".replay_phase")?.offsetHeight || 0;
    const visibleTop = viewport.top + headingHeight;
    const available = list.clientHeight - headingHeight;
    const target = row.offsetHeight > available && tokenRef.current ? tokenRef.current : row;
    const bounds = target.getBoundingClientRect();
    if (bounds.top < visibleTop || bounds.bottom > viewport.bottom) {
      // Leave upcoming turns visible without scrolling the underlying solve details.
      list.scrollTop += bounds.top - visibleTop - Math.max(0, (available - bounds.height) / 3);
    }
  }, [position]);

  const previousComm = active && position > active.start ? active.start : segments[currentIndex - 1]?.start || 0;
  const nextComm = segments[currentIndex + 1]?.start ?? total;

  return (
    <Dialog title={title} className="solve_replay" onClose={onClose}>
      <div className="replay_stage">
        <ReplayCube scramble={scramble} moves={moves} position={position} animate={animate} transitionMs={TURN_MS} />
      </div>
      <div className="replay_transport">
        <div className="replay_readout">
          <span className="replay_position">Move <strong>{position}</strong> / {total}</span>
          <span>{finished ? "End" : <>Next <strong>{moves[position]}</strong></>}</span>
        </div>
        <input type="range" className="replay_slider" aria-label="Move position"
          aria-valuetext={`${position} of ${total} moves`} min={0} max={total} step={1}
          value={position} onChange={(event) => seek(Number(event.target.value))} />
        <div className="replay_controls" role="group" aria-label="Playback controls">
          <StepButton direction="previous" comm disabled={position === 0} onClick={() => seek(previousComm)} />
          <StepButton direction="previous" disabled={position === 0} onClick={() => seek(position - 1, true)} />
          <button type="button" className="replay_play" aria-label={playing ? "Pause" : "Play"}
            title={playing ? "Pause" : "Play"} onClick={togglePlayback}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={playing ? "M6 4h4v16H6zm8 0h4v16h-4z" : "M7 4.5v15l12-7.5z"} />
            </svg>
          </button>
          <StepButton direction="next" disabled={finished} onClick={() => seek(position + 1, true)} />
          <StepButton direction="next" comm disabled={finished} onClick={() => seek(nextComm)} />
        </div>
      </div>
      <div className={`replay_comm_list${showTimes ? " replay_has_times" : ""}`} ref={listRef} role="region" aria-label="Recorded comms">
        {segments.map((segment, index) => {
          const selected = index === currentIndex;
          const phase = phaseNames[segment.phase] || "Moves";
          const previousPhase = index > 0 && (phaseNames[segments[index - 1].phase] || "Moves");
          return (
            <React.Fragment key={segment.start}>
              {phase !== previousPhase && (
                <div className="replay_phase">
                  <h3>{phase}</h3>
                  {showTimes && <><span>Recog</span><span>Exec</span></>}
                </div>
              )}
              <button type="button" className="replay_comm_row" ref={selected ? rowRef : undefined}
                aria-current={selected ? "step" : undefined} aria-label={`${segment.label}, moves ${segment.start + 1} to ${segment.end}`}
                aria-describedby={`replay-moves-${index}`}
                onClick={() => seek(segment.start)}>
                <strong className="replay_comm_label">{segment.label}</strong>
                <span className="replay_moves" id={`replay-moves-${index}`}>
                  {moves.slice(segment.start, segment.end).map((move, offset) => {
                    const at = segment.start + offset;
                    const cursor = at === position;
                    return <React.Fragment key={at}><span className={cursor ? "replay_next_move" : undefined}
                      ref={cursor || (finished && at === total - 1) ? tokenRef : undefined}>{move}</span>{" "}</React.Fragment>;
                  })}
                </span>
                {showTimes && <><span className="replay_time">{timing(segment.recogDuration)}</span>
                  <span className="replay_time">{timing(segment.execDuration)}</span></>}
              </button>
            </React.Fragment>
          );
        })}
      </div>
    </Dialog>
  );
}

export default function SolveReplayAction({ solve, rows, orientation, loading }) {
  const replay = useMemo(() => buildSolveReplay(solve, { rows, orientation }), [solve, rows, orientation]);
  const [openReplay, setOpenReplay] = useState(null);
  return (
    <>
      <button type="button" className="icon_button" aria-label="Replay" aria-haspopup="dialog"
        disabled={loading || !replay} title={replay ? "Replay solve" : "No replay available for this solve"}
        onClick={() => setOpenReplay(replay)}>
        <svg viewBox="0.5 0.5 23 23" aria-hidden="true">
          <circle cx="12" cy="12" r="9.25" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M10 8.5 15.5 12 10 15.5Z" fill="currentColor" stroke="currentColor" strokeLinejoin="round" />
        </svg>
      </button>
      {openReplay && <SolveReplay timeline={openReplay} onClose={() => setOpenReplay(null)} />}
    </>
  );
}
