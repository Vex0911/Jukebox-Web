# GD-WEB integration (not implemented)

This folder is intentionally empty of code. The song manager works on its own, and
**nothing here assumes GD-WEB exposes any particular audio hook**. The first step of
this phase is to read GD-WEB's actual source (read-only; that repository must not be
modified) and answer the questions below.

## What the song manager already offers

- `manager.getActiveSong(gdID)` returns the active replacement (with `startOffset`,
  `durationMs`, ...) or `null` meaning "use the original audio".
- `manager.getAudio(uniqueID)` returns the stored `Blob`.
- `manager.addEventListener('change', ...)` notifies on `activeChanged`, `deleted`, ...
- `Player` plays in **level time** and adds `startOffset` itself: `play(fromMs)`,
  `pause()`, `resume()`, `restart()`, `seek(ms)`, `positionMs`, `state`, and an
  `ended` event. It can use its own `AudioContext` (default) or a shared one.

## Questions GD-WEB's source must answer

1. **Audio engine**: Web Audio, `HTMLAudioElement`, a library (Howler, ...), or a
   compiled engine? Which `AudioContext`, if any, and can it be shared or must it be
   left alone?
2. **How level music is started**: which function/entry point receives the song ID or
   file, and at what point (before/after the countdown)?
3. **Clock**: what does the game treat as the time source for music sync (audio clock,
   frame counter, `performance.now`)? Drift handling decides how tightly the `Player`
   must follow it.
4. **Lifecycle events**: where do level start, completion, death/restart, pause menu,
   resume, and practice-mode checkpoints (including respawn at a checkpoint time) happen?
5. **SFX path**: how are sound effects played, so replacing music cannot mute or delay them?
6. **Song IDs**: how does a level refer to its song (Newgrounds ID vs built-in track
   index), so it maps onto `adjustSongID`'s convention?
7. **Hook points**: are there stable seams to wrap (functions, events, a config), or
   would an upstream change be needed? (Any such change would be proposed to the owner,
   not made from here.)

Only after these are answered should an `integration/` design be written.


## Source investigation — 2026-12-13

The first source pass is complete. It was read-only; **GD-WEB has not been modified**.

### What the page actually loads

- `Vex0911/GD--WEB/index.html` sets its base URL to
  `https://cdn.jsdelivr.net/gh/Ale7208/geometry-dash-wasm/`.
- That means the game engine is not implemented in the Vex repository's HTML.
  The page loads the upstream `Ale7208/geometry-dash-wasm` build.
- The upstream repository contains `gd_assets.js`, a generated asset loader, a
  compressed loader payload (`payload/loader-*.gz`), and a compressed WASM payload
  (`payload/wasm-*.gz`). The tree does not include the original C++ engine sources.
- Consequently, searching the readable Vex page or upstream JavaScript files does
  not reveal a named C++ music-start function. The actual engine path is compiled
  into the WASM build and its generated glue.

### Confirmed runtime-facing audio surface

The Vex page and its existing instrumentation establish these points:

- The game uses Web Audio `AudioBufferSourceNode` playback.
- The game exposes sound records through `Module.__gdAudio.sounds`. Each observed
  record has a `name`, `buf` (decoded AudioBuffer), and `len`.
- The game AudioContext is exposed as `Module.gdAudioContext`, or as
  `Module.__gdAudio.ctx` in the fallback used by the existing jukebox experiment.
- The existing level-state instrumentation observes calls to
  `AudioBufferSourceNode.start()` and identifies selected sound records by matching
  `source.buffer` against `sound.buf`.
- Existing sound-name signals identify level entry
  (`playsound_01.ogg`), menu return (`quitsound_01.ogg` / `menuloop.mp3`),
  and level completion (`endstart_02.ogg`). These are useful lifecycle hints, not
  a complete music clock or pause/death/restart API.

### Why the old replacement experiment is not the integration

The old `GD--WEB/jukebox.js` experiment finds a sound record by filename and changes
its `buf` and `len`. This can affect later playback that reads that record, but it
cannot change a source node whose `buffer` was already assigned. It also targets
Stereo Madness by filename rather than resolving a general GD song ID.

### Current conclusion

We have confirmed the engine family and a runtime audio surface, but **we have not
yet found a safe, stable pre-assignment hook for music sources**. We should not
ship a global Web Audio monkey-patch or claim replacement works yet.

The next investigation is a temporary, diagnostic-only browser probe in GD-WEB that
records the call stack when a game-created source receives its buffer, while
correlating that buffer to `Module.__gdAudio.sounds`. This should tell us whether
there is a narrow interception point before assignment. It must not change audio
behavior and should be removed after the trace is captured.

Still unknown:
- the exact native function that creates and starts level music sources;
- the mapping from level song IDs to `Module.__gdAudio.sounds` records;
- the game's authoritative level-time clock and drift correction;
- reliable pause/resume, death/restart, and practice-checkpoint hooks;
- whether sharing the game AudioContext is safe for the replacement player's output
  graph and lifecycle.


## GD-WEB local-library bridge

The bridge entry point is `src/integration/gd-web.js`. GD-WEB loads it as an ES
module from jsDelivr. It uses the existing `IdbStore` database name
(`jukebox-web`) and the existing `SongManager`, `probeAudio`, and `Player`
implementations. Since the module executes on the GD-WEB page, this database
belongs to the GD-WEB origin and is separate from the standalone Jukebox-Web
site's library.

Implemented in this bridge:

- Import audio files as personal-library records (`gdID: null`).
- Validate imports with the existing audio decoder.
- Persist metadata and audio in IndexedDB.
- List, preview, pause/resume, and delete personal-library songs.
- Expose `window.GDWebJukebox` for later editor/game integration.

Not implemented yet:

- A song picker inside the Geometry Dash level editor.
- Saving a selected Jukebox song ID into the level's own saved metadata.
- Detecting the selected local level reliably when gameplay starts.
- Replacing the level's music while preserving pause, restart, death, and
  practice-mode synchronization.

The engine is a compiled WASM build loaded from upstream. The current Vex
repository does not contain its editor or music-start source code, and the
runtime probes so far have not established a reliable music-source hook or
level identity API. The bridge therefore does not monkey-patch all Web Audio
sources or claim that level music switching works. Built-in level songs remain
unchanged.