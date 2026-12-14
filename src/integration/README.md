# GD-WEB integration

## Current milestone: built-in song replacement test

The GD-WEB page loads `src/integration/gd-web.js` from this repository. The bridge runs on the GD-WEB origin, so its IndexedDB library is local to that browser origin.

The first replacement target is **Geometrical Dominator**, built-in track number 18. SongManager stores built-in tracks under negative IDs using `-trackNumber - 1`, so this target uses storage ID `-19`.

Implemented in the bridge:

- Import an audio file and store it locally in the existing Jukebox-Web IndexedDB database.
- Import directly as a replacement for Geometrical Dominator and activate it.
- Activate a different imported song for the same target, or delete a replacement to return to the original.
- Decode the replacement using the game's AudioContext and update the matching `Module.__gdAudio.sounds` record named `GeometricalDominator.mp3`.
- Re-apply when the game sound record becomes available after the bridge starts.
- Preview imported audio from the library.

The filename convention is consistent with the built-in Geometry Dash music asset name. The runtime match is exact and does not intentionally touch other song records or sound effects.

## Important test limitations

- Restart the level after activating a replacement. A Web Audio source that already has its `buffer` assigned keeps that buffer; changing the game's sound record affects subsequent source creation, not a source already playing.
- This is a first global replacement test, not a finished music engine integration. Pause/resume, death/restart synchronization, practice checkpoints, and song-time drift correction are not yet integrated.
- Only Geometrical Dominator is currently mapped. The same mechanism can support more built-in songs once their exact sound-record filenames are mapped.
- This is local-only. Other browsers/devices do not receive the imported audio automatically.
- No YouTube importing or audio extraction is implemented.

## Song ID convention

For RobTop built-in track number `n`, SongManager's storage ID is `-n - 1`. Thus track 18 is stored as `-19`. This is separate from Newgrounds custom song IDs.
