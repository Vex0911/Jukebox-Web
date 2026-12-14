import test from 'node:test';
import assert from 'node:assert/strict';
import { SongManager } from '../src/core/songManager.js';
import { MemoryStore } from '../src/storage/memoryStore.js';
import { adjustSongID, builtinTrackNumber, normalizeSongID, randomString } from '../src/core/ids.js';
import { normalizeOffset, stemOf } from '../src/core/song.js';

/** Fake probe: any blob whose text starts with "AUDIO" counts as decodable. */
async function fakeProbe(blob) {
  const head = await blob.slice(0, 5).text();
  if (head !== 'AUDIO') throw new Error('not audio');
  return { durationMs: 1234.4 };
}

function file(name, body = 'AUDIO-bytes') {
  return Object.assign(new Blob([body], { type: 'audio/mpeg' }), { name });
}

async function makeManager(store = new MemoryStore()) {
  let t = 1000;
  const m = new SongManager({ store, probe: fakeProbe, now: () => t++ });
  await m.init();
  return { m, store };
}

const rejects = (promise, code) =>
  assert.rejects(promise, (err) => err.code === code, `expected JukeboxError ${code}`);

test('ids: randomString length/charset, adjustSongID, normalizeSongID', () => {
  const s = randomString(16);
  assert.match(s, /^[0-9A-Za-z]{16}$/);
  assert.notEqual(randomString(16), randomString(16));
  assert.equal(adjustSongID(5, true), -6);
  assert.equal(adjustSongID(5, false), 5);
  assert.equal(adjustSongID(-3, true), -3);
  assert.equal(builtinTrackNumber(-6), 5);
  assert.equal(normalizeSongID(' 123 '), 123);
  assert.throws(() => normalizeSongID('12.5'), { code: 'invalid-id' });
  assert.throws(() => normalizeSongID('abc'), { code: 'invalid-id' });
  assert.throws(() => normalizeSongID(2 ** 31), { code: 'invalid-id' });
});

test('metadata helpers', () => {
  assert.equal(stemOf('C:\\music\\my_cool_song.final.mp3'), 'my cool song.final');
  assert.equal(normalizeOffset(''), 0);
  assert.equal(normalizeOffset('-250'), -250);
  assert.throws(() => normalizeOffset('1.5'), { code: 'invalid-offset' });
  assert.throws(() => normalizeOffset(9e9), { code: 'invalid-offset' });
});

test('import: stores metadata + audio, defaults name from filename', async () => {
  const { m, store } = await makeManager();
  const song = await m.importSong({ gdID: 123456, file: file('cool_track.mp3') });
  assert.equal(song.gdID, 123456);
  assert.equal(song.name, 'cool track');
  assert.equal(song.artist, 'Unknown');
  assert.equal(song.durationMs, 1234);
  assert.equal(song.startOffset, 0);
  assert.equal(song.active, false);
  assert.match(song.uniqueID, /^[0-9A-Za-z]{16}$/);
  assert.equal((await store.audioKeys()).length, 1);
  assert.equal((await m.getAudio(song.uniqueID)).size, 'AUDIO-bytes'.length);
});

test('import: rejects non-audio, empty, and bad input without persisting anything', async () => {
  const { m, store } = await makeManager();
  await rejects(m.importSong({ gdID: 1, file: file('x.txt', 'hello world') }), 'undecodable');
  await rejects(m.importSong({ gdID: 1, file: file('empty.mp3', '') }), 'empty-file');
  await rejects(m.importSong({ gdID: 'nope', file: file('a.mp3') }), 'invalid-id');
  await rejects(m.importSong({ gdID: 1, file: file('a.mp3'), startOffset: 'x' }), 'invalid-offset');
  await rejects(m.importSong({ gdID: 1, file: null }), 'invalid-file');
  assert.equal((await store.getAllSongs()).length, 0);
  assert.equal((await store.audioKeys()).length, 0);
});

