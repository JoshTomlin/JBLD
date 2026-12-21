import React, { useState } from "react";
import { formatSydneyClock, formatSydneyDate, formatSydneyDateTime, timestampMillis } from "../utils/sydneyTime";
import Dialog from "./Dialog";
import "./SessionDirectory.css";

const sessionTags = (session) => Array.isArray(session.tags)
  ? session.tags.filter((tag) => typeof tag === "string" && tag.trim()) : [];

function SessionStart({ session }) {
  const first = session.solves?.[0];
  const start = timestampMillis(first?.recordingContext?.startedAt) ?? timestampMillis(first?.date)
    ?? timestampMillis(session.createdAt);
  if (start === null) return null;
  const date = formatSydneyDate(start);
  const datedName = session.name === date || session.name?.startsWith(date + " (");
  return (
    <time dateTime={new Date(start).toISOString()}>
      {datedName ? formatSydneyClock(start) : formatSydneyDateTime(start, { includeYear: true })}
    </time>
  );
}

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
        </label>
        <div>
          <label className="session_archive">
            <input type="checkbox" checked={archived} disabled={!canArchive}
              onChange={(event) => setArchived(event.target.checked)} />
            Archive session
          </label>
          {!canArchive && <small>Keep at least one session open.</small>}
        </div>
        <button type="submit" disabled={!name.trim()}>Save changes</button>
      </form>
    </Dialog>
  );
}

export default function SessionDirectory({
  sessions, activeId, getSummary, formatResult, onActivate, onEdit, onNew, minutes, onMinutes,
}) {
  const [editing, setEditing] = useState(null);
  const [tag, setTag] = useState("");
  const tags = [...new Set(sessions.flatMap(sessionTags))].sort((a, b) => a.localeCompare(b));
  const selected = tags.includes(tag) ? tag : "";
  const visible = selected ? sessions.filter((session) => sessionTags(session).includes(selected)) : sessions;
  const archived = visible.filter((session) => session.archived);
  const row = (session) => {
    const summary = getSummary(session);
    const count = Math.max(summary.count, Number(session.solveCount) || 0);
    const labels = sessionTags(session);
    const active = session.id === activeId;
    return (
      <div key={session.id} className="session_directory_row">
        <button type="button" className="session_choice" aria-current={active ? "true" : undefined}
          disabled={session.archived && !onEdit}
          onClick={() => session.archived ? onEdit(session.id, { archived: false }) : onActivate(session.id)}>
          <span>
            <span className="session_identity">
              <strong>{session.name}</strong>
              <SessionStart session={session} />
            </span>
            <small>{count} {count === 1 ? "solve" : "solves"}{summary.latest ? ` · Latest ${formatResult(summary.latest)}` : ""}</small>
            {labels.length > 0 && <small className="session_tags">{labels.join(" · ")}</small>}
          </span>
          {(session.archived || active) && <span className="session_choice_status">{session.archived ? (onEdit ? "Unarchive" : "Archived") : "Active"}</span>}
        </button>
        {onEdit && <button type="button" className="session_edit" aria-label={`Edit session ${session.name}`}
          aria-haspopup="dialog" onClick={() => setEditing(session)}>Edit</button>}
      </div>
    );
  };
  return (
    <section className="session_directory">
      <div className="session_picker_actions">
        <button className="session_new" type="button" onClick={() => onNew()}>
          <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M10 3v14M3 10h14" />
          </svg>
          New session
        </button>
        {tags.length > 0 && (
          <select className="session_tag_filter" aria-label="Filter sessions by tag" value={selected}
            onChange={(event) => setTag(event.target.value)}>
            <option value="">All tags</option>
            {tags.map((value) => <option key={value}>{value}</option>)}
          </select>
        )}
      </div>
      <label className="session_interval">
        New session after
        <select value={minutes} onChange={(event) => onMinutes(Number(event.target.value))}>
          <option value={30}>30 minutes</option>
          <option value={60}>1 hour</option>
          <option value={120}>2 hours</option>
          <option value={0}>Off</option>
        </select>
      </label>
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
