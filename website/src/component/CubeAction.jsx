import React, { useEffect, useState } from "react";

export default function CubeAction({ connected, connecting, timerActive, onConnect, onReset }) {
  const [reset, setReset] = useState(false);
  useEffect(() => {
    if (!reset) return;
    const timeout = setTimeout(() => setReset(false), 1100);
    return () => clearTimeout(timeout);
  }, [reset]);

  const label = connecting ? "Connecting cube" : connected ? "Reset cube" : "Connect cube";
  const handleClick = () => {
    if (connected) {
      onReset();
      setReset(true);
    } else {
      setReset(false);
      onConnect();
    }
  };

  return (
    <button type="button" className={`icon_button cube_action${connected ? " cube_connected" : ""}`}
      aria-label={label} aria-busy={connecting} disabled={connecting || timerActive}
      title={timerActive ? "Timer in progress" : connected ? "Reset cube to solved" : label}
      onClick={handleClick}>
      <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor"
        strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M19.5 10V6.75l-9-5-9 5v10.5l9 5 2.5-1.4M1.7 6.85l8.8 4.9 8.8-4.9M10.5 11.75v10.5" />
        {!connected ? (
          <path className="cube_bluetooth" d="M16.8 15.5 25.2 23 21 26.5v-14l4.2 3.5-8.4 7.5" />
        ) : reset ? (
          <path d="m16 19.5 3.2 3.2 6.8-7" />
        ) : (
          <path strokeWidth="1.6" d="M26 14v3.8h-3.8M26 17.8a5.25 5.25 0 0 0-9.3-1.9M16 24.5v-3.8h3.8M16 20.7a5.25 5.25 0 0 0 9.3 1.9" />
        )}
      </svg>
      <span className="visually-hidden" role="status">{connected && reset ? "Cube reset to solved" : ""}</span>
    </button>
  );
}
