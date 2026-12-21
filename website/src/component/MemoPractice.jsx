import React, { useEffect, useMemo, useRef, useState } from "react";
import { buildMemoDeck, memoKey, nextMemoCard, rateMemoCard, readMemoReviews, writeMemoReviews } from "../utils/memoDrill";
import { getDrillTargetGroups } from "../utils/drillTargets";
import { createTraceRound, getTracePairs } from "../utils/traceTrainer";
import { LetterPad, useLetterKeys, useLetterRejection } from "./TracePractice";
import MemoTracePrompt from "./MemoTracePrompt";
import "./MemoPractice.css";

const phaseName = { edge: "Edges", corner: "Corners" };
const exerciseName = { mixed: "Mixed recall", forward: "Pair → word", reverse: "Word → pair", trace: "Trace → word" };
const ratings = [["missed", "Missed"], ["hesitated", "Hesitated"], ["instant", "Instant"]];

function ReverseAnswer({ card, settings, onAnswer }) {
  const root = useRef(null);
  const [first, setFirst] = useState("");
  const [rejection, rejectLetter] = useLetterRejection();
  const letters = useMemo(() => getDrillTargetGroups(card.phase, settings, { includeBuffer: true })
    .flatMap((g) => g.stickers.map((s) => s.letter)), [card.phase, settings]);

  function accepts(pair) {
    return card.mappings.some((mapping) => mapping.pair === memoKey(pair));
  }

  function enter(letter) {
    if (!letters.some((token) => memoKey(token) === memoKey(letter))) {
      rejectLetter(letter);
      return;
    }
    if (first) {
      if (accepts(first + letter)) onAnswer("Correct");
      else rejectLetter(letter);
    } else if (letters.some((second) => accepts(letter + second))) {
      setFirst(letter);
      rejectLetter(null);
    } else {
      rejectLetter(letter);
    }
  }

  function paste(value) {
    if (accepts(value)) onAnswer("Correct");
    else enter(value.trim());
  }

  const [typed, clearTyped] = useLetterKeys({ letters, containerRef: root, onLetter: enter, onPasteAnswer: paste });
  return (
    <div className="memo_pair_answer" ref={root}>
      <div className="memo_response">
        <span aria-label="Your pair" aria-live="polite">{[first || "＿", typed || "＿"].join(" ")}</span>
        {rejection && <span className="trace_missed" role="status">Try again
          <span className="trace_feedback_detail"> {rejection.letter}, attempt {rejection.attempt}.</span>
        </span>}
        {first && <button type="button" aria-label="Undo first letter" onClick={() => {
          setFirst(""); rejectLetter(null); clearTyped();
        }}>Undo</button>}
      </div>
      <LetterPad letters={letters} rejection={rejection} onLetter={(letter) => { clearTyped(); enter(letter); }} />
    </div>
  );
}

