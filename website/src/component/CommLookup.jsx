import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  getAlgLibraryCaseLookupCodes,
  getAlgLibrarySearchAliases,
  getAlgLibrarySpecialLabel,
  getDefaultAlgLibraryMemoWord,
  normalizeAlgLibrarySpecialLabel,
} from "../utils/algLibrarySpecialCases";
import Dialog from "./Dialog";

const searchText = (text) => String(text || "").trim().toLowerCase();
const moveText = (text) => String(text || "").trim().replace(/\s+/g, " ");

function indexEntry(entry) {
  const { case_code: pair, piece_type: type } = entry;
  const label = getAlgLibrarySpecialLabel(type) || type.charAt(0).toUpperCase() + type.slice(1);
  const aliases = [...getAlgLibrarySearchAliases(entry), ...getAlgLibraryCaseLookupCodes(type, pair)];
  const codes = Array.from(new Set(aliases.map(searchText)));
  return {
    entry,
    label,
    codes,
    memo: searchText(entry.memo_word),
    qualifiedNames: [`${label} ${pair}`, `${pair} ${label}`].map(searchText),
  };
}

function matchRank({ entry, label, codes, memo, qualifiedNames }, query, specialQuery) {
  if (searchText(entry.case_code) === query || memo === query) return 0;
  if (qualifiedNames.includes(query) || codes.includes(specialQuery) || codes.includes(query)) return 1;
  if (memo.startsWith(query) || codes.some((code) => code.startsWith(query))) return 2;
  if (memo.includes(query) || codes.some((code) => code.includes(query)) || searchText(label) === query) return 3;
  return -1;
}

function LookupResult({ entry, label }) {
  const { case_code: pair, memo_word: memo, piece_type: type } = entry;
  const notation = moveText(entry.description);
  const alg = moveText(entry.alg);
  const alternates = [...new Set((entry.alternate_algs || []).map(moveText))].filter(
    (alternate) => alternate && alternate !== alg && alternate !== notation
  );
  const showMemo = memo && searchText(memo) !== searchText(pair) &&
    searchText(memo) !== searchText(getDefaultAlgLibraryMemoWord(type, pair));

  return (
    <li className="comm_lookup_entry">
      <div className="comm_lookup_heading">
        <strong className="comm_lookup_pair">{pair}</strong>
        {showMemo && <span className="comm_lookup_memo">{memo}</span>}
        <span className="comm_lookup_type">{label}</span>
      </div>
      {notation && notation !== alg && <p className="comm_lookup_notation">{notation}</p>}
      {alg && <p className="comm_lookup_alg">{alg}</p>}
      {!notation && !alg && !alternates.length && <p className="comm_lookup_status">No saved algorithm</p>}
      {alternates.length > 0 && (
        <details className="comm_lookup_alternates">
          <summary>Alternates ({alternates.length})</summary>
          {alternates.map((alternate) => <p key={alternate} className="comm_lookup_alg">{alternate}</p>)}
        </details>
      )}
    </li>
  );
}

export default function CommLookup({ loadEntries, onClose }) {
  const inputRef = useRef(null);
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const dialog = inputRef.current.closest("dialog");
    const fitKeyboard = () => dialog.style.setProperty("--lookup-viewport", `${viewport.height}px`);
    fitKeyboard();
    viewport.addEventListener("resize", fitKeyboard);
    return () => viewport.removeEventListener("resize", fitKeyboard);
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const rows = await loadEntries();
        if (active) setEntries(rows.map(indexEntry));
      } catch {
        if (active) setFailed(true);
      }
    }
    load();
    return () => { active = false; };
  }, [loadEntries]);

  const needle = searchText(query);
  const matches = useMemo(() => {
    if (!entries || !needle) return [];
    const specialQuery = searchText(normalizeAlgLibrarySpecialLabel(needle));
    const ranked = [];
    entries.forEach((item) => {
      const rank = matchRank(item, needle, specialQuery);
      if (rank >= 0) ranked.push({ item, rank });
    });
    return ranked.sort((left, right) => left.rank - right.rank);
  }, [entries, needle]);

  let status = "";
  if (failed) status = "Couldn’t load comms.";
  else if (!entries) status = "Loading comms…";
  else if (!entries.length) status = "Your comm library is empty.";
  else if (needle && !matches.length) status = "No matching comms.";

  return (
    <Dialog title="Look up comms" onClose={onClose} className="comm_lookup" initialFocusRef={inputRef}>
      <input
        ref={inputRef}
        className="comm_lookup_input"
        type="search"
        aria-label="Search comms"
        placeholder="Pair or memo word"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      />
      {status && <p role="status" className="comm_lookup_status">{status}</p>}
      {matches.length > 0 && (
        <ul aria-label="Matching comms" className="comm_lookup_results">
          {matches.map(({ item: { entry, label } }) => (
            <LookupResult key={entry.id || `${entry.piece_type}:${entry.case_code}`} entry={entry} label={label} />
          ))}
        </ul>
      )}
    </Dialog>
  );
}