test('multiple replacements per song ID, active selection, default fallback', async () => {
  const { m } = await makeManager();
  const a = await m.importSong({ gdID: 10, file: file('a.mp3'), name: 'A' });
  const b = await m.importSong({ gdID: 10, file: file('b.mp3'), name: 'B' });
  await m.importSong({ gdID: 11, file: file('c.mp3'), name: 'C' });
  assert.equal(m.list({ gdID: 10 }).length, 2);
  assert.equal(m.getActiveSong(10), null, 'default (original) is active until chosen');

  await m.setActive(10, a.uniqueID);
  assert.equal(m.getActiveSong(10).uniqueID, a.uniqueID);
  await m.setActive(10, b.uniqueID);
  assert.equal(m.getActiveSong(10).uniqueID, b.uniqueID);
  assert.equal(m.getSong(a.uniqueID).active, false, 'only one active at a time');

  await m.setActive(10, null);
  assert.equal(m.getActiveSong(10), null);
  assert.equal(m.getActiveSong(11), null, 'other IDs untouched');
});

test('setActive rejects unknown songs and songs from another song ID', async () => {
  const { m } = await makeManager();
  const a = await m.importSong({ gdID: 10, file: file('a.mp3') });
  await rejects(m.setActive(10, 'doesNotExist'), 'not-found');
  await rejects(m.setActive(99, a.uniqueID), 'not-found');
});

test('deleting the active song falls back to default and removes its audio', async () => {
  const { m, store } = await makeManager();
  const a = await m.importSong({ gdID: 10, file: file('a.mp3'), activate: true });
  const b = await m.importSong({ gdID: 10, file: file('b.mp3') });
  assert.equal(m.getActiveSong(10).uniqueID, a.uniqueID);
  await m.deleteSong(a.uniqueID);
  assert.equal(m.getActiveSong(10), null);
  assert.deepEqual(await store.audioKeys(), [b.uniqueID]);
  assert.equal((await store.getAllSlots()).length, 0);
  await rejects(m.deleteSong(a.uniqueID), 'not-found');
  await rejects(m.getAudio(a.uniqueID), 'not-found');
});

test('deleteAllSongs clears one song ID only', async () => {
  const { m, store } = await makeManager();
  await m.importSong({ gdID: 10, file: file('a.mp3'), activate: true });
  await m.importSong({ gdID: 10, file: file('b.mp3') });
  const keep = await m.importSong({ gdID: 11, file: file('c.mp3') });
  assert.equal(await m.deleteAllSongs(10), 2);
  assert.equal(await m.deleteAllSongs(10), 0);
  assert.equal(m.list().length, 1);
  assert.equal(m.getActiveSong(10), null);
  assert.deepEqual(await store.audioKeys(), [keep.uniqueID]);
});

test('updateSong: metadata, offset, validation, and moving between song IDs', async () => {
  const { m } = await makeManager();
  const a = await m.importSong({ gdID: 10, file: file('a.mp3'), activate: true });
  const u = await m.updateSong(a.uniqueID, { name: ' New ', artist: '', level: 'Lvl', startOffset: '1500' });
  assert.equal(u.name, 'New');
  assert.equal(u.artist, 'Unknown');
  assert.equal(u.level, 'Lvl');
  assert.equal(u.startOffset, 1500);
  await rejects(m.updateSong(a.uniqueID, { name: '   ' }), 'invalid-metadata');
  await rejects(m.updateSong(a.uniqueID, { startOffset: 1.5 }), 'invalid-offset');
  await rejects(m.updateSong(a.uniqueID, { size: 1 }), 'invalid-field');
  await rejects(m.updateSong('nope', { name: 'x' }), 'not-found');
  assert.equal(m.getSong(a.uniqueID).name, 'New', 'failed updates change nothing');

  const moved = await m.updateSong(a.uniqueID, { gdID: 20 });
  assert.equal(moved.gdID, 20);
  assert.equal(moved.active, false, 'a moved song is not active in its new group');
  assert.equal(m.getActiveSong(10), null, 'old group falls back to default');
});

test('persistence: a fresh manager on the same store sees everything', async () => {
  const store = new MemoryStore();
  const first = (await makeManager(store)).m;
  const a = await first.importSong({ gdID: 10, file: file('a.mp3'), name: 'A', startOffset: 750, activate: true });
  await first.importSong({ gdID: 10, file: file('b.mp3'), name: 'B' });

  const second = (await makeManager(store)).m;
  assert.equal(second.list().length, 2);
  assert.equal(second.getActiveSong(10).uniqueID, a.uniqueID);
  assert.equal(second.getSong(a.uniqueID).startOffset, 750);
  assert.equal((await second.getAudio(a.uniqueID)).size > 0, true);
});