function MemoCard({ card, entries, settings, onRate, onSaveWord, onReplace }) {
  const [traceDone, setTraceDone] = useState(false);
  const [answer, setAnswer] = useState("");
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [round] = useState(() => card.direction === "trace"
    ? createTraceRound({ mode: "pair", pieceType: card.phase, settings, targetStickers: card.stickers }) : null);
  const reverse = card.direction === "reverse";
  const first = card.mappings[0];
  const conflicts = useMemo(() => {
    if (!answer) return [];
    const messages = new Set();
    for (const { pair, word } of card.mappings) {
      for (const entry of entries) {
        if (!phaseName[entry.piece_type] || !entry.memo_word?.trim()) continue;
        const code = memoKey(entry.case_code);
        if (code === pair && entry.piece_type !== card.phase && memoKey(entry.memo_word) !== memoKey(word)) {
          messages.add(`${phaseName[entry.piece_type]} use “${entry.memo_word}” for ${pair}.`);
        }
        if (code !== pair && memoKey(entry.memo_word) === memoKey(word)) {
          messages.add(`“${word}” also maps to ${code} (${phaseName[entry.piece_type].toLowerCase()}).`);
        }
      }
    }
    return Array.from(messages);
  }, [answer, card, entries]);

  async function save(event) {
    event.preventDefault();
    if (saving || !draft.trim()) return;
    setSaving(true);
    setError("");
    try {
      const saved = await onSaveWord(editing.entry, draft.trim());
      onReplace(saved);
      setEditing(null);
    } catch (err) {
      setError(err.message || "Couldn’t save this word.");
    } finally {
      setSaving(false);
    }
  }

  if (round && !traceDone) {
    return <MemoTracePrompt round={round} settings={settings} onComplete={() => setTraceDone(true)} />;
  }
  return (
    <div className="memo_card">
      <div className="memo_caption">{phaseName[card.phase]} · {exerciseName[card.direction]}</div>
      <h2 className="memo_cue">{card.cue}</h2>
      {answer ? (
        <React.Fragment>
          <div className="memo_answer" aria-live="polite">
            {answer !== "shown" && <span className="memo_outcome">{answer}</span>}
            <strong>{reverse ? card.mappings.map((m) => m.pair).join(" / ") : first.word}</strong>
          </div>
          {editing ? (
            <form className="memo_edit" onSubmit={save}>
              <label>Word for {editing.pair}<input autoFocus value={draft} disabled={saving}
                onChange={(e) => setDraft(e.target.value)} /></label>
              <div><button type="button" disabled={saving} onClick={() => setEditing(null)}>Cancel</button>
                <button type="submit" disabled={saving || !draft.trim()}>Save word</button></div>
              {error && <p role="alert">{error}</p>}
            </form>
          ) : (
            <React.Fragment>
              <div className="memo_ratings" role="group" aria-label="Rate recall">
                {ratings.map(([id, label]) => <button type="button" key={id} onClick={() => onRate(id)}>{label}</button>)}
              </div>
              {card.mappings.map((mapping) => <button className="memo_link" type="button" key={mapping.entry.id}
                onClick={() => { setEditing(mapping); setDraft(mapping.word); setError(""); }}>
                {card.mappings.length > 1 ? `Edit word for ${mapping.pair}` : "Edit word"}
              </button>)}
              {conflicts.length === 1 && <p className="memo_conflicts">{conflicts[0]}</p>}
              {conflicts.length > 1 && <details className="memo_conflicts">
                <summary>Word conflicts ({conflicts.length})</summary>
                {conflicts.map((msg) => <p key={msg}>{msg}</p>)}
              </details>}
            </React.Fragment>
          )}
        </React.Fragment>
      ) : (
        <React.Fragment>
          {reverse && <ReverseAnswer card={card} settings={settings} onAnswer={setAnswer} />}
          <button type="button" className={reverse ? "memo_link" : "memo_reveal"} onClick={() => setAnswer("shown")}>
            Show {reverse ? "pair" : "word"}
          </button>
        </React.Fragment>
      )}
    </div>
  );
}

