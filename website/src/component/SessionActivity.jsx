import React, { useMemo, useState } from "react";
import { historyView } from "../utils/historyView";
import { sessionActivity } from "../utils/sessionActivity";
import { isDnfValue, readMeasurement } from "../utils/solveAverages";
import { formatSydneyClock, formatSydneyDay } from "../utils/sydneyTime";
import Dialog from "./Dialog";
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

function Grouping({ gap, onGap }) {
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
// current session, including result edits and deletions.
function period({ day, start, end }) {
  return { day, start, end };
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

const orders = { newest: "Newest first", oldest: "Oldest first", fastest: "Fastest", slowest: "Slowest" };
const results = { all: "All results", solved: "Solved only", dnf: "DNFs only" };
const defaults = { order: "newest", result: "all" };

function Choices({ label, options, value, onChange }) {
  return (
    <fieldset>
      <legend>{label}</legend>
      {Object.entries(options).map(([key, text]) => (
        <label key={key}>
          <input type="radio" name={label} value={key} checked={value === key} onChange={() => onChange(key)} />
          <span>{text}</span>
        </label>
      ))}
    </fieldset>
  );
}

function HistoryFilter({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const { order, result } = value;
  const active = order !== defaults.order || result !== defaults.result;
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" className="icon_button history_filter_button" aria-label="Sort and filter history"
        title={orders[order] + " · " + results[result]} data-active={active}
        aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M3 6h18M6 12h12M10 18h4" />
        </svg>
      </button>
      {open && (
        <Dialog title="Sort and filter" className="history_filter_sheet" onClose={close}>
          <div className="history_filter_choices">
            <Choices label="Sort by" options={orders} value={order} onChange={order => onChange({ order, result })} />
            <Choices label="Result" options={results} value={result} onChange={result => onChange({ order, result })} />
          </div>
          <div className="history_filter_actions">
            <button type="button" disabled={!active} onClick={() => onChange(defaults)}>Reset</button>
            <button type="button" onClick={close}>Done</button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function historySections(groups, selected, { order, result }) {
  const periods = selected ? [selected] : groups;
  const sections = periods.map(group => {
    const source = order === "oldest" ? group.solves : historyView(group.solves).recent;
    const rows = result === "all" ? source : source.filter(solve => isDnfValue(solve.DNF) === (result === "dnf"));
    return { group, rows };
  });
  if (order === "fastest" || order === "slowest") {
    // Sort the whole visible interval, including timed DNFs. A zero or
    // missing legacy time belongs at the end in either direction.
    const rows = sections.flatMap(section => section.rows);
    rows.sort((left, right) => {
      const a = readMeasurement(left.time_solve);
      const b = readMeasurement(right.time_solve);
      if (!a || !b) return Number(!a) - Number(!b);
      return order === "fastest" ? a - b : b - a;
    });
    return [{ group: periods.length === 1 ? periods[0] : null, rows }];
  }
  if (order === "oldest") {
    sections.reverse();
    if (sections.length && !sections[0].group.day) sections.push(sections.shift());
  }
  return sections.filter(section => selected || section.rows.length);
}

export function ActivityHistory({ solves, gap, onGap, renderSolve, format, empty, title, totalLabel, filterable }) {
  const [focus, setFocus] = useState(null);
  const [filter, setFilter] = useState(defaults);
  const { groups, hasBreaks } = sessionActivity(solves, filterable ? 0 : gap);
  // Editing the first or last solve can shift either endpoint of a group.
  const selected = focus && groups.find(group => group.day === focus.day &&
    (!group.day || (group.end >= focus.start && group.start <= focus.end)));
  const visible = useMemo(() => historySections(groups, selected, filter), [groups, selected, filter]);
  const count = visible.reduce((total, section) => total + section.rows.length, 0);
  const singleDay = filterable && groups.length === 1 && groups[0].day;
  return (
    <section className="history_screen view_panel">
      <div>
        <div className="history_header">
          {title}
          <div className="history_tools">
            <div className="history_solve_count" aria-live="polite">
              {count < solves.length || filter.result !== "all" ? count + " of " : ""}{totalLabel}
            </div>
            {filterable && <HistoryFilter value={filter} onChange={setFilter} />}
          </div>
        </div>
      </div>
      <div className="history_list activity_history" key={[selected?.key, filter.order, filter.result].join("/")}>
        {!groups.length && <div className="empty_state_card"><div className="placeholder_text">{empty}</div></div>}
        {visible.map(({ group, rows }, index) => {
          if (!group) return rows.map(solve => renderSolve(solve, true));
          const { stats } = historyView(group.solves);
          const time = group.split || selected || singleDay ? clockRange(group) : "";
          return (
            <section className="activity_group" key={group.key} aria-label={[dayLabel(group), time].filter(Boolean).join(" ")}>
              <div className="activity_divider">
                {selected ? (
                  <>
                    <span>{dayLabel(group)} <small>{time}</small></span>
                    <button type="button" onClick={() => setFocus(null)}>{singleDay ? "Hide stats" : "All days"}</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="activity_focus" onClick={() => setFocus(period(group))}>
                      <span>{singleDay ? time : dayLabel(group)} {!singleDay && time && <small>{time}</small>}</span>
                      <small aria-label={stats.success + " successful"}>{stats.success}</small>
                    </button>
                    {!filterable && index === 0 && hasBreaks && <Grouping gap={gap} onGap={onGap} />}
                  </>
                )}
              </div>
              {selected && <PeriodStats group={group} format={format} />}
              {rows.map(solve => renderSolve(solve, false))}
            </section>
          );
        })}
        {!count && groups.length > 0 && (
          <div className="history_no_results">
            <span>No matching solves</span>
            <button type="button" onClick={() => setFilter(defaults)}>Reset filters</button>
          </div>
        )}
      </div>
    </section>
  );
}
