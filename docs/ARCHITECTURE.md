# Architecture

JBLD is a static, local-first PWA. The browser owns the timer, cube state, parser, recommender, algorithm library, and data store. The production workflow deploys only this browser application to GitHub Pages.

## System view

```mermaid
flowchart LR
    A[Manual timer or smart cube] --> B[React PWA]
    B --> C[Move capture and normalization]
    C --> D[Cube-state replay]
    D --> E[Executed-solve parser]
    D --> F[Recommended-solve generator]
    E --> G[Reconstruction and metrics]
    F --> G
    G --> H[(PGlite in IndexedDB)]
    H --> I[History, stats, library, and review]
    B --> J[Service worker and offline cache]
```

The older Python API, PostgreSQL deployment, Supabase prototype, and desktop BLE bridge are outside this runtime. Their status is recorded in [Legacy and experimental components](LEGACY.md).

## Frontend composition

[`website/src/App.jsx`](../website/src/App.jsx) coordinates the application lifecycle and views. Smaller components handle the timer, scramble display, connection controls, and settings. Domain logic lives in `src/utils/`, allowing cube analysis, notation, persistence, and imports to be tested without rendering the complete UI.

The principal views are:

- **Solve:** scramble, timer, cube connection, and last-solve summary;
- **History / Stats / Sessions:** saved solves and aggregate performance;
- **Practice:** targeted blind-solving practice sessions;
- **Drill / Alg Review:** smart-cube execution against saved algorithms and last-seen review queues;
- **Alg Library:** searchable and editable corners, edges, parity, twists, and flips;
- **Solve details:** reconstruction, per-comm timing, DNF notes, library matches, and recommended solve.

## Move capture and normalization

The timer snapshots the attempt ID, session, mode, scramble, settings and first solve index on start. [`recording.js`](../website/src/utils/recording.js) keeps the stop time and, for GAN, the time of the last turn. A brief hold on restarting lets final cube events arrive. [`extractRecordedSolve.js`](../website/src/utils/extractRecordedSolve.js) keeps missing timestamps aligned to the original turns.

The direct GAN path keeps the original move, serial number, available device and host clocks, receipt time, and mapping to expanded turns. It requests facelets at start and stop. Each aligned snapshot is checked against the turns since the previous snapshot. Parsed solves save automatically, including DNFs. Serial gaps, uncertain solve timings and inconsistent snapshots remain visible in Solve details. Only an unparseable recording or a time without solve turns requires a manual result. Without turns, memo and execution stay unmeasured.

[`normalizeForOrientation`](../website/src/utils/localCommParser.js) converts the configured cube orientation to a common reference frame. It keeps separate representations where needed:

- physical move tokens for commutator boundaries and display;
- normalized tokens for cube-state replay;
- opposite-face pairs converted to slice notation when appropriate;
- explicit wide moves preserved without leaking rotations into later moves.

This lets the parser compare states consistently while the reconstruction still matches what the solver turned.

## Executed-solve parser

[`localCommParser.js`](../website/src/utils/localCommParser.js) uses the 3x3 `KPuzzle` model from `cubing.js`.

### 1. Replay the solve

The scramble is applied first. The parser then applies every solve move and stores a snapshot after each move. Each state becomes a map from sticker slots to the stickers occupying them.

### 2. Search for a boundary

Starting from the previous accepted state, the parser evaluates progressively larger move windows. For each candidate endpoint it computes the changed stickers and groups them into physical edge and corner pieces.

A segment is accepted only when the state change has the shape of a supported case and the move span is plausible. This is more reliable than splitting only on pauses or similarity peaks, which can occur in the middle of an algorithm.

### 3. Classify the change

The parser recognizes:

- buffer-led three-piece cycles;
- buffer pseudo-solved cases;
- clean floating corner cycles;
- edge flips and corner twists from orientation-only states;
- mixed two-edge/two-corner parity states;
- three-corner twists produced by two consecutive commutators.

The two-comm twist check compares physical pieces, not just display letters. It combines the windows only when both involve the same three corners and the final permutation is solved with orientation remaining.

### 4. Handle cube rotations

Candidate states are also checked under valid cube orientations. If a segment is correct up to an implicit rotation, the parser records that rotation so the displayed algorithm and cube state stay aligned.

### 5. Emit structured data

Each commutator record contains its phase, targets, special-case type, algorithm, move range, parse text, and optional implicit rotation. [`localSolveParser.js`](../website/src/utils/localSolveParser.js) joins those records to move timestamps to calculate recognition and execution time.

