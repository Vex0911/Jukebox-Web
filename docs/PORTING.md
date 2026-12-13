# Porting notes: Jukebox (C++/Geode) to Jukebox Web (JS)

Source: <https://github.com/Fleeym/jukebox> (MIT, © 2025 Fleeym), reviewed at the
`main` snapshot supplied as `jukebox-main.zip` (mod version 3.9.1, GD 2.2091).

The rule was: port **behavior**, not code. Nothing from the native hooks was
copied; Geode/FMOD/Cocos APIs were replaced by browser equivalents.

## Mapping

| Jukebox | Jukebox Web | Notes |
| --- | --- | --- |
| `SongMetadata` (gdID, uniqueID, name, artist, level, startOffset) | song record in `core/song.js` | same fields and names; `level` is optional |
| `LocalSong` (metadata + file path) | song record + audio Blob in IndexedDB | the "path" becomes a key into the `audio` store |
| `Nongs` (default + locals + active) | `SongManager` groups, `active` map | the default is implicit: no slot = original audio |
| `Nongs::setActive` / `canSetActive` | `SongManager.setActive` | refuses unknown songs and songs whose audio is missing (Jukebox checked the file exists on disk) |
| `Nongs::deleteSong` | `deleteSong` | deleting the active song falls back to the default; audio removed too |
| `Nongs::deleteAllSongs` | `deleteAllSongs(gdID)` | |
| `Nongs::replaceSong` / edit mode of `NongAddPopup` | `updateSong` | web version can also move a song to another ID |
| `NongManager::addNongs` + `NongAddPopup::addLocalSong` | `importSong` | validates by decoding (Jukebox used FMOD `createSound`) |
| `NongManager::adjustSongID` (`-id - 1` for RobTop tracks) | `core/ids.js: adjustSongID` | built-in tracks cannot collide with Newgrounds IDs |
| `random_string(16)` | `core/ids.js: randomString` | same charset, Web Crypto, no modulo bias |
| manifest JSON per song ID + `nongs/` directory | IndexedDB `songs`/`slots`/`audio` | atomic multi-store transactions |
| `Nongs::fromJson` fallback when `active` is invalid | `SongManager.init()` | stale active entries fall back to the default and are repaired |
| `FMODAudioEngine::queueStartMusic` / `setMusicTimeMS` adding `startOffset` | `Player`: file time = level time + offset | see below |
| `event::SongStateChanged`, `event::NongDeleted` | one `change` event, `detail.type` | `added`, `updated`, `deleted`, `activeChanged`, `loaded` |

## Deliberate differences

- **Artist is optional** on import (defaults to "Unknown"); Jukebox required both
  name and artist. Name and artist are pre-filled from ID3 tags or the file name.
- **Name is required** (and trimmed), as in Jukebox.
- **No duplicate detection.** Jukebox's check compared metadata *pointers* and
  paths that are unique per import, so it never actually fired; it was not ported.
- **Offsets are bounded** to ±1 hour as a sanity check, and a negative offset delays
  the start (the FMOD hook just passed the sum along).
- **"Use it right away" at import** is a convenience Jukebox's popup doesn't have.

## Not ported (and why)

- **YouTube / hosted-file downloads and song indexes** (`download/`, `nong/index.hpp`,
  `index_*` UI): they depend on native HTTP/yt-dlp style access, CORS-free requests and
  third-party services; out of scope for a local-file manager. Could return later as
  an optional module.
- **Level-page UI, level-cell hooks, menu-layer hooks, `MusicDownloadManager` hooks**
  (`hooks/`): they patch the native game. Their web equivalents depend on how GD-WEB
  is built and belong to the integration phase.
- **`compat/v2`** (migration from Jukebox 2.x manifests): not applicable to a new store.

## What the integration phase still has to decide

`Player` and `SongManager` are built so that an integration only needs
`getActiveSong(gdID)`, `getAudio(uniqueID)` and the level-time/offset rule. How those
connect to GD-WEB's audio is **unknown until its source is inspected**; see
`src/integration/README.md`.
