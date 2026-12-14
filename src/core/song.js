/**
 * Song metadata helpers.
 *
 * Mirrors `SongMetadata` / `LocalSong` from Fleeym/jukebox (MIT,
 * `jukebox/nong/nong.hpp`): gdID, uniqueID, name, artist, optional level and an
 * integer `startOffset` in milliseconds. Web-only additions are the stored
 * audio info (filename, mimeType, size, durationMs) and `addedAt`.
 *
 * @typedef {object} SongRecord
 * @property {string} uniqueID   random 16-char ID (stable key for audio + slots)
 * @property {number|null} gdID Geometry Dash song ID (negative = built-in; null = standalone library song)
 * @property {string} name
 * @property {string} artist
 * @property {string|null} level optional level name
 * @property {number} startOffset  ms added to the playback position
 * @property {string} filename   original file name
 * @property {string} mimeType
 * @property {number} size       bytes
 * @property {number} durationMs full length of the audio file
 * @property {number} addedAt    epoch ms
 */
import { JukeboxError } from './errors.js';

/** Sanity bound for offsets; far beyond anything useful for a GD level. */
export const MAX_OFFSET_MS = 3_600_000;
export const UNKNOWN_ARTIST = 'Unknown';

/** Trim and strip control characters. Non-strings become ''. */
export function cleanText(value) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
}

/** @returns {string|null} cleaned text, or null when empty */
export function optionalText(value) {
  const t = cleanText(value);
  return t === '' ? null : t;
}

export function requireText(value, label) {
  const t = cleanText(value);
  if (!t) throw new JukeboxError('invalid-metadata', `${label} is empty`);
  return t;
}

/**
 * Parse a start offset (ms). Accepts integers or numeric strings; '' means 0.
 * @returns {number}
 */
export function normalizeOffset(value) {
  const n = typeof value === 'string' ? (value.trim() === '' ? 0 : Number(value)) : value;
  if (!Number.isInteger(n)) {
    throw new JukeboxError('invalid-offset', 'Start offset must be a whole number of milliseconds');
  }
  if (Math.abs(n) > MAX_OFFSET_MS) {
    throw new JukeboxError('invalid-offset', 'Start offset is out of range (max ±1 hour)');
  }
  return n;
}

/** "my_cool-song.final.mp3" -> "my cool-song.final" */
export function stemOf(filename) {
  const base = String(filename ?? '').split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(0, dot) : base).replace(/_+/g, ' ').trim();
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Comparators for the library sort menu. */
export const SORTERS = {
  recent: (a, b) => b.addedAt - a.addedAt || a.uniqueID.localeCompare(b.uniqueID),
  name: (a, b) => collator.compare(a.name, b.name) || a.addedAt - b.addedAt,
  artist: (a, b) => collator.compare(a.artist, b.artist) || collator.compare(a.name, b.name),
};