Unknown move tails are retained as explicit unknown records rather than silently dropped. That matters when reviewing a DNF.

[`solvePhases.js`](../website/src/utils/solvePhases.js) groups those rows for Last solve, Solve details and Replay. For a gap between edges and corners or parity, JBLD checks whether the edges were complete before or after the gap, allowing for the recorded parity swap. If the state is inconclusive, a gap of at least four turns starts the corner phase. Shorter fragments stay with edges. The phase totals include recognition and execution for the same rows. The recorded phase stays unknown so the attempt cannot count against a named case.

## Recommended solve

[`solveRecommender.js`](../website/src/utils/solveRecommender.js) uses the scramble and solver settings; it does not infer the recommendation from the recorded execution.

The recommender traces corners first. An unpaired corner reserves the configured edge swap for parity. The default is UF ↔ UR. An explicit UF ↔ UB choice is preserved for custom algorithms. It then traces edges with those two cubies assigned to their pre-parity homes.

For each trace it:

1. builds a sticker-slot map from the scrambled cube;
2. follows the configured buffer to the next unsolved target;
3. swaps complete pieces in a working map after each target;
4. selects a new cycle break when the buffer cycle closes before every piece is solved;
5. accepts a user override when a different valid cycle break was used;
6. identifies pieces whose permutation is solved but orientation is not;
7. groups the memo targets into pairs and reports the parity corner separately.

The returned model includes target details and the valid alternatives for each cycle break. The solve-details view highlights those breaks and rebuilds the remaining recommendation after a selection changes.

New attempts use their saved settings for the initial recommendation. The current-settings toggle is a comparison. Cycle-break selections made in the recorded view are saved separately. A twist target is the slot containing the U or D sticker after tracing. The buffer is implicit.

## DNF review

[`dnfAnalysis.js`](../website/src/utils/dnfAnalysis.js) compares planned and recorded scrambles by cube state, checks the physical turn stream and examines remaining cycles, flips and twists. It declines to assign a repair to an unreliable recording or a recorded success. For each possible edit position, the state reached by the prefix and the state needed by the suffix determine the required effect. The search checks quarter-turn additions, deletions and replacements, then optionally looks up algorithms and alternates at recognised boundaries. Every offered edit must replay to a solved cube.

The search displays up to 12 alternatives and limits interactive analysis to 1,500 quarter turns. Ambiguity stays visible. Only saving a suggestion in the result editor attaches a confirmation to the existing reason and stage. The recording is preserved.

## Persistence

[`localDatabase.js`](../website/src/utils/localDatabase.js) runs PostgreSQL-compatible PGlite in the browser and stores its files in IndexedDB. Migrations create normalized tables for:

- application metadata;
- sessions and solves;
- canonical commutator cases;
- commutators executed in each solve;
- algorithm-library entries and last-seen dates;
- complete practice-attempt records, including practice type, reconstruction, move timings, and DNF notes.

JBLD imports existing `localStorage` history into PGlite before reclaiming space. After a successful load or save it keeps small startup previews alongside settings. The session preview switches to session metadata above 250 solves or 262,144 characters. The practice preview holds the most recent complete attempts that fit within 300 records and 262,144 characters. The active session and the solves used for averages no longer need duplicate copies.

This browser database is the current source of truth. Clearing the application's site data removes it, so cross-device movement relies on the application's import and export tools.

On browsers with Web Locks, [historyOwner.js](../website/src/utils/historyOwner.js) claims one exclusive lock for the lifetime of the window before React reads storage. Other windows wait for ownership. Older builds and browsers without Web Locks still need single-window use. Database reads fetch batches of 32 rows inside one transaction. The UI still retains the assembled history. Schema version 10 recognises existing projection markers so a v9 upgrade can skip already completed work.

[historyStartup.js](../website/src/utils/historyStartup.js) distinguishes incomplete previews from temporary database failures. Startup keeps its original migration input across retries. A confirmed restore from a full backup can recover a missing database only if a second check inside the transaction finds no sessions. The normal startup merge then applies queued edits. A pending complete practice replacement takes priority over the corresponding backup section and is disclosed at confirmation. See the [review](REVIEW.md) for the support procedure and remaining limits.

[`sessionChanges.js`](../website/src/utils/sessionChanges.js) records operations against session and solve IDs. Startup applies queued operations to complete database history. A normal switch changes the selected session ID. Adds, moves, edits and deletions update affected records. Explicit restore retains the bulk transaction. Sessions support names, tags and reversible archival. Moving a solve preserves its ID and timestamp.

