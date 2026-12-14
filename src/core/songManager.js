/**
 * SongManager - the browser port of Jukebox's `NongManager` + `Nongs`.
 *
 * Derived from Fleeym/jukebox (MIT): `jukebox/managers/nong_manager.cpp` and
 * `jukebox/nong/nong.cpp`. See LICENSE for the original copyright notice.
 *
 * Model (same as Jukebox):
 *  - Every Geometry Dash song ID has an implicit *default* (the original game
 *    audio) plus any number of imported replacements.
 *  - At most one replacement is *active* per song ID; `null` means "use the
 *    default". The default can never be deleted.
 *  - Deleting the active replacement falls back to the default.
 *  - A replacement can only be activated if its audio actually exists
 *    (`Nongs::canSetActive` checked the file on disk; we check IndexedDB).
 *
 * Differences forced by the browser: audio lives in a Blob store instead of a
 * save directory, and YouTube / hosted / index downloads are not ported.
 *
 * Persistence is delegated to a store object (see storage/). Every mutation is
 * written with ONE atomic `store.batch()` and the in-memory state is only
 * updated after the write succeeded, so memory and disk cannot diverge.
 *
 * Emits a single `change` event; `event.detail.type` is one of
 * "loaded" | "added" | "updated" | "deleted" | "activeChanged".
 */
import { JukeboxError } from './errors.js';
import { normalizeSongID, randomString } from './ids.js';
import {
  SORTERS, UNKNOWN_ARTIST, cleanText, normalizeOffset, optionalText, requireText, stemOf,
} from './song.js';

const EDITABLE_FIELDS = new Set(['name', 'artist', 'level', 'startOffset', 'gdID']);

/**
 * @typedef {import('./song.js').SongRecord & {audioMissing: boolean, active: boolean}} SongView
 * @typedef {{ durationMs: number, title?: string, artist?: string }} ProbeResult
 */

export class SongManager extends EventTarget {
  #store;
  #probe;
  #now;
  #newID;
  /** @type {Map<string, import('./song.js').SongRecord>} */
  #songs = new Map();
  /** gdID -> active uniqueID (absent = default / original audio) */
  #active = new Map();
  /** uniqueIDs whose audio blob is missing from storage */
  #missing = new Set();

  /**
   * @param {object} deps
   * @param {object} deps.store   MemoryStore / IdbStore
   * @param {(blob: Blob) => Promise<ProbeResult>} deps.probe
   *        Validates that the blob is decodable audio and returns its duration
   *        (and optionally ID3 title/artist). Throws if it is not audio.
   * @param {() => number} [deps.now]
   * @param {() => string} [deps.newID]
   */
  constructor({ store, probe, now = () => Date.now(), newID = () => randomString(16) }) {
    super();
    if (!store) throw new TypeError('SongManager needs a store');
    if (typeof probe !== 'function') throw new TypeError('SongManager needs a probe function');
    this.#store = store;
    this.#probe = probe;
    this.#now = now;
    this.#newID = newID;
  }

  // ---------------------------------------------------------------- loading

