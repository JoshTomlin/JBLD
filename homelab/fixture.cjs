"use strict";

function fixture(label = "synthetic") {
  return {
    version: 4, exportedAt: "2026-12-01T00:00:00.000Z",
    activeSessionId: "session", parseSettings: { EDGES_BUFFER: "UF" },
    sessions: [
      { id: "session", tags: ["Training"], solves: [{ id: 1, DNF: true, time_solve: 45, dnf_reason: "Memo", recordingContext: { events: [] } }] },
      { id: "finished", archived: true, solves: [{ id: 2, time_solve: 20, move_timeline: [{ notation: "U" }] }] },
    ],
    practiceSolves: [{ id: "p", practice_type: "edges", time_solve: 22 }],
    drill: { version: 1, attempts: [{ id: "d", mode: "trace" }], progress: null },
    memoReviews: {}, libraryPreferences: { version: 1, lastUsed: {}, saved: [] },
    algLibrary: { version: 1, totalCount: 3, entries: [
      { id: "edge-ab", piece_type: "edge", case_code: "AB", description: "", alg: "R U R'",
        memo_word: label, notes: "Local draft\n保留", alternate_algs: ["[M, U]", "(R U)2"] },
      { id: "corner-ab", piece_type: "corner", case_code: "AB", description: "", alg: "", memo_word: "Example only", alternate_algs: [] },
      { id: "corner-bd", piece_type: "corner", case_code: "BD", alg: "R D R'", memo_word: "", notes: null },
    ] },
  };
}

module.exports = { fixture };