function MemoSession({ entries, settings, pieceType, exercise, onSaveWord, onReviewsSaved, onReplace, focus }) {
  const cards = useMemo(() => {
    const pairs = exercise === "trace"
      ? { edge: getTracePairs("edge", settings), corner: getTracePairs("corner", settings) } : {};
    const deck = buildMemoDeck(entries, pieceType, exercise, pairs);
    // Keep all valid answers and the existing review key for shared reverse cues.
    return focus ? deck.filter((c) => c.mappings.some((m) => m.entry.id === focus.id)) : deck;
  }, [entries, settings, pieceType, exercise, focus]);
  const [reviews, setReviews] = useState(readMemoReviews);
  const [retries, setRetries] = useState({});
  const [turn, setTurn] = useState(0);
  const [extra, setExtra] = useState(false);
  const [writeFailed, setWriteFailed] = useState(false);
  const [selected, setSelected] = useState(() => focus ? cards[0] : nextMemoCard(cards, reviews, {}, 0));
  const card = selected && cards.find((candidate) => candidate.direction === selected.direction &&
    candidate.mappings.some((m) => m.entry.id === selected.mappings[0].entry.id));

  function replaceWord(saved) {
    // Pin the edited row, even when renaming it splits a shared reverse prompt.
    setSelected({ direction: card.direction, mappings: [{ entry: saved }] });
    onReplace(saved);
  }

  function rate(rating) {
    const latest = { ...reviews, ...readMemoReviews() };
    const updated = { ...latest, [card.key]: rateMemoCard(latest[card.key], rating) };
    setReviews(updated);
    const saved = writeMemoReviews(updated);
    setWriteFailed(!saved);
    if (saved) onReviewsSaved?.();
    const pending = { ...retries };
    if (rating === "instant") delete pending[card.key];
    else pending[card.key] = turn + (rating === "missed" ? 3 : 5);
    setRetries(pending);
    setTurn(turn + 1);
    const next = focus && turn === 0 && cards.length > 1 ? cards[1] :
      nextMemoCard(cards, updated, pending, turn + 1, card, { extra });
    setSelected(next);
  }

  return (
    <React.Fragment>
      {writeFailed && <p role="status">Review progress could only be kept for this session.</p>}
      {card ? <MemoCard key={turn} card={card} entries={entries} settings={settings}
        onRate={rate} onSaveWord={onSaveWord} onReplace={replaceWord} />
        : <div className="memo_empty">
          {!cards.length ? <p>{exercise === "trace" ? "No saved words match a traceable pair for this buffer." : "No memo words saved for these pieces."}</p> :
            <React.Fragment><p>All caught up.</p>
              <button type="button" className="memo_reveal" onClick={() => {
                setExtra(true); setSelected(nextMemoCard(cards, reviews, retries, turn, null, { extra: true }));
              }}>Keep practising</button>
            </React.Fragment>}
        </div>}
      {turn > 0 && <div className="memo_count">{turn} reviewed</div>}
    </React.Fragment>
  );
}

const defaultSettings = {};
export default function MemoPractice({ settings = defaultSettings, loadEntries, onSaveWord, onReviewsSaved, onOpenAudit, auditOpen = false,
  focus = null, onClearFocus }) {
  const [pieceType, setPieceType] = useState(focus?.piece_type || "all");
  const [exercise, setExercise] = useState("mixed");
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (auditOpen) return;
    let active = true;
    setEntries(null);
    setError("");
    loadEntries().then((rows) => { if (active) setEntries(rows); })
      .catch((err) => { if (active) setError(err.message || "Couldn’t load memo words."); });
    return () => { active = false; };
  }, [loadEntries, auditOpen, attempt]);

  const sessionKey = JSON.stringify([pieceType, exercise, focus?.id, settings.LETTER_PAIRS_DICT,
    settings.CORNER_BUFFER, settings.EDGES_BUFFER, settings.CUBE_OREINTATION]);
  return (
    <section className="memo_practice" aria-label="Memo practice">
      {focus && <button type="button" className="memo_link" onClick={onClearFocus}>
        Reviewing {focus.case_code} · Return to full deck
      </button>}
      <div className="memo_controls">
        <label>Pieces<select value={pieceType} onChange={(e) => { if (focus) onClearFocus(); setPieceType(e.target.value); }}>
          <option value="all">Edges &amp; corners</option><option value="edge">Edges</option><option value="corner">Corners</option>
        </select></label>
        <label>Exercise<select value={exercise} onChange={(e) => setExercise(e.target.value)}>
          {Object.entries(exerciseName).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select></label>
      </div>
      {error ? <p role="alert">{error} <button type="button" className="memo_link" onClick={() => setAttempt(attempt + 1)}>Retry</button></p>
        : !entries ? <p role="status">Loading memo words…</p>
        : <MemoSession key={sessionKey} entries={entries} settings={settings} pieceType={pieceType} focus={focus}
          exercise={exercise} onSaveWord={onSaveWord} onReviewsSaved={onReviewsSaved} onReplace={(saved) =>
            setEntries((rows) => rows.map((row) => row.id === saved.id ? saved : row))} />}
      <button type="button" className="memo_link memo_audit_link" onClick={onOpenAudit}>Memo audit</button>
    </section>
  );
}
