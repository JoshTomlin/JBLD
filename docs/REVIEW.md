# JBLD · Reliability and training review

21 December 2026 · Sydney · Engineering review and product recommendations

## The most important fixes

**Keep the timer quiet. Make the data behind it trustworthy enough to tell you what to practise next.** That is the best return on further work in JBLD. A second dashboard on Solve would make timing harder. The existing path from a solve to its comms, replay and targeted practice is the right place to build.

### Why the database warning kept coming back

The live app runs its database on the device. GitHub Pages supplies the app files. PGlite stores the database in the browser's IndexedDB. A smaller store holds previews and pending edits. A failure to load the database, a full recovery store and missing history need different responses.

The screenshot matches the warning in build `0db6d40`. That version used the same message for several startup failures. It could also show an empty Solve page before history was available. The message alone cannot establish whether the phone lost records. No device logs, private solves or personal library were available for this review.

| Reproduced with test data | What changed in this release |
| --- | --- |
| Two windows both reported successful saves. Reopening showed the seed and B's solve. A's solve had vanished. | One window owns storage on browsers with Web Locks. B waits, loads A's committed result and can then save. All three records survived reopening. |
| Startup failed. Backup and Update both depended on the failed startup. | Temporary failures retry. A surviving summary with an empty database has a separate confirmed restore path. |
| A library edit looked saved after its database update failed. The older value returned on reopening. | An edit needs confirmation from the main database. Failure leaves the draft available and reports the problem. |

### If the old warning is still visible

