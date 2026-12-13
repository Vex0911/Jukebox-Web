import test from 'node:test';
import assert from 'node:assert/strict';
import { parseID3v2, readTags } from '../src/audio/tags.js';

const enc = new TextEncoder();

function syncsafe(n) {
  return [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
}
function u32(n) {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}

/** Build a text frame body: encoding byte + payload bytes. */
function frame(version, id, encByte, payload) {
  const body = [encByte, ...payload];
  const size = version === 4 ? syncsafe(body.length) : u32(body.length);
  return [...enc.encode(id), ...size, 0, 0, ...body];
}

function tag(version, frames, padding = 0) {
  const body = [...frames.flat(), ...new Array(padding).fill(0)];
  return new Uint8Array([0x49, 0x44, 0x33, version, 0, 0, ...syncsafe(body.length), ...body]);
}

const utf16le = (s) => [0xff, 0xfe, ...[...s].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])];

test('ID3v2.3: latin1 title and artist', () => {
  const t = tag(3, [frame(3, 'TIT2', 0, [...enc.encode('Dry Out')]), frame(3, 'TPE1', 0, [...enc.encode('Dex Arson')])], 8);
  assert.deepEqual(parseID3v2(t), { title: 'Dry Out', artist: 'Dex Arson' });
});

test('ID3v2.4: UTF-8, takes the first of several null-separated values', () => {
  const t = tag(4, [
    frame(4, 'TIT2', 3, [...enc.encode('Café')]),
    frame(4, 'TPE1', 3, [...enc.encode('One'), 0, ...enc.encode('Two')]),
  ]);
  assert.deepEqual(parseID3v2(t), { title: 'Café', artist: 'One' });
});

test('ID3v2.3: UTF-16 with BOM', () => {
  const t = tag(3, [frame(3, 'TIT2', 1, utf16le('日本語'))]);
  assert.deepEqual(parseID3v2(t), { title: '日本語' });
});

test('skips unrelated frames and stops at padding', () => {
  const apic = frame(3, 'APIC', 0, new Array(40).fill(7));
  const t = tag(3, [apic, frame(3, 'TIT2', 0, [...enc.encode('After Picture')])], 16);
  assert.deepEqual(parseID3v2(t), { title: 'After Picture' });
});

test('garbage, truncated and non-ID3 input yield {}', () => {
  assert.deepEqual(parseID3v2(new Uint8Array([1, 2, 3])), {});
  assert.deepEqual(parseID3v2(enc.encode('RIFF....WAVEfmt ')), {});
  const t = tag(3, [frame(3, 'TIT2', 0, [...enc.encode('Cut Off Title')])]);
  assert.deepEqual(parseID3v2(t.subarray(0, 18)), {}, 'frame claims more bytes than exist');
});

test('readTags reads the tag from a Blob and ignores non-MP3 data', async () => {
  const t = tag(3, [frame(3, 'TIT2', 0, [...enc.encode('From Blob')])]);
  const blob = new Blob([t, new Uint8Array(100)]);
  assert.deepEqual(await readTags(blob), { title: 'From Blob' });
  assert.deepEqual(await readTags(new Blob(['RIFFxxxxWAVE'])), {});
  assert.deepEqual(await readTags(new Blob([])), {});
});
