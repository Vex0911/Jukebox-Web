# Testing status (milestone 1)

Run: `npm test` (unit, Node 20+) and `npm run test:e2e` (headless Chromium via
Playwright; needs python3 for a static server).

## Verified

**Unit tests (20, Node, in-memory store with a fake decoder)**
- Song ID helpers: random IDs, built-in `-id-1` mapping, ID validation.
- Import validation: non-audio, empty and malformed input are rejected and leave
  nothing in storage.
- Multiple replacements per ID; one active at a time; fall back to the original.
- Deleting the active song, delete-all, edit, and moving a song between IDs.
- Persistence: a fresh manager over the same store sees everything.
- Recovery: missing audio / dangling active slot fall back to the default and repair.
- A failed (quota) write leaves memory and storage unchanged.
- Search (name, artist, level, ID, "built-in"), sort, grouping, change events.
- ID3v2.2/2.3/2.4 title/artist parsing on synthetic tags (latin-1, UTF-8, UTF-16),
  truncated and garbage input.

**End-to-end (22 steps, real UI, headless Chromium, real IndexedDB and Web Audio)**
- Import via the file input, including a batch whose last file is invalid: the bad file
  is reported, nothing partial is stored, and the last *valid* file becomes active.
- Data (metadata, active choice, offsets, move/rename) survives page reloads, and audio
  stored before a reload still plays after it.
- Playback produces real signal at the output (AnalyserNode RMS), pauses to silence,
  resumes from the paused position, restarts near 0, seeks, and reports `ended`.
- Offsets: with +1500 ms, a file that is silent at 1.6-1.85 s and toned at 2.2-3.0 s is
  silent at level time 100-350 ms and toned at 700-1500 ms; with 0 offset the opposite.
  Mutation check: removing the offset from the player makes exactly this step fail.
- Active selection, "use original", delete (blob removed in IndexedDB, player unloaded),
  delete all, edit dialog (success and inline validation error), search, sort,
  built-in track IDs, multiple IDs side by side.
- No `pageerror` or `console.error` during the whole run.
- Layout checked by screenshot at 1280 px (light and dark) and 390 px.

## Not verified

- **Browsers other than Chromium.** Firefox and Safari have not been run (Safari's codec
  support and IndexedDB blob handling are the likely differences).
- **Real-world files.** E2E uses generated WAVs. MP3 / OGG / FLAC / M4A decoding and
  ID3 reading on real tagged files are untested (ID3 parsing is only covered by
  synthetic tags).
- **Actual sound.** Audio is checked through an analyser on a headless browser with no
  sound card; nobody has listened to it. Latency and sync under load are unmeasured.
- **Large files and real quota exhaustion.** The `storage-full` path is covered by a
  simulated `QuotaExceededError` only; multi-hundred-MB libraries are untested.
- **Multiple tabs**, storage eviction by the browser, and the in-memory fallback banner
  (IndexedDB unavailable) are untested.
- **Touch and screen-reader use.** Controls are labelled and keyboard-focusable, but no
  assistive-technology pass has been done.
- **GD-WEB integration.** Not started.