1. **Keep JBLD data intact.** Avoid Reset local data, clearing site storage or uninstalling. Finish the current solve. Keep the window open while an unsaved or keep-open warning is showing.
2. If available, use **Menu → Backup → Export backup**. Keep earlier files too. If old windows already disagree, export each separately before closing either.
3. Try **Menu → Update app** online. If the old update gets stuck and there is nothing unsaved, close all JBLD tabs and the installed app, then reopen one window online. A [waiting service worker](https://web.dev/articles/service-worker-lifecycle) can need the old windows to close.
4. On the new build, use **Retry** for a temporary issue. **Backup** shows the failing stage and build. Restore from a known full JSON file only when appropriate. A summary cannot recreate missing turns.

## Storage, recovery and performance

### Changes in this release

**One owner per browser storage area.** JBLD now takes an exclusive [Web Lock](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API) before reading either the database or pending changes. A second window waits and continues automatically when the first closes. Switching apps or locking the screen leaves ownership in place. Old builds and browsers without Web Locks still need single-window use. For concurrent windows, a future [PGlite multi-tab worker](https://pglite.dev/docs/multi-tab-worker) could coordinate access.

**Recover in place.** Startup distinguishes database file loading, opening, migration, session history, practice and library failures. It retries after 0.5 and 2 seconds, then backs off from 5 to 60 seconds. Returning to the app can trigger a retry. An early solve can still be attached to the loaded session. A pending edit in memory survives a retry while the window stays open. Closing it can still lose changes when both stores refuse writes.

**Protect the original records.** Large histories use small previews. With more than 250 solves or 262,144 characters the session preview can contain just the session list. The recovery transaction checks again that there are no database sessions before importing a confirmed backup, then reapplies queued edits. If a complete pending practice replacement takes precedence, the confirmation says so. Normal restores wait for pending changes. Update checks again for a running solve or unsaved edit immediately before reload.

### What the memory test showed

| Synthetic PGlite test | Earlier build | Revised reader |
| --- | ---: | ---: |
| Largest history query returned to JavaScript | 600 rows | 32 rows |
| Observed JavaScript heap growth | ~67 MiB | ~30 MiB |
| Elapsed time in this run | 228 ms | 299 ms |

This Node test used 600 solves and 300 practice attempts with 128 events each. Paging reduced temporary allocation at a small time cost in this run. The figures do not measure Android performance or total memory. The app still assembles full histories and keeps database files in memory.

### Recommended next step

Load session totals, recent results and the active session first. Read move timelines only when opening Details, Replay or Backup. Keep aggregate calculations independent of how many rows the UI has loaded. Test this with 10,000 synthetic solves, a cold start, a suspended phone and a failed import halfway through. Require identical totals and replay timelines before adopting it.

## Algorithms, recording and backups

### What changed

- **Library writes** now check the database result. Earlier fallback edits may still exist in old local storage. Automatically applying them could undo a later correction. A future comparison view should show the stored versions side by side before accepting either.
- **Workbook round trips** preserve numbered alternate algorithms. Older spreadsheets and blank alternate cells preserve existing choices. The workbook is useful for editing the library. The full JSON backup also carries solve and practice history, settings and drill data.
- **Solve details and review** use the same interpretation of recorded slice and wide moves and recognise saved alternate sequences. A saved alternate no longer attracts a mismatch simply for differing from the preferred sequence.
- **Database upgrades** reuse completed migration work. A v9 database with the comm projection already built advances to v10 without filling deliberately cleared fields from old aliases. The stored reconstruction is preserved. Last-seen updates respect the most recent observation.
- **Paused Alg Review** keeps small case references and resolves them against the current library. Missing entries are reported. A stale snapshot can otherwise bring back an older version of the algorithm.

### What the cube can establish

A turn stream can establish a move sequence and the resulting cube state. Some wide turns and combinations of slice and face turns leave equivalent evidence. For example, a library entry beginning with `U' r' R` may fit a recording displayed as `U' M`. A match is evidence for a useful notation choice. It cannot prove exactly how the solver moved their fingers.

### Recommended record structure

| Preserve | Why it matters |
| --- | --- |
| Attempt ID, scramble, raw ordered events, device times, orientation and recording warnings | Rebuild after a parser correction and locate missing or reordered events. |
| Physical buffer and directed target stickers, phase, scheme revision, parser version and turn range | Keep an old solve meaningful when letters, buffer or conventions change. |
| Observed notation, matched algorithm revision, confidence and preferred or alternate status | Compare a replacement fairly with the version it replaced. Keep uncertain attributions separate. |
| User-confirmed DNF reason and case, stored independently of the reconstruction | Reanalysis must preserve the solver's explanation and any deliberate override. |

Store the recording once. Derive stats and replay indexes from that record. Before changing the parser, replay a fixed set covering rotations, cancellations at comm boundaries, parity, twists, flips, interrupted recordings and GAN reconnects. Check the cube state at every comm boundary as well as the final state.

## Turning solve times into practice

### How the revised ranking works

**Practise next** uses up to 50 eligible recent attempts. Manual results, failed parses and recordings with warnings do not supply speed evidence. A case needs timings from at least two solves and five comparable observations from other cases. Repeated executions of the same variant within a solve contribute one median.

| Question | Comparison |
| --- | --- |
| Is the algorithm slow? | Same phase and mode, similar length within two moves. Separate observed sequences. Use move count when old records lack notation. |
| Is the pause unusual? | Compare ordinary gaps, phase changes, marked cycle breaks and possible repeated targets separately. The first comm has no preceding gap. |
| Is the case unreliable? | Prioritise confirmed case-specific DNFs. Keep peeks, retries and skips visible as drill evidence. A DNF by itself identifies no failed comm. |
| Is the session improving? | Read success rate alongside median successful time. The two groups of ten need five valid timed successes each for a speed comparison. |

Invalid totals such as a display string `1:23` can no longer create a one-second PB. A measured zero split remains valid. Rolling averages retain their attempt windows and trimming rules. Untimed or invalid totals count as failed times for those calculations.

### Worked example using illustrative numbers

Suppose an edge variant appears in 5 of 50 solves. Its median execution is 1.9 seconds against a 1.3-second peer median. Its estimated cost is **3.0 seconds per 100 attempts**. That is 10 appearances per 100 × 0.6 seconds × 5/10. The final factor reduces the influence of small samples. This estimate prioritises practice. It cannot predict the exact saving from switching algorithms.

### The most useful addition to Stats

Show the strongest three recommendations first, with the rest one tap away. A compact row could read **Edge OS · Exec +0.60 s · 5 solves**. Tapping it should open the actual observations, including the fastest clean replay and a representative slow one at the relevant comm. Keep the existing Drill and Memo actions.

If execution is slow, compare the saved variants in matched conditions. If only the gap is slow, review the preceding pair and transition. A gap can include recall, regripping or a correction. A phase change alone is weak evidence for changing an algorithm.

## Memo and Trace

### What is recorded now

**Memo** retains the most recent 16 Instant, Hesitated or Missed ratings per prompt. Forward and reverse prompts have separate histories. A changed word or reverse answer set gets a new identity. Existing scheduling still brings missed and hesitant cards back sooner. Earlier grades cannot be inferred from a streak.

**Trace** records the first response time where measurable, the first wrong letter when known, and whether a step starts a break or belongs to a timed full scramble. Reveals, interrupted timing and invalid clocks do not yield a clean response time. Pasted and batched input is excluded from individual weakness rankings. A changed answer mapping starts a fresh comparison for that sticker.

### Real examples from the bundled library

| Prompt | What the library contains | Suggested action |
| --- | --- | --- |
| Worm | Edges WM and WR both use this word. | Review one cue if a unique reverse answer matters. The grouped prompt cannot distinguish the two. |
| DX | Edges use Dex. Corners use Dex, Dash. | Decide whether the second word is intentional or choose one default. |
| ET | Edges use ET (Eat). Corners use Eight. | Keep the distinction if it helps. Otherwise align them. |

These are defaults. Personal words may differ. No words were changed. The bundled library has 440 directed edge pairs and 378 directed corner pairs. A single mixed score would hide whether a problem is specific to a phase or direction.

### Proposed training flow

1. **Find slow but correct reads.** Compare each sticker's median first correct response to the same phase and exercise. Separate Identify, chains, timed scrambles and automatic breaks. Include sample size. The measurement includes viewing, orientation and tapping.
2. **Practise the confusion.** If a target repeatedly draws the same wrong first tap, mix those two pieces with a few unrelated ones. Vary the view. Keep instant advance and the A–X keypad. Check transfer in an ordinary timed scramble.
3. **Practise both directions.** Surface prompts with repeated hesitations and misses. Mix letter-to-word and word-to-letter with unrelated prompts between repetitions. Show duplicates only inside the library or when the prompt is opened.
4. **Measure retention.** Recheck tomorrow and a week later. Compare first tries on fresh prompts and normal solves. Treat retries in the same block as practice. Keep assisted successes separate.

## Product direction and verification

### Keep the interaction model

Keep the graphite and teal Solve screen, timer hierarchy and memo | execution split. Tapping the time owns penalties and DNF reasons. Tapping the row opens Details. Preserve aligned comm rows, yellow break choices, in-place lookup, replay scrubbing and the four-row Trace keypad. This release keeps those layouts. Visible changes focus on recovery status, edit failures and saved alternates.

### Recommended order of work

| Priority | Change | Acceptance check |
| --- | --- | --- |
| 1 · Storage | Move drill events, memo ratings and settings into the transactional database. Preserve old imports. Add a small diagnostic export with build, failure stage and queue counts. | Interrupt a migration and retry. No duplicates. No move streams or memo words in diagnostics. |
| 2 · Practice | Add case evidence and jumps into Replay from Stats. Add hesitant words and slow correct reads to the existing recommendations. | Every suggestion explains its sample and opens the matching exercise. Check improvement on later ordinary solves. |
| 3 · Performance | Load details on demand. Extract storage, Bluetooth lifecycle and analysis from the 11,000-line App component behind tests. | Compare first usable timer, memory and missed-turn counts on a real Android phone. Preserve the current controls. |
| 4 · Maintenance | Replace the older build toolchain incrementally. Keep one tested parser source. Retire unused integrations only after checking their callers. | Offline relaunch, upgrade from an old build and replay parity all pass before switching. |

### Review coverage

The deployed app uses the React website. The optional Flask metrics now preserve parser input, handle missing timings and use the correct gap between comms. One regression fixture previously measured 0.1 s for a 1.7 s pause. The Docker, PostgreSQL and Nginx setup, experimental bridge and optional cloud prototype are separate paths. Leave cloud sync disabled until it has per-user ownership, conflict handling, deletion history and full backup fidelity.

### Evidence and limits

The checks include the frontend suite, PGlite integration tests, offline Python metrics and Chromium with two windows. A simulated upgrade retained **252 solves, 150 practice attempts, 1,003 algorithms**, a DNF edit and the new recording's 136 events and 102 moves. A forced write failure recovered on retry. A separate confirmed restore applied one queued solve exactly once.

The browser checks used disposable profiles. The physical GAN12, the affected phone's storage, the full legacy server and the bridge were not tested live. Recent drill history remains capped at 1,000 algorithm attempts and 1,000 Trace reads. Keep independent JSON backups.
