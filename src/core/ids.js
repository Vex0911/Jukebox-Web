/**
 * Song ID helpers.
 *
 * Ported from Fleeym/jukebox (MIT): `jukebox/utils/random_string.cpp` and
 * `NongManager::adjustSongID` in `jukebox/managers/nong_manager.cpp`.
 * See LICENSE for the original copyright notice.
 */
import { JukeboxError } from './errors.js';

const CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
// Largest multiple of the charset length that fits in a byte; bytes above it
// are rejected so every character is equally likely (no modulo bias).
const BYTE_LIMIT = 256 - (256 % CHARSET.length);

/**
 * Random alphanumeric string, same charset as Jukebox's `random_string`, but
 * backed by the Web Crypto API.
 * @param {number} [length]
 */
export function randomString(length = 16) {
  let out = '';
  while (out.length < length) {
    const bytes = new Uint8Array(length * 2);
    globalThis.crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b < BYTE_LIMIT && out.length < length) out += CHARSET[b % CHARSET.length];
    }
  }
  return out;
}

/**
 * Jukebox stores RobTop's built-in tracks under a negative key so they can
 * never collide with Newgrounds IDs: `-id - 1`. Same convention here.
 * @param {number} id        the ID the user typed (>= 0)
 * @param {boolean} robtop   true when it refers to a built-in GD track
 */
export function adjustSongID(id, robtop) {
  if (!robtop || id < 0) return id;
  return -id - 1;
}

/** @param {number} gdID */
export const isBuiltinID = (gdID) => gdID < 0;

/** Built-in track number for a negative key (inverse of `adjustSongID`). */
export const builtinTrackNumber = (gdID) => -gdID - 1;

/**
 * Validate a song ID coming from UI input or code. Geometry Dash uses 32-bit
 * ints, so that is the accepted range.
 * @param {unknown} raw
 * @returns {number}
 */
export function normalizeSongID(raw) {
  let n = raw;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!/^-?\d+$/.test(s)) throw new JukeboxError('invalid-id', 'Song ID must be a whole number');
    n = Number(s);
  }
  if (!Number.isInteger(n) || n < -2147483648 || n > 2147483647) {
    throw new JukeboxError('invalid-id', 'Song ID must be a whole number');
  }
  return /** @type {number} */ (n);
}
