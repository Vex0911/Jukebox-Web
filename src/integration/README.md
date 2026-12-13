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