[`practiceRecovery.js`](../website/src/utils/practiceRecovery.js) queues changed attempts and deleted IDs separately from normal solves. It accepts older recovery snapshots and keeps a complete replacement for resets. A stale preview cannot overwrite the migrated practice history.

JBLD prioritises pending edits over previews in `localStorage`. The database write proceeds even if the recovery copy cannot fit. A slow write without a recovery copy shows a warning after five seconds. Failed writes retry automatically while the app stays open. A confirmed write clears the corresponding pending changes and notice. App updates wait for both queues to drain before reloading.

Backup version 4 includes practice history, settings, library, memo scheduling, recent drill attempts and a paused review cursor with case references. Older files without a section retain that section on the device. Explicit empty practice or drill lists clear those histories. Resuming a review refreshes the queue from the library and keeps newer attempts. The device retains up to 1,000 algorithm attempts and 1,000 trace reads.

Session statistics use the complete loaded history, including after the `localStorage` session cache is compacted. Ao5, Ao12, and Ao50 use the latest 5, 12, and 50 attempts respectively, including DNFs, and trim 5% at each end rounded up. A DNF remaining after trimming makes the average DNF. Session and practice means and memo/execution averages use successful attempts with finite values. Practice uses the same average calculations as normal sessions.

[`practiceInsights.js`](../website/src/utils/practiceInsights.js) groups physical cases by phase, buffer and directed targets where available. The recent comparison covers two groups of ten attempts. The speed ranking takes up to 50 eligible solves and scales excess median time by frequency and `n / (n + 5)`. Each case and variant or gap context gets one median per solve. Execution uses recorded notation or move count as a fallback. Comparisons require two solves and five observations from other cases in the same phase and mode. Execution peers are within two moves. Gap peers share a context. A first turn has no preceding gap. Confirmed case misses, retries, peeks and trace errors contribute separate practice suggestions. A DNF alone does not identify a failed case.

Trace records the first response and, when measured, its latency. Assisted and interrupted reads have no usable response time. Pasted and batched answers are excluded from individual weakness rankings. Memo stores the last 16 self-ratings per prompt with its scheduling data. Older records without timings or ratings stay unknown.

## Algorithm library and review

Algorithm source sheets live as CSV files in [`website/src/data/`](../website/src/data/). A generated JavaScript seed makes the default library available offline.

The library pipeline:

- imports header-based or compact CSV files and multi-sheet workbooks;
- normalizes case names, memo words, categories, notes, and alternate algorithms;
- expands commutator and repeated-group notation;
- stores editable entries in PGlite;
- exports the current library as a workbook grouped by case type;
- updates `last_seen_at` when a case appears in a solve or practice session.

Bundled updates compare each field to its previous default. Personal edits, alternates and exposure dates survive an automatic refresh. The explicit reset remains available.

Alg Review creates queues weighted towards older entries. Smart-cube moves are compared with the selected algorithm after accounting for cube orientation, commuting turns, slice pairs, and equivalent wide moves.

## Smart-cube input

Bluetooth handling is part of the React application. It includes direct GAN support through `gan-web-bluetooth` and adapters derived from csTimer for other device families. Web Bluetooth requires a compatible browser and a secure context; Chromium-based browsers provide the most reliable path.

The checked-in [`bridge/`](../bridge/) process is not used by the application. It is an unfinished experiment for reading GAN BLE notifications through a native backend and rebroadcasting moves over a local WebSocket.

## PWA and deployment

[`website/src/service-worker.js`](../website/src/service-worker.js) caches the application shell, static assets, and selected images. It is registered in production builds, not by the development server.

The workflow in [`.github/workflows/deploy-pages.yml`](../.github/workflows/deploy-pages.yml):

1. installs `website/` dependencies with Node 22 and `npm ci --legacy-peer-deps`;
2. builds with `NODE_OPTIONS=--openssl-legacy-provider` because Create React App 4 uses Webpack 4;
3. uploads `website/build/` as a Pages artifact;
4. deploys that artifact to GitHub Pages.

There is no server process in this deployment. Requests to the old API are not part of the production data path, and the production environment does not provide Supabase credentials.

## Repository map

```text
JBLD/
|-- website/       Current React PWA, browser parser, data, and tests
|-- docs/          Concepts, architecture, development, and status notes
|-- .github/       Current GitHub Pages workflow
|-- server/        Legacy Flask API and Python parser
|-- database/      Legacy PostgreSQL initialization
|-- nginx/         Legacy reverse-proxy configuration
|-- bridge/        Incomplete BLE-to-WebSocket experiment
`-- docker-compose.yml  Legacy full-stack topology
```
