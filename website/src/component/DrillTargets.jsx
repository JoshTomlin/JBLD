import React, { useState } from "react";
import Dialog from "./Dialog";
import "./DrillTargets.css";

function selectionLabel(groups, selected) {
  if (!selected.size) return "Any";
  const wholePiece = groups.find(({ stickers }) =>
    stickers.length === selected.size && stickers.every(({ id }) => selected.has(id))
  );
  const letters = groups.flatMap(({ stickers }) =>
    stickers.filter(({ id }) => selected.has(id)).map(({ letter }) => letter)
  );
  if (wholePiece) return `${wholePiece.piece} · ${letters.join("/")}`;
  return letters.length <= 3 ? letters.join("/") : `${letters.length} stickers`;
}

export default function DrillTargets({ groups, selectedStickers, includeInverses, onChange, caseCount }) {
  const [open, setOpen] = useState(false);
  const selected = new Set(selectedStickers);
  const summary = selectionLabel(groups, selected);

  function toggleStickers(ids) {
    const remove = ids.every((id) => selected.has(id));
    const next = new Set(selected);
    ids.forEach((id) => {
      if (remove) next.delete(id);
      else next.add(id);
    });
    onChange({ selectedStickers: [...next], includeInverses: next.size > 0 && includeInverses });
  }

  return (
    <div className="drill_targets">
      <button type="button" className="drill_targets_trigger" aria-haspopup="dialog"
        aria-expanded={open} onClick={() => setOpen(true)}>
        <span>First target</span>
        <strong>{summary}{includeInverses && selected.size > 0 ? " + inverses" : ""}</strong>
      </button>
      {open && (
        <Dialog title="First target" className="drill_targets_dialog" onClose={() => setOpen(false)}>
          <div className="drill_targets_rows">
            {groups.map(({ piece, stickers }) => {
              const ids = stickers.map(({ id }) => id);
              const all = ids.every((id) => selected.has(id));
              const partial = !all && ids.some((id) => selected.has(id));
              return (
                <div key={piece} className="drill_targets_row" role="group" aria-label={piece}>
                  <button type="button" className="drill_targets_piece" aria-label={`Piece ${piece}`}
                    aria-pressed={partial ? "mixed" : all} onClick={() => toggleStickers(ids)}>
                    {piece}
                  </button>
                  {stickers.map(({ id, letter }) => (
                    <button type="button" className="drill_targets_sticker" key={id}
                      aria-label={`Sticker ${letter} (${id})`} aria-pressed={selected.has(id)}
                      onClick={() => toggleStickers([id])}>{letter}</button>
                  ))}
                </div>
              );
            })}
          </div>
          <div className="drill_targets_actions">
            <label>
              <input type="checkbox" checked={includeInverses} disabled={!selected.size}
                onChange={(event) => onChange({ selectedStickers, includeInverses: event.target.checked })} />
              Include inverses
            </label>
            <button type="button" disabled={!selected.size}
              onClick={() => onChange({ selectedStickers: [], includeInverses: false })}>Clear</button>
            {Number.isFinite(caseCount) && (
              <span role="status">{caseCount} {caseCount === 1 ? "case" : "cases"}</span>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}
