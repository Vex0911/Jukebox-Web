/**
 * GD-WEB bridge: local audio library + replacements for the 22 main-level songs.
 *
 * RobTop's built-in song enum uses IDs 0-21 for the main levels. SongManager
 * stores built-in replacements under -(songID + 1), so song ID 18 is -19.
 * Only exact, known music filenames are touched; SFX are never targeted.
 */
import { Player } from '../audio/player.js';
import { probeAudio } from '../audio/probe.js';
import { SongManager } from '../core/songManager.js';
import { IdbStore } from '../storage/idbStore.js';

const TARGETS = [
  { id: 0, label: 'Stereo Madness', files: ['stereomadness.mp3'] },
  { id: 1, label: 'Back on Track', files: ['backontrack.mp3'] },
  { id: 2, label: 'Polargeist', files: ['polargeist.mp3'] },
  { id: 3, label: 'Dry Out', files: ['dryout.mp3'] },
  { id: 4, label: 'Base after Base', files: ['baseafterbase.mp3'] },
  { id: 5, label: "Can't Let Go", files: ['cantletgo.mp3'] },
  { id: 6, label: 'Jumper', files: ['jumper.mp3'] },
  { id: 7, label: 'Time Machine', files: ['timemachine.mp3'] },
  { id: 8, label: 'Cycles', files: ['cycles.mp3'] },
  { id: 9, label: 'xStep', files: ['xstep.mp3'] },
  { id: 10, label: 'Clutterfunk', files: ['clutterfunk.mp3'] },
  { id: 11, label: 'Theory of Everything', files: ['theoryofeverything.mp3'] },
  { id: 12, label: 'Electroman Adventures', files: ['electromanadventures.mp3', 'electroman.mp3'] },
  { id: 13, label: 'Clubstep', files: ['clubstep.mp3'] },
  { id: 14, label: 'Electrodynamix', files: ['electrodynamix.mp3'] },
  { id: 15, label: 'Hexagon Force', files: ['hexagonforce.mp3'] },
  { id: 16, label: 'Blast Processing', files: ['blastprocessing.mp3'] },
  { id: 17, label: 'Theory of Everything 2', files: ['theoryofeverything2.mp3'] },
  { id: 18, label: 'Geometrical Dominator', files: ['geometricaldominator.mp3'] },
  { id: 19, label: 'Deadlocked', files: ['deadlocked.mp3'] },
  { id: 20, label: 'Fingerdash', files: ['fingerdash.mp3', 'fingerbang.mp3'] },
  { id: 21, label: 'Dash', files: ['dash.mp3'] }
].map(song => ({ ...song, gdID: -song.id - 1 }));

const STYLE = `
#gdwb-jukebox{position:fixed;left:12px;bottom:12px;z-index:99999;color:#f4f4f4;font:14px/1.4 Arial,sans-serif}
#gdwb-jukebox *{box-sizing:border-box}
#gdwb-jukebox-toggle{border:1px solid #777;border-radius:9px;background:#20242b;color:#fff;padding:10px 14px;cursor:pointer;font-weight:700;box-shadow:0 3px 14px #0008}
#gdwb-jukebox-panel{display:none;width:min(420px,calc(100vw - 24px));max-height:min(75vh,650px);overflow:auto;margin-bottom:8px;padding:14px;border:1px solid #555;border-radius:12px;background:#171a20;box-shadow:0 8px 28px #000b}
#gdwb-jukebox-panel.open{display:block}
#gdwb-jukebox-panel h2{font-size:17px;margin:0 0 10px}
#gdwb-jukebox-panel p{color:#b9c0cc;margin:6px 0}
#gdwb-jukebox-panel button,#gdwb-jukebox-panel input,#gdwb-jukebox-panel select{font:inherit}
#gdwb-jukebox-panel button,#gdwb-jukebox-panel select{cursor:pointer;border:1px solid #596273;border-radius:7px;background:#29313d;color:#fff;padding:7px 9px}
#gdwb-jukebox-panel button:disabled{opacity:.45;cursor:default}
#gdwb-jukebox-panel .gdwb-import{display:block;width:100%;margin:10px 0;padding:10px;border:1px dashed #78869a;border-radius:8px;color:#fff}
#gdwb-jukebox-panel .gdwb-target,#gdwb-jukebox-panel .gdwb-custom-id{display:block;width:100%;margin:8px 0;padding:9px;border:1px solid #596273;border-radius:7px;background:#202630;color:#fff}
#gdwb-jukebox-panel .gdwb-song{display:flex;align-items:center;gap:7px;padding:9px 0;border-top:1px solid #343a45}
#gdwb-jukebox-panel .gdwb-song-main{min-width:0;flex:1}
#gdwb-jukebox-panel .gdwb-song-name{overflow-wrap:anywhere;font-weight:700}
#gdwb-jukebox-panel .gdwb-song-meta{font-size:12px;color:#aeb7c4}
#gdwb-jukebox-panel .gdwb-status{min-height:20px;color:#9ed8a8}
#gdwb-jukebox-panel .gdwb-note{font-size:12px;color:#aeb7c4}
`;

