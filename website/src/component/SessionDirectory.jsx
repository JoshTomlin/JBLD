import React, { useState } from "react";
import Dialog from "./Dialog";
import "./SessionDirectory.css";

const sessionTags = (session) => Array.isArray(session.tags)
  ? session.tags.filter((tag) => typeof tag === "string" && tag.trim()) : [];

function EditSession({ session, canArchive, onSave, onClose }) {
  const [name, setName] = useState(session.name);
  const [tags, setTags] = useState(sessionTags(session).join(", "));
  const [archived, setArchived] = useState(Boolean(session.archived));
  const save = (event) => {
    event.preventDefault();
    if (!name.trim()) return;
    const values = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
    const unique = new Map(values.map((tag) => [tag.toLowerCase(), tag]));
    onSave(session.id, { name: name.trim(), tags: [...unique.values()], archived });
    onClose();
  };
  return (
    <Dialog title="Edit session" onClose={onClose}>
      <form className="session_form" onSubmit={save}>
        <label>Session name
          <input value={name} required onChange={(event) => setName(event.target.value)} />
        </label>
        <label>Tags
          <input value={tags} placeholder="Competition, accuracy" onChange={(event) => setTags(event.target.value)} />
          <small>Separate tags with commas.</small>
        </label>
        <div>
          <label className="session_archive">
            <input type="checkbox" checked={archived} disabled={!canArchive}
              onChange={(event) => setArchived(event.target.checked)} />
            Archive session
          </label>
          <small>{canArchive ? "Archived sessions keep their solves and can be restored here."
            : "Create another session before archiving your last one."}</small>
        </div>
        <button type="submit" disabled={!name.trim()}>Save changes</button>
      </form>
    </Dialog>
  );
}

export default function SessionDirectory({ sessions, activeId, getSummary, formatResult, onActivate, onEdit }) {
  const [editing, setEditing] = useState(null);
  const [tag, setTag] = useState("");
  const tags = [...new Set(sessions.flatMap(sessionTags))].sort((a, b) => a.localeCompare(b));
  const selected = tags.includes(tag) ? tag : "";
  const visible = selected ? sessions.filter((session) => sessionTags(session).includes(selected)) : sessions;
  const archived = visible.filter((session) => session.archived);
  const row = (session) => {
    const summary = getSummary(session);
    const active = session.id === activeId;
    return (
      <div key={session.id} className="session_directory_row">
        <button type="button" className="session_choice" aria-current={active ? "true" : undefined}
          onClick={() => session.archived ? onEdit(session.id, { archived: false }) : onActivate(session.id)}>
          <span>
            <strong>{session.name}</strong>
            <small>{summary.count} {summary.count === 1 ? "solve" : "solves"}{summary.latest ? ` · Latest ${formatResult(summary.latest)}` : ""}</small>
            {sessionTags(session).length > 0 && <small className="session_tags">{sessionTags(session).join(" · ")}</small>}
          </span>
          <span className="session_choice_status">{session.archived ? "Unarchive" : active ? "Active" : "Switch"}</span>
        </button>
        <button type="button" className="session_edit" aria-label={`Edit session ${session.name}`}
          onClick={() => setEditing(session)}>Edit</button>
      </div>
    );
  };
  return (
    <section className="session_directory">
      <div className="chart_card_header">
        <h3 className="secondary_subtitle">Saved sessions</h3>
        <span className="section_meta">{selected ? `${visible.length} of ${sessions.length}` : `${sessions.length} total`}</span>
      </div>
      {tags.length > 0 && (
        <select className="session_tag_filter" aria-label="Filter sessions by tag" value={selected}
          onChange={(event) => setTag(event.target.value)}>
          <option value="">All tags</option>
          {tags.map((value) => <option key={value}>{value}</option>)}
        </select>
      )}
      {visible.filter((session) => !session.archived).map(row)}
      {archived.length > 0 && (
        <details className="session_archives">
          <summary>Archived ({archived.length})</summary>
          {archived.map(row)}
        </details>
      )}
      {!sessions.length && <p className="secondary_caption">No sessions</p>}
      {editing && <EditSession session={editing} onSave={onEdit} onClose={() => setEditing(null)}
        canArchive={editing.archived || sessions.some((session) => !session.archived && session.id !== editing.id)} />}
    </section>
  );
}

export function MoveSolveDialog({ candidate, sessions, onMove, onClose }) {
  const destinations = sessions.filter((session) => session.id !== candidate.from);
  const [to, setTo] = useState("");
  return (
    <Dialog title="Move solve" onClose={onClose}>
      <form className="session_form" onSubmit={(event) => {
        event.preventDefault();
        const target = destinations.find((session) => String(session.id) === to);
        if (target) onMove(candidate.solveId, candidate.from, target.id);
      }}>
        <p>{candidate.label} · {candidate.date}</p>
        <label>Destination session
          <select required value={to} onChange={(event) => setTo(event.target.value)}>
            <option disabled value="">Choose session</option>
            {destinations.map((session) => (
              <option key={session.id} value={session.id}>{session.name} ({session.solves.length})</option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={!to}>Move solve</button>
      </form>
    </Dialog>
  );
}
