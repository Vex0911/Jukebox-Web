/**
 * Minimal ID3v2 reader: extracts only the title and artist text frames so an
 * imported MP3 gets a sensible name without typing. Supports ID3v2.2, 2.3 and
 * 2.4. Anything unexpected yields `{}`; callers fall back to the file name.
 * Web-only addition (Jukebox asked the user to type name and artist).
 */

const MAX_TAG_BYTES = 16 * 1024 * 1024;

const syncsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u24 = (b, o) => (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));

/** @param {Uint8Array} data  first byte of `data` is the first byte of the frame body */
function decodeText(data) {
  if (data.length < 2) return '';
  const enc = data[0];
  let body = data.subarray(1);
  let text;
  if (enc === 1 || enc === 2) {
    let label = 'utf-16be';
    if (enc === 1 && body.length >= 2) {
      if (body[0] === 0xff && body[1] === 0xfe) { label = 'utf-16le'; body = body.subarray(2); }
      else if (body[0] === 0xfe && body[1] === 0xff) { body = body.subarray(2); }
    }
    text = new TextDecoder(label).decode(body);
  } else if (enc === 3) {
    text = new TextDecoder('utf-8').decode(body);
  } else {
    text = new TextDecoder('iso-8859-1').decode(body);
  }
  // ID3v2.4 may hold several null-separated values; keep the first.
  return text.split('\u0000').find((s) => s.trim() !== '')?.trim() ?? '';
}

/**
 * @param {Uint8Array} bytes  buffer starting at the "ID3" header
 * @returns {{title?: string, artist?: string}}
 */
export function parseID3v2(bytes) {
  if (bytes.length < 10 || ascii(bytes, 0, 3) !== 'ID3') return {};
  const version = bytes[3];
  if (version < 2 || version > 4) return {};
  const flags = bytes[5];
  const end = Math.min(bytes.length, 10 + syncsafe(bytes, 6));
  let pos = 10;
  if (version >= 3 && flags & 0x40 && pos + 4 <= end) {
    pos += version === 4 ? syncsafe(bytes, pos) : u32(bytes, pos) + 4; // skip extended header
  }
  const out = {};
  const headerLen = version === 2 ? 6 : 10;
  while (pos + headerLen <= end) {
    if (bytes[pos] === 0) break; // padding
    const id = ascii(bytes, pos, version === 2 ? 3 : 4);
    const size = version === 2 ? u24(bytes, pos + 3) : version === 4 ? syncsafe(bytes, pos + 4) : u32(bytes, pos + 4);
    pos += headerLen;
    if (size <= 0 || pos + size > end) break;
    if (id === 'TIT2' || id === 'TT2') out.title ??= decodeText(bytes.subarray(pos, pos + size));
    else if (id === 'TPE1' || id === 'TP1') out.artist ??= decodeText(bytes.subarray(pos, pos + size));
    pos += size;
  }
  if (!out.title) delete out.title;
  if (!out.artist) delete out.artist;
  return out;
}

/**
 * Read the ID3v2 tag at the start of a Blob, if any.
 * @param {Blob} blob
 * @returns {Promise<{title?: string, artist?: string}>}
 */
export async function readTags(blob) {
  try {
    const head = new Uint8Array(await blob.slice(0, 10).arrayBuffer());
    if (head.length < 10 || ascii(head, 0, 3) !== 'ID3') return {};
    const total = Math.min(10 + syncsafe(head, 6), MAX_TAG_BYTES);
    return parseID3v2(new Uint8Array(await blob.slice(0, total).arrayBuffer()));
  } catch {
    return {};
  }
}
