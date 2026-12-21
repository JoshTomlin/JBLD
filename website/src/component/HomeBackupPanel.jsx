import React, { useState } from "react";
import { formatSydneyDateTime } from "../utils/sydneyTime";

export default function HomeBackupPanel({ paired, pinned, message, savedAt, busy, pair, send, disconnect }) {
  const [line, setLine] = useState("");
  const connect = (phone) => {
    setLine("");
    pair(line, phone);
  };
  return (
    <details className="home_backup" onToggle={(event) => { if (!event.currentTarget.open) setLine(""); }}>
      <summary>Homelab{paired ? " · Auto" : ""}</summary>
      {paired ? (
        <>
          {savedAt && <span>Last verified {formatSydneyDateTime(savedAt, { includeYear: true })}</span>}
          <button type="button" disabled={busy} onClick={send}>Back up now</button>
          <button type="button" disabled={busy} onClick={disconnect}>Disconnect</button>
        </>
      ) : (
        <>
          <input type="password" value={line} placeholder="Private pairing line" aria-label="Private pairing line"
            onChange={(event) => setLine(event.target.value)} autoComplete="off" spellCheck="false" />
          <button type="button" disabled={busy || !line.trim()} onClick={() => connect(true)}>Enable phone backups</button>
          {!pinned && <button type="button" disabled={busy || !line.trim()}
            onClick={() => connect(false)}>Use phone library only</button>}
        </>
      )}
      {pinned && <span>Phone library protected</span>}
      {message && <div role="status">{message}</div>}
    </details>
  );
}