function make(tag, attrs = {}, text = '') {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'className') el.className = value;
    else el.setAttribute(key, value);
  }
  if (text) el.textContent = text;
  return el;
}
function basename(path) {
  return String(path || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
}
function storageIDForSound(sound) {
  const file = basename(sound?.name);
  const builtin = TARGETS.find(target => target.files.includes(file));
  if (builtin) return builtin.gdID;
  // GD stores downloaded custom songs as <Newgrounds song ID>.mp3.
  const match = /^([1-9]\d*)\.mp3$/.exec(file);
  return match ? Number(match[1]) : null;
}

async function start() {
  if (window.GDWebJukebox) return window.GDWebJukebox;

  const store = await IdbStore.open();
  const manager = new SongManager({ store, probe: probeAudio });
  await manager.init();
  const previewPlayer = new Player();
  let previewing = null;
  let selectedSongID = 18;
  let customSongID = '';
  let customMode = false;
  let loadGeneration = 0;
  const replacementBuffers = new Map();
  const originals = new Map();

  const style = make('style');
  style.textContent = STYLE;
  document.head.append(style);

  const root = make('div', { id: 'gdwb-jukebox' });
  const panel = make('section', { id: 'gdwb-jukebox-panel', 'aria-label': 'Jukebox Web library' });
  const heading = make('h2', {}, 'Jukebox Web');
  const explanation = make('p', { className: 'gdwb-note' },
    'Use replacements for the 22 built-in songs, or bind a local song to a custom song ID used by a level in the editor.');
  const targetSelect = make('select', { className: 'gdwb-target', 'aria-label': 'Song target' });
  for (const target of TARGETS) {
    const option = make('option', { value: String(target.id) }, target.label);
    if (target.id === selectedSongID) option.selected = true;
    targetSelect.append(option);
  }
  targetSelect.append(make('option', { value: 'custom' }, 'Custom song ID (Editor)'));
  const customIDInput = make('input', {
    className: 'gdwb-custom-id', type: 'number', min: '1', max: '2147483647', step: '1',
    placeholder: 'Enter the custom song ID used in Level Settings',
    'aria-label': 'Custom song ID'
  });
  customIDInput.hidden = true;
  const fileInput = make('input', { className: 'gdwb-import', type: 'file', accept: 'audio/*,.mp3,.ogg,.wav,.flac,.m4a,.aac,.opus' });
  const status = make('p', { className: 'gdwb-status', role: 'status' }, 'Waiting for the game audio engine…');
  const list = make('div', { id: 'gdwb-song-list' });
  const editorNote = make('p', { className: 'gdwb-note' },
    'Editor: choose Custom song ID here, import the audio, then enter that same ID in the level editor song settings and press Use. The level saves its song ID; Jukebox supplies the matching local audio.');
  panel.append(heading, explanation, targetSelect, customIDInput, editorNote, fileInput, status, list);
  const toggle = make('button', { id: 'gdwb-jukebox-toggle', type: 'button' }, '♫ Jukebox');
  toggle.addEventListener('click', () => panel.classList.toggle('open'));
  root.append(panel, toggle);
  document.body.append(root);

  function setStatus(message, error = false) {
    status.textContent = message;
    status.style.color = error ? '#ff9999' : '#9ed8a8';
  }
  function selectedTarget() {
    if (customMode) {
      const id = Number(customSongID);
      if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) {
        return { id: null, gdID: null, label: 'Custom song', files: [] };
      }
      return { id: null, gdID: id, label: 'Custom song ID ' + id, files: [id + '.mp3'] };
    }
    return TARGETS.find(target => target.id === selectedSongID) || TARGETS[18];
  }
  function gameContext() {
    return window.Module && (window.Module.gdAudioContext ||
      (window.Module.__gdAudio && window.Module.__gdAudio.ctx));
  }
  function restoreOriginals() {
    for (const [id, entry] of originals) {
      const sound = window.Module?.__gdAudio?.sounds?.[id];
      if (sound && sound.buf === entry.applied) {
        sound.buf = entry.buf;
        sound.len = entry.len;
      }
    }
    originals.clear();
  }
  function applyToLoadedSounds() {
    const sounds = window.Module?.__gdAudio?.sounds;
    if (!sounds) return 0;
    let applied = 0;
    for (const id of Object.keys(sounds)) {
      const sound = sounds[id];
      if (!sound) continue;
      const storageID = storageIDForSound(sound);
      const buffer = storageID === null ? null : replacementBuffers.get(storageID);
      if (!buffer) continue;
      if (!originals.has(id)) originals.set(id, { buf: sound.buf, len: sound.len, applied: null });
      const original = originals.get(id);
      sound.buf = buffer;
      sound.len = Math.round(buffer.duration * 1000);
      original.applied = buffer;
      applied++;
    }
    return applied;
  }
  async function loadActiveReplacements() {
    const generation = ++loadGeneration;
    restoreOriginals();
    replacementBuffers.clear();
    const ctx = gameContext();
    if (!ctx) {
      setStatus('Your replacements are saved. Waiting for the game audio context…');
      return 0;
    }
    let loaded = 0;
    const storageIDs = [...new Set(manager.list({ sort: 'recent' })
      .map(song => song.gdID).filter(id => Number.isInteger(id)))];
    for (const storageID of storageIDs) {
      const active = manager.getActiveSong(storageID);
      if (!active) continue;
      const target = TARGETS.find(item => item.gdID === storageID);
      const label = target ? target.label : 'Custom song ID ' + storageID;
      try {
        const blob = await manager.getAudio(active.uniqueID);
        const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
        if (generation !== loadGeneration) return 0;
        replacementBuffers.set(storageID, decoded);
        loaded++;
      } catch (error) {
        if (generation === loadGeneration) setStatus(label + ': ' + (error.message || String(error)), true);
      }
    }
    if (generation !== loadGeneration) return 0;
    const count = applyToLoadedSounds();
    const active = manager.getActiveSong(selectedTarget().gdID);
    setStatus(active
      ? selectedTarget().label + ' → ' + active.name + '. ' + loaded + ' active replacement(s) loaded; ' + count + ' matching game sound record(s) updated. Restart the level.'
      : selectedTarget().label + ' is using its original music. Choose an imported song below or import a file.');
    return count;
  }

  async function refresh() {
    list.replaceChildren();
    const songs = manager.list({ sort: 'recent' });
    const target = selectedTarget();
    if (target.gdID === null) {
      list.append(make('p', {}, 'Enter a valid custom song ID to view or import its replacement.'));
      return;
    }
    const matching = songs.filter(song => song.gdID === target.gdID);
    if (!matching.length) {
      list.append(make('p', {}, 'No imported replacements for ' + selectedTarget().label + ' yet.'));
      return;
    }
    for (const song of matching) {
      const row = make('div', { className: 'gdwb-song' });
      const main = make('div', { className: 'gdwb-song-main' });
      const active = manager.getActiveSong(selectedTarget().gdID)?.uniqueID === song.uniqueID;
      main.append(
        make('div', { className: 'gdwb-song-name' }, song.name + (active ? ' ✓ Active' : '')),
        make('div', { className: 'gdwb-song-meta' }, song.artist + ' · ' + song.filename)
      );
      const preview = make('button', { type: 'button' }, previewing === song.uniqueID && previewPlayer.state === 'playing' ? 'Pause' : 'Preview');
      preview.addEventListener('click', async () => {
        try {
          if (previewing === song.uniqueID && previewPlayer.state === 'playing') {
            previewPlayer.pause();
            preview.textContent = 'Resume';
          } else if (previewing === song.uniqueID && previewPlayer.state === 'paused') {
            await previewPlayer.context?.resume?.();
            previewPlayer.resume();
            preview.textContent = 'Pause';
          } else {
            const blob = await manager.getAudio(song.uniqueID);
            await previewPlayer.load(blob, { id: song.uniqueID, startOffsetMs: song.startOffset });
            await previewPlayer.context?.resume?.();
            previewPlayer.play();
            previewing = song.uniqueID;
            await refresh();
          }
        } catch (error) { setStatus(error.message || String(error), true); }
      });
      const activate = make('button', { type: 'button' }, active ? 'Active' : 'Use');
      activate.disabled = active;
      activate.addEventListener('click', async () => {
        try {
          await manager.setActive(selectedTarget().gdID, song.uniqueID);
          await loadActiveReplacements();
          await refresh();
        } catch (error) { setStatus(error.message || String(error), true); }
      });
      const remove = make('button', { type: 'button' }, 'Delete');
      remove.addEventListener('click', async () => {
        try {
          if (previewing === song.uniqueID) {
            previewPlayer.stop();
            previewPlayer.unload();
            previewing = null;
          }
          await manager.deleteSong(song.uniqueID);
          await loadActiveReplacements();
          await refresh();
        } catch (error) { setStatus(error.message || String(error), true); }
      });
      row.append(main, preview, activate, remove);
      list.append(row);
    }
  }

  targetSelect.addEventListener('change', async () => {
    customMode = targetSelect.value === 'custom';
    customIDInput.hidden = !customMode;
    if (!customMode) selectedSongID = Number(targetSelect.value);
    await refresh();
    const target = selectedTarget();
    const active = target.gdID === null ? null : manager.getActiveSong(target.gdID);
    setStatus(target.gdID === null
      ? 'Enter the custom song ID used by your editor level.'
      : active
        ? target.label + ' replacement: ' + active.name + '. Restart the level if it is already running.'
        : target.label + ' is using its original music.');
  });
  customIDInput.addEventListener('input', async () => {
    customSongID = customIDInput.value.trim();
    await refresh();
    const target = selectedTarget();
    if (target.gdID !== null) {
      const active = manager.getActiveSong(target.gdID);
      setStatus(active
        ? target.label + ' replacement: ' + active.name + '.'
        : target.label + ' has no replacement yet. Import an audio file below.');
    }
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    fileInput.disabled = true;
    const target = selectedTarget();
    if (target.gdID === null) {
      setStatus('Choose a valid custom song ID before importing.', true);
      fileInput.value = '';
      fileInput.disabled = false;
      return;
    }
    setStatus('Importing ' + file.name + ' for ' + target.label + '…');
    try {
      const song = await manager.importSong({ file, gdID: target.gdID, activate: true });
      fileInput.value = '';
      await loadActiveReplacements();
      setStatus('Imported and activated ' + song.name + ' for ' + target.label + '. Restart the level to hear it.');
      await refresh();
      if (navigator.storage?.persist) {
        try { await navigator.storage.persist(); } catch {}
      }
    } catch (error) {
      setStatus(error.message || String(error), true);
    } finally {
      fileInput.disabled = false;
    }
  });

  manager.addEventListener('change', async event => {
    if (event.detail?.type === 'activeChanged' || event.detail?.type === 'deleted' || event.detail?.type === 'updated') {
      await loadActiveReplacements();
    }
    await refresh();
  });

  const monitor = window.setInterval(() => {
    if (replacementBuffers.size) applyToLoadedSounds();
    else if (manager.list({ sort: 'recent' }).some(song => Number.isInteger(song.gdID) && manager.getActiveSong(song.gdID)) && gameContext()) loadActiveReplacements();
  }, 1000);

  const api = {
    targets: TARGETS.map(({ id, gdID, label, files }) => ({ songID: id, gdID, label, files: [...files] })),
    targetSongId: selectedSongID,
    get targetStorageId() { return selectedTarget().gdID; },
    get targetSoundName() { return selectedTarget().files[0]; },
    manager,
    previewPlayer,
    listSongs: () => manager.list({ sort: 'recent' }),
    getActiveSong: (songID = selectedSongID) => manager.getActiveSong(-Number(songID) - 1),
    getActiveCustomSong: id => manager.getActiveSong(Number(id)),
    activate: async (id, songID = selectedSongID) => {
      const target = TARGETS.find(item => item.id === Number(songID));
      if (!target) throw new Error('Unknown official level song ID');
      await manager.setActive(target.gdID, id);
      return loadActiveReplacements();
    },
    clearReplacement: async (songID = selectedSongID) => {
      const target = TARGETS.find(item => item.id === Number(songID));
      if (!target) throw new Error('Unknown official level song ID');
      await manager.setActive(target.gdID, null);
      return loadActiveReplacements();
    },
    activateCustomSong: async (songID, uniqueID) => {
      const id = Number(songID);
      if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw new Error('Invalid custom song ID');
      await manager.setActive(id, uniqueID);
      return loadActiveReplacements();
    },
    clearCustomSong: async songID => {
      const id = Number(songID);
      if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw new Error('Invalid custom song ID');
      await manager.setActive(id, null);
      return loadActiveReplacements();
    },
    open: () => panel.classList.add('open'),
    close: () => panel.classList.remove('open'),
    applyToLoadedSounds,
    destroy: () => { window.clearInterval(monitor); restoreOriginals(); }
  };
  Object.defineProperty(api, 'targetSongId', { get: () => selectedSongID });
  window.GDWebJukebox = api;
  await loadActiveReplacements();
  await refresh();
  return api;
}

function boot() {
  start().catch(error => {
    console.error('[Jukebox-Web] GD-WEB bridge failed to start:', error);
    const notice = make('div', { style: 'position:fixed;left:12px;bottom:12px;z-index:99999;background:#351b1b;color:white;padding:10px;border-radius:8px;font:13px Arial,sans-serif' },
      'Jukebox failed to start: ' + (error.message || String(error)));
    document.body.append(notice);
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();