  /** Load persisted state. Call once before using the manager. */
  async init() {
    const [songs, slots, audioKeys] = await Promise.all([
      this.#store.getAllSongs(), this.#store.getAllSlots(), this.#store.audioKeys(),
    ]);
    const haveAudio = new Set(audioKeys);
    this.#songs.clear();
    this.#active.clear();
    this.#missing.clear();
    for (const song of songs) {
      this.#songs.set(song.uniqueID, song);
      if (!haveAudio.has(song.uniqueID)) this.#missing.add(song.uniqueID);
    }
    // Same recovery as Jukebox's Nongs::fromJson: an active entry that points
    // at nothing usable silently falls back to the default and is repaired.
    const stale = [];
    for (const { gdID, active } of slots) {
      const song = this.#songs.get(active);
      if (song && song.gdID === gdID && !this.#missing.has(active)) this.#active.set(gdID, active);
      else stale.push(gdID);
    }
    if (stale.length) await this.#commit({ slots: { delete: stale } });
    this.#emit('loaded', {});
  }

  // ---------------------------------------------------------------- queries

  /** @param {string} uniqueID @returns {SongView|null} */
  getSong(uniqueID) {
    const s = this.#songs.get(uniqueID);
    return s ? this.#view(s) : null;
  }

  /**
   * The active replacement for a GD song ID, or null if the original audio
   * should be used. This is the main read API for the future GD-WEB bridge.
   * @param {number} gdID @returns {SongView|null}
   */
  getActiveSong(gdID) {
    const id = this.#active.get(gdID);
    const s = id && this.#songs.get(id);
    return s ? this.#view(s) : null;
  }

  /**
   * Flat, filtered, sorted list of songs.
   * @param {{gdID?: number|null, query?: string, sort?: 'recent'|'name'|'artist'}} [opts]
   * @returns {SongView[]}
   */
  list({ gdID = null, query = '', sort = 'recent' } = {}) {
    const tokens = cleanText(query).toLowerCase().split(/\s+/).filter(Boolean);
    let out = [...this.#songs.values()];
    if (gdID !== null) out = out.filter((s) => s.gdID === gdID);
    if (tokens.length) {
      out = out.filter((s) => {
        const hay = [
          s.name, s.artist, s.level ?? '', s.filename, String(s.gdID),
          s.gdID < 0 ? `built-in builtin ${-s.gdID - 1}` : '',
        ].join('\n').toLowerCase();
        return tokens.every((t) => hay.includes(t));
      });
    }
    out.sort(SORTERS[sort] ?? SORTERS.recent);
    return out.map((s) => this.#view(s));
  }

  /**
   * Songs grouped by GD song ID, as the library UI shows them.
   * @returns {{gdID: number, songs: SongView[], activeID: string|null, total: number}[]}
   */
  groups(opts = {}) {
    const byId = new Map();
    for (const song of this.list(opts)) {
      if (!byId.has(song.gdID)) byId.set(song.gdID, []);
      byId.get(song.gdID).push(song);
    }
    const groups = [...byId].map(([gdID, songs]) => ({
      gdID,
      songs,
      activeID: this.#active.get(gdID) ?? null,
      total: this.#countFor(gdID),
    }));
    const newest = (g) => Math.max(...g.songs.map((s) => s.addedAt));
    groups.sort(opts.sort === 'recent' || opts.sort === undefined
      ? (a, b) => newest(b) - newest(a)
      : (a, b) => a.gdID - b.gdID);
    return groups;
  }

  /** @returns {{songs: number, ids: number, bytes: number}} */
  stats() {
    let bytes = 0;
    const ids = new Set();
    for (const s of this.#songs.values()) { bytes += s.size; if (s.gdID !== null) ids.add(s.gdID); }
    return { songs: this.#songs.size, ids: ids.size, bytes };
  }

  /**
   * The stored audio for a song.
   * @param {string} uniqueID
   * @returns {Promise<Blob>}
   */
  async getAudio(uniqueID) {
    if (!this.#songs.has(uniqueID)) throw new JukeboxError('not-found', 'Song not found');
    const blob = await this.#store.getAudio(uniqueID);
    if (!blob) {
      this.#missing.add(uniqueID);
      throw new JukeboxError('audio-missing', 'The audio for this song is missing from browser storage');
    }
    return blob;
  }

  // -------------------------------------------------------------- mutations

  /**
   * Import one audio file as a replacement for a GD song ID.
   * Port of NongAddPopup::addLocalSong + NongManager::addNongs. Like Jukebox
   * (which probes the file with FMOD `createSound`), the file is rejected
   * unless it can really be decoded.
   *
   * @param {object} input
   * @param {number|string} input.gdID
   * @param {Blob & {name?: string, lastModified?: number}} input.file
   * @param {string} [input.name]       defaults to the ID3 title, then the file name
   * @param {string} [input.artist]     defaults to the ID3 artist, then "Unknown"
   * @param {string} [input.level]
   * @param {number|string} [input.startOffset] ms
   * @param {boolean} [input.activate]  make it the active replacement
   * @returns {Promise<SongView>}
   */
  async importSong({ gdID = null, file, name, artist, level, startOffset = 0, activate = false }) {
    // null means a standalone library song, not a replacement for a GD song ID.
    const libraryOnly = gdID === null;
    if (!libraryOnly) gdID = normalizeSongID(gdID);
    if (libraryOnly && activate) throw new JukeboxError('invalid-mode', 'Library songs cannot be globally activated');
    startOffset = normalizeOffset(startOffset);
    if (!(file instanceof Blob)) throw new JukeboxError('invalid-file', 'No audio file given');
    const filename = file.name || 'audio';
    if (file.size === 0) throw new JukeboxError('empty-file', `"${filename}" is empty`);

    /** @type {ProbeResult} */
    let info;
    try {
      info = await this.#probe(file);
    } catch (cause) {
      throw new JukeboxError(
        'undecodable',
        `"${filename}" is not audio this browser can decode`,
        { cause },
      );
    }

    const uniqueID = this.#newID();
    const song = {
      uniqueID,
      gdID,
      name: optionalText(name) ?? optionalText(info.title) ?? optionalText(stemOf(filename)) ?? 'Untitled',
      artist: optionalText(artist) ?? optionalText(info.artist) ?? UNKNOWN_ARTIST,
      level: optionalText(level),
      startOffset,
      filename,
      mimeType: file.type || '',
      size: file.size,
      durationMs: Math.round(info.durationMs),
      addedAt: this.#nextTimestamp(),
    };
    // Materialize the selected File into memory before persisting it. Some Chromium
    // builds can return a Blob from IndexedDB whose backing file is no longer
    // readable when arrayBuffer()/FileReader is called. Copying the bytes first
    // avoids retaining the input File's temporary backing store.
    const audioBytes = await file.arrayBuffer();
    const audio = new Blob([audioBytes], { type: song.mimeType });
    await this.#commit({
      songs: { put: [song] },
      audio: { put: [[uniqueID, audio]] },
      ...(activate ? { slots: { put: [{ gdID, active: uniqueID }] } } : {}),
    });
    this.#songs.set(uniqueID, song);
    this.#missing.delete(uniqueID);
    this.#emit('added', { gdID, uniqueID });
    if (activate) {
      this.#active.set(gdID, uniqueID);
      this.#emit('activeChanged', { gdID, uniqueID });
    }
    return this.#view(song);
  }

  /**
   * Select which replacement is used for a song ID. `uniqueID = null` selects
   * the original game audio. Port of Nongs::setActive.
   * @param {number} gdID
   * @param {string|null} uniqueID
   */
  async setActive(gdID, uniqueID) {
    gdID = normalizeSongID(gdID);
    if (uniqueID === null) {
      if (!this.#active.has(gdID)) return;
      await this.#commit({ slots: { delete: [gdID] } });
      this.#active.delete(gdID);
      this.#emit('activeChanged', { gdID, uniqueID: null });
      return;
    }
    const song = this.#songs.get(uniqueID);
    if (!song || song.gdID !== gdID) {
      throw new JukeboxError('not-found', 'No song found with that ID for this song ID');
    }
    if (this.#missing.has(uniqueID)) {
      throw new JukeboxError('audio-missing', "Song doesn't exist in browser storage");
    }
    if (this.#active.get(gdID) === uniqueID) return;
    await this.#commit({ slots: { put: [{ gdID, active: uniqueID }] } });
    this.#active.set(gdID, uniqueID);
    this.#emit('activeChanged', { gdID, uniqueID });
  }

  /**
   * Edit metadata, offset, or move a song to another GD song ID.
   * @param {string} uniqueID
   * @param {{name?: string, artist?: string, level?: string|null, startOffset?: number|string, gdID?: number|string}} patch
   * @returns {Promise<SongView>}
   */
  async updateSong(uniqueID, patch) {
    const cur = this.#songs.get(uniqueID);
    if (!cur) throw new JukeboxError('not-found', 'Song not found');
    for (const key of Object.keys(patch)) {
      if (!EDITABLE_FIELDS.has(key)) throw new JukeboxError('invalid-field', `Cannot edit "${key}"`);
    }
    const next = { ...cur };
    if ('name' in patch) next.name = requireText(patch.name, 'Song name');
    if ('artist' in patch) next.artist = optionalText(patch.artist) ?? UNKNOWN_ARTIST;
    if ('level' in patch) next.level = optionalText(patch.level);
    if ('startOffset' in patch) next.startOffset = normalizeOffset(patch.startOffset);
    if ('gdID' in patch) next.gdID = normalizeSongID(patch.gdID);

    const moved = next.gdID !== cur.gdID;
    const wasActive = this.#active.get(cur.gdID) === uniqueID;
    await this.#commit({
      songs: { put: [next] },
      ...(moved && wasActive ? { slots: { delete: [cur.gdID] } } : {}),
    });
    this.#songs.set(uniqueID, next);
    this.#emit('updated', { gdID: next.gdID, previousGdID: cur.gdID, uniqueID });
    if (moved && wasActive) {
      this.#active.delete(cur.gdID);
      this.#emit('activeChanged', { gdID: cur.gdID, uniqueID: null });
    }
    return this.#view(next);
  }

  /**
   * Delete one replacement and its audio. If it was active, the song ID falls
   * back to the original audio. Port of Nongs::deleteSong.
   * @param {string} uniqueID
   */
  async deleteSong(uniqueID) {
    const song = this.#songs.get(uniqueID);
    if (!song) throw new JukeboxError('not-found', 'No song found with that ID');
    const wasActive = this.#active.get(song.gdID) === uniqueID;
    await this.#commit({
      songs: { delete: [uniqueID] },
      audio: { delete: [uniqueID] },
      ...(wasActive ? { slots: { delete: [song.gdID] } } : {}),
    });
    this.#songs.delete(uniqueID);
    this.#missing.delete(uniqueID);
    this.#emit('deleted', { gdID: song.gdID, uniqueID });
    if (wasActive) {
      this.#active.delete(song.gdID);
      this.#emit('activeChanged', { gdID: song.gdID, uniqueID: null });
    }
  }

  /**
   * Remove every replacement for a song ID and go back to the original audio.
   * Port of Nongs::deleteAllSongs.
   * @param {number} gdID
   * @returns {Promise<number>} how many songs were removed
   */
  async deleteAllSongs(gdID) {
    gdID = normalizeSongID(gdID);
    const ids = [...this.#songs.values()].filter((s) => s.gdID === gdID).map((s) => s.uniqueID);
    if (!ids.length && !this.#active.has(gdID)) return 0;
    await this.#commit({
      songs: { delete: ids },
      audio: { delete: ids },
      slots: { delete: [gdID] },
    });
    for (const id of ids) {
      this.#songs.delete(id);
      this.#missing.delete(id);
      this.#emit('deleted', { gdID, uniqueID: id });
    }
    if (this.#active.delete(gdID)) this.#emit('activeChanged', { gdID, uniqueID: null });
    return ids.length;
  }

  // ---------------------------------------------------------------- private

  async #commit(ops) {
    try {
      await this.#store.batch(ops);
    } catch (cause) {
      if (cause?.name === 'QuotaExceededError') {
        throw new JukeboxError(
          'storage-full', 'Browser storage is full. Delete some songs and try again.', { cause },
        );
      }
      throw new JukeboxError('storage-error', `Could not save changes: ${cause?.message ?? cause}`, { cause });
    }
  }

  /** Strictly increasing, so "newest first" is deterministic even for same-millisecond imports. */
  #nextTimestamp() {
    let latest = 0;
    for (const s of this.#songs.values()) latest = Math.max(latest, s.addedAt);
    return Math.max(this.#now(), latest + 1);
  }

  #countFor(gdID) {
    let n = 0;
    for (const s of this.#songs.values()) if (s.gdID === gdID) n++;
    return n;
  }

  #view(song) {
    return {
      ...song,
      audioMissing: this.#missing.has(song.uniqueID),
      active: this.#active.get(song.gdID) === song.uniqueID,
    };
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent('change', { detail: { type, ...detail } }));
  }
}
