import React, { useState } from "react";
import { historyView } from "../utils/historyView";
import { sessionActivity } from "../utils/sessionActivity";
import { formatSydneyClock, formatSydneyDay } from "../utils/sydneyTime";
import "./SessionActivity.css";

function dayLabel(group) {
  return group.day ? formatSydneyDay(group.start) : "Undated";
}

function clockRange({ day, start, end }) {
  if (!day) return "";
  const first = formatSydneyClock(start);
  const last = formatSydneyClock(end);
  return first === last ? first : first + "–" + last;
}

function Grouping({ available, gap, onGap }) {
  if (!available) return <span>By day</span>;
  return (
    <select className="activity_grouping" value={gap} onChange={event => onGap(Number(event.target.value))}
      aria-label="Group by day or split after a break">
      <option value="0">By day</option>
      <option value="30">30 min gap</option>
      <option value="60">1 h gap</option>
      <option value="120">2 h gap</option>
    </select>
  );
}

// Store only the time range. Solves and statistics always come from the
// current session, including result edits, moves and undo.
function period({ day, start, end }) {
  return { day, start, end };
}

export function ActivitySummary({ solves, gap, onGap, onOpen, format }) {
  const [expanded, setExpanded] = useState(false);
  const { groups, hasBreaks } = sessionActivity(solves, gap);
  if (!groups.length) return null;
  const shown = expanded ? groups : groups.slice(0, 4);
  return (
    <section className="session_activity" aria-label="Session activity">
      <div className="activity_columns activity_header">
        <Grouping available={hasBreaks} gap={gap} onGap={onGap} />
        <span>Success</span><span>Best</span>
      </div>
      {shown.map(group => {
        const { stats, best } = historyView(group.solves);
        const time = clockRange(group);
        return (
          <button key={group.key} type="button" className="activity_columns activity_period"
            onClick={() => onOpen(period(group))}>
            <span>{dayLabel(group)}{time && <small>{time}</small>}</span>
            <span>{stats.success}</span>
            <span>{format(best, "—")}</span>
          </button>
        );
      })}
      {groups.length > 4 && (
        <button className="activity_expand" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show fewer" : "Show all (" + groups.length + ")"}
        </button>
      )}
    </section>
  );
}

function PeriodStats({ group, format }) {
  const { stats, best } = historyView(group.solves);
  return (
    <dl className="session_measures activity_stats">
      <div><dt>Success</dt><dd>{stats.success}</dd></div>
      <div><dt>Best</dt><dd>{format(best, "—")}</dd></div>
      <div><dt>Memo avg</dt><dd>{format(stats.memo, "—")}</dd></div>
      <div><dt>Exec avg</dt><dd>{format(stats.exe, "—")}</dd></div>
    </dl>
  );
}

export function ActivityHistory({ solves, gap, onGap, renderSolve, format, initialPeriod, empty, title, totalLabel, children }) {
  const [focus, setFocus] = useState(initialPeriod);
  const { groups, hasBreaks } = sessionActivity(solves, gap);
  // Moving the first or last solve can shift either endpoint of a group.
  const selected = focus && groups.find(group => group.day === focus.day &&
    (!group.day || (group.end >= focus.start && group.start <= focus.end)));
  const visible = selected ? [selected] : groups;
  return (
    <section className="history_screen view_panel">
      <div>
        <div className="history_header">
          {title}
          <div className="history_solve_count">
            {selected && selected.solves.length < solves.length ? selected.solves.length + " of " : ""}{totalLabel}
          </div>
        </div>
        {children}
      </div>
      <div className="history_list activity_history" key={selected?.key || "all"}>
        {!groups.length && <div className="empty_state_card"><div className="placeholder_text">{empty}</div></div>}
        {visible.map((group, index) => {
          const { recent, stats } = historyView(group.solves);
          const time = group.split || selected ? clockRange(group) : "";
          return (
            <section className="activity_group" key={group.key} aria-label={[dayLabel(group), time].filter(Boolean).join(" ")}>
              <div className="activity_divider">
                {selected ? (
                  <>
                    <span>{dayLabel(group)} <small>{time}</small></span>
                    <button type="button" onClick={() => setFocus(null)}>All days</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="activity_focus" onClick={() => setFocus(period(group))}>
                      <span>{dayLabel(group)} {time && <small>{time}</small>}</span>
                      <small aria-label={stats.success + " successful"}>{stats.success}</small>
                    </button>
                    {index === 0 && hasBreaks && <Grouping available gap={gap} onGap={onGap} />}
                  </>
                )}
              </div>
              {selected && <PeriodStats group={group} format={format} />}
              {recent.map(renderSolve)}
            </section>
          );
        })}
      </div>
    </section>
  );
}
