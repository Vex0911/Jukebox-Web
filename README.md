# Jukebox Web

A browser-based song manager for Geometry Dash, adapted from the
[Jukebox](https://github.com/Fleeym/jukebox) Geode mod by Fleeym.

Import your own audio files into a standalone personal song library, or optionally
assign them as replacements for Geometry Dash song IDs. Audio and metadata are
stored in your browser (IndexedDB); nothing is uploaded anywhere.

The long-term goal is to plug this into [GD-WEB](https://github.com/Vex0911/GD-WEB)
so the chosen song plays instead of the level's original music. **That integration
is not started** (see [Roadmap](#roadmap)). Today this is a working, standalone song
manager.

## Status: milestone 1 (song manager)

| Feature | State |
| --- | --- |
| Import local audio files (drag & drop or picker, multiple at once) | done |
| Standalone personal song library with stable unique IDs | first pass done |
| Reject files the browser cannot decode | done |
| Name / artist from ID3 tags, falling back to the file name | done |
| Persist audio + metadata + settings in IndexedDB | done |
| Library grouped by song ID, search, sort, delete, delete-all per ID | done |
| Several replacements per song ID, one active (or the original) | done |
| Built-in GD tracks (stored as `-id - 1`, same as Jukebox) | done |
| Edit name / artist / level / song ID / offset | done |
| Preview playback: play, pause, resume, restart, seek, volume | done |
| Start offsets applied to playback | done |
| GD-WEB level-song selector and per-level persistence | next |
| YouTube player source (official embed only; no audio extraction) | planned |

## Run it

The app is plain static files, but browsers refuse ES modules from `file://`, so
serve the folder over HTTP:

```sh
python3 -m http.server 8080      # or: npm run serve
# open http://localhost:8080
```

It is GitHub Pages compatible: no build step, no dependencies, only relative
paths. To publish, enable Pages for the branch root.

## How it works

```
index.html, styles/main.css
src/
  core/         song model + SongManager (port of Jukebox's NongManager/Nongs)
  storage/      IndexedDB store (+ in-memory store for tests / fallback)
  audio/        Web Audio Player, import-time decode probe, ID3 reader
  ui/           library, edit dialog, player bar, app wiring
  integration/  reserved for GD-WEB (documentation only for now)
tests/          unit tests (Node) and an end-to-end test (headless Chromium)
docs/PORTING.md what was ported from Jukebox, what was not, and why
```

**`core` knows nothing about the DOM, IndexedDB or Web Audio.** `SongManager` takes
a `store` and a `probe` function, so the same logic runs in the browser, in Node
unit tests, and later from the GD-WEB bridge.

### Data model

Replacement records retain Jukebox's model: each GD song ID has an implicit *default*
(original game audio) plus any number of replacements, with at most one active.
Standalone library records use `gdID: null`; they are not globally activated and are
intended to be assigned to individual levels by the upcoming GD-WEB bridge.

```js
// song record (IndexedDB store "songs")
{ uniqueID, gdID: number|null, name, artist, level, startOffset, // null = standalone library
  filename, mimeType, size, durationMs, addedAt }     // web additions
// "audio" store: uniqueID -> Blob        "slots" store: { gdID, active: uniqueID }
```

A slot row exists only while a replacement is active; no row means "original audio".
Metadata, audio and slots are written together in **one IndexedDB transaction**, so
a song can't exist without its audio after a crash or a full disk. In-memory state
is only updated after the write succeeds.

### Playback and offsets

The player works in **level time** (ms since the music started, what a game knows)
and plays the file at `level time + startOffset`, the same rule Jukebox's FMOD hook
applies. A negative offset delays the start with silence. It decodes to an
`AudioBuffer` and schedules an `AudioBufferSourceNode`, so positions are
sample-accurate and driven by the audio clock rather than timers.

By default the player owns its own `AudioContext` and master gain, so it never
touches other audio on the page (e.g. game sound effects). A host can pass its own
`ctx`/`destination` to share one deliberately.

## Tests

```sh
npm test            # 20 unit tests, Node >= 20, no dependencies
npm run test:e2e    # 22-step browser test; needs Playwright + Chromium and python3
```

The e2e test drives the real UI and checks audio through an `AnalyserNode` on the
player's output, so "plays" means real samples reached the output, and offsets are
verified by *where* tone and silence occur. [docs/TESTING.md](docs/TESTING.md) lists
exactly what has and has not been tested.

## Known limits

- Decoding is whatever the browser supports (MP3/OGG/WAV/FLAC are typical; Safari
  differs on OGG/FLAC/Opus). Unsupported files are rejected at import.
- A whole song is decoded to PCM for playback (~10 MB per minute stereo at 44.1 kHz).
  Fine for GD songs; very long files will use a lot of memory.
- Browser storage can be evicted under disk pressure. The app requests persistent
  storage after the first import; entries whose audio was evicted are flagged and
  can't be activated.
- Not ported from Jukebox: YouTube/hosted downloads, song indexes, level-page UI.
  See `docs/PORTING.md`.

## Roadmap

1. **Inspect GD-WEB's real audio code** (engine, how music is started/stopped/seeked,
   whether it exposes hooks). No assumptions have been made about it; see
   `src/integration/README.md` for the questions this must answer.
2. Design the bridge from what that inspection finds: level start/complete,
   pause/resume, restart, practice checkpoints, offsets, SFX untouched.
3. Optional: export/import the library, drag-to-reorder, waveform preview.

## License and credits

MIT. Jukebox Web contains ideas and logic ported from
[Jukebox](https://github.com/Fleeym/jukebox), © 2025 Fleeym, MIT licensed; its
copyright and permission notice is reproduced in [LICENSE](LICENSE), and ported files
say so in their headers. Jukebox is by Fleeym and Flafy; thanks also to the Geode team
and the Song File Hub community credited in the original project.

Not affiliated with RobTop Games. Geometry Dash is a trademark of its owner.