test('recovery: missing audio / dangling active slot fall back to the default', async () => {
  const store = new MemoryStore();
  const first = (await makeManager(store)).m;
  const a = await first.importSong({ gdID: 10, file: file('a.mp3'), activate: true });
  await store.batch({ audio: { delete: [a.uniqueID] } }); // simulate evicted blob

  const second = (await makeManager(store)).m;
  assert.equal(second.getSong(a.uniqueID).audioMissing, true);
  assert.equal(second.getActiveSong(10), null, 'unusable active song is dropped');
  assert.equal((await store.getAllSlots()).length, 0, 'and the slot is repaired on disk');
  await rejects(second.setActive(10, a.uniqueID), 'audio-missing');
  await rejects(second.getAudio(a.uniqueID), 'audio-missing');
});

test('failed write leaves memory and storage unchanged', async () => {
  const store = new MemoryStore();
  const { m } = await makeManager(store);
  const realBatch = store.batch.bind(store);
  store.batch = async () => { throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' }); };
  await rejects(m.importSong({ gdID: 1, file: file('a.mp3') }), 'storage-full');
  assert.equal(m.list().length, 0);
  store.batch = realBatch;
  assert.equal((await store.getAllSongs()).length, 0);
});

test('search, sort and grouping', async () => {
  const { m } = await makeManager();
  await m.importSong({ gdID: 10, file: file('1.mp3'), name: 'Stereo Madness', artist: 'ForeverBound' });
  await m.importSong({ gdID: 10, file: file('2.mp3'), name: 'Remix', artist: 'Someone', level: 'Deadlocked' });
  await m.importSong({ gdID: adjustSongID(3, true), file: file('3.mp3'), name: 'Built In Swap', artist: 'Zed' });

  assert.deepEqual(m.list({ query: 'stereo' }).map((s) => s.name), ['Stereo Madness']);
  assert.deepEqual(m.list({ query: 'dead' }).map((s) => s.name), ['Remix'], 'matches level name');
  assert.deepEqual(m.list({ query: 'someone remix' }).map((s) => s.name), ['Remix'], 'all tokens must match');
  assert.deepEqual(m.list({ query: 'built-in' }).map((s) => s.name), ['Built In Swap']);
  assert.deepEqual(m.list({ query: '10' }).length, 2, 'matches song ID');
  assert.deepEqual(m.list({ sort: 'name' }).map((s) => s.name), ['Built In Swap', 'Remix', 'Stereo Madness']);
  assert.deepEqual(m.list({ sort: 'artist' }).map((s) => s.artist), ['ForeverBound', 'Someone', 'Zed']);
  assert.deepEqual(m.list({ sort: 'recent' }).map((s) => s.name), ['Built In Swap', 'Remix', 'Stereo Madness']);

  const groups = m.groups({ sort: 'name' });
  assert.deepEqual(groups.map((g) => [g.gdID, g.songs.length]), [[-4, 1], [10, 2]]);
  assert.equal(m.stats().songs, 3);
  assert.equal(m.stats().ids, 2);
});

test('change events are emitted for each kind of mutation', async () => {
  const { m } = await makeManager();
  const seen = [];
  m.addEventListener('change', (e) => seen.push(e.detail.type));
  const a = await m.importSong({ gdID: 1, file: file('a.mp3'), activate: true });
  await m.updateSong(a.uniqueID, { name: 'Z' });
  await m.setActive(1, null);
  await m.deleteSong(a.uniqueID);
  assert.deepEqual(seen, ['added', 'activeChanged', 'updated', 'activeChanged', 'deleted']);
});


test('standalone library import: no GD song ID or global replacement slot', async () => {
  const { m, store } = await makeManager();
  const song = await m.importSong({ file: file('space-song.mp3'), name: 'Space Song' });
  assert.equal(song.gdID, null);
  assert.equal(song.name, 'Space Song');
  assert.equal(song.active, false);
  assert.equal(m.list().length, 1);
  assert.equal(m.groups()[0].gdID, null);
  assert.equal(m.stats().ids, 0);
  assert.equal(m.getActiveSong(123), null);
  assert.equal((await store.getAllSlots()).length, 0);
  assert.equal((await m.getAudio(song.uniqueID)).size > 0, true);
});

test('standalone library songs cannot be globally activated', async () => {
  const { m } = await makeManager();
  await rejects(
    m.importSong({ file: file('song.mp3'), activate: true }),
    'invalid-mode',
  );
});
