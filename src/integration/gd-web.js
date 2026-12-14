/**
 * GD-WEB bridge: local audio library + a first built-in song replacement.
 *
 * The SongManager stores RobTop built-in tracks using negative IDs:
 *   storage ID = -trackNumber - 1
 * Geometrical Dominator is built-in track 18, so its storage ID is -19.
 *
 * This first playback hook updates the matching decoded game sound record.
 * A source node that already has its buffer assigned is not changed; restart
 * the level after activating/replacing a track.
 */
import { Player } from '../audio/player.js';
import { probeAudio } from '../audio/probe.js';
import { SongManager } from '../core/songManager.js';
import { IdbStore } from '../storage/idbStore.js';

const TARGET = {
  gdID: -19,
  trackNumber: 18,
  label: 'Geometrical Dominator',
  filename: 'geometricaldominator.mp3'
};

const STYLE = `
#gdwb-jukebox{position:fixed;left:12px;bottom:12px;z-index:99999;color:#f4f4f4;font:14px/1.4 Arial,sans-serif}
#gdwb-jukebox *{box-sizing:border-box}
#gdwb-jukebox-toggle{border:1px solid #777;border-radius:9px;background:#20242b;color:#fff;padding:10px 14px;cursor:pointer;font-weight:700;box-shadow:0 3px 14px #0008}
#gdwb-jukebox-panel{display:none;width:min(390px,calc(100vw - 24px));max-height:min(70vh,600px);overflow:auto;margin-bottom:8px;padding:14px;border:1px solid #555;border-radius:12px;background:#171a20;box-shadow:0 8px 28px #000b}
#gdwb-jukebox-panel.open{display:block}
#gdwb-jukebox-panel h2{font-size:17px;margin:0 0 10px}
#gdwb-jukebox-panel p{color:#b9c0cc;margin:6px 0}
#gdwb-jukebox-panel button,#gdwb-jukebox-panel input{font:inherit}
#gdwb-jukebox-panel button{cursor:pointer;border:1px solid #596273;border-radius:7px;background:#29313d;color:#fff;padding:6px 9px}
#gdwb-jukebox-panel button:disabled{opacity:.45;cursor:default}
#gdwb-jukebox-panel .gdwb-import{display:block;width:100%;margin:10px 0;padding:10px;border:1px dashed #78869a;border-radius:8px}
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

async function start() {
  if (window.GDWebJukebox) return window.GDWebJukebox;

  const store = await IdbStore.open();
  const manager = new SongManager({ store, probe: probeAudio });
  await manager.init();
  const previewPlayer = new Player();
  let previewing = null;
  let replacementBuffer = null;
  let replacementID = null;
  let loadGeneration = 0;
  const originals = new Map();

  const style = make('style');
  style.textContent = STYLE;
  document.head.append(style);

  const root = make('div', { id: 'gdwb-jukebox' });
  const panel = make('section', { id: 'gdwb-jukebox-panel', 'aria-label': 'Jukebox Web library' });
  const heading = make('h2', {}, 'Jukebox Web');
  const explanation = make('p', { className: 'gdwb-note' },
    'Global test replacement: Geometrical Dominator (#18). Import a file, then activate it. Restart the level to hear the change.');
  const fileInput = make('input', { className: 'gdwb-import', type: 'file', accept: 'audio/*,.mp3,.ogg,.wav,.flac,.m4a,.aac,.opus' });
  const status = make('p', { className: 'gdwb-status', role: 'status' }, 'Waiting for the game audio engine…');
  const list = make('div', { id: 'gdwb-song-list' });
  panel.append(heading, explanation, fileInput, status, list);
  const toggle = make('button', { id: 'gdwb-jukebox-toggle', type: 'button' }, '♫ Jukebox');
  toggle.addEventListener('click', () => panel.classList.toggle('open'));
  root.append(panel, toggle);
  document.body.append(root);

  function setStatus(message, error = false) {
    status.textContent = message;
    status.style.color = error ? '#ff9999' : '#9ed8a8';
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
    if (!sounds || !replacementBuffer) return 0;
    let applied = 0;
    for (const id of Object.keys(sounds)) {
      const sound = sounds[id];
      if (!sound || basename(sound.name) !== TARGET.filename) continue;
      if (!originals.has(id)) originals.set(id, { buf: sound.buf, len: sound.len, applied: null });
      const original = originals.get(id);
      sound.buf = replacementBuffer;
      sound.len = Math.round(replacementBuffer.duration * 1000);
      original.applied = replacementBuffer;
      applied++;
    }
    return applied;
  }

  async function loadActiveReplacement() {
    const generation = ++loadGeneration;
    const active = manager.getActiveSong(TARGET.gdID);
    restoreOriginals();
    replacementBuffer = null;
    replacementID = active?.uniqueID ?? null;
    if (!active) {
      setStatus('No replacement active. The original Geometrical Dominator music is selected.');
      return 0;
    }
    const ctx = gameContext();
    if (!ctx) {
      setStatus('Replacement is saved, but the game audio context is not ready yet.');
      return 0;
    }
    try {
      const blob = await manager.getAudio(active.uniqueID);
      const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
      if (generation !== loadGeneration) return 0;
      replacementBuffer = decoded;
      const count = applyToLoadedSounds();
      setStatus(count
        ? 'Active: ' + active.name + '. Applied to ' + count + ' loaded game sound record(s). Restart the level.'
        : 'Active: ' + active.name + '. Waiting for the Geometrical Dominator sound to load; enter/restart the level.');
      return count;
    } catch (error) {
      if (generation === loadGeneration) setStatus(error.message || String(error), true);
      return 0;
    }
  }

  async function refresh() {
    list.replaceChildren();
    const songs = manager.list({ sort: 'recent' });
    if (!songs.length) {
      list.append(make('p', {}, 'No songs imported yet.'));
      return;
    }
    for (const song of songs) {
      const row = make('div', { className: 'gdwb-song' });
      const main = make('div', { className: 'gdwb-song-main' });
      const isTargetSong = song.gdID === TARGET.gdID;
      const active = isTargetSong && manager.getActiveSong(TARGET.gdID)?.uniqueID === song.uniqueID;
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
          if (!isTargetSong) await manager.updateSong(song.uniqueID, { gdID: TARGET.gdID });
          await manager.setActive(TARGET.gdID, song.uniqueID);
          await loadActiveReplacement();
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
          await loadActiveReplacement();
          await refresh();
        } catch (error) { setStatus(error.message || String(error), true); }
      });
      row.append(main, preview, activate, remove);
      list.append(row);
    }
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    fileInput.disabled = true;
    setStatus('Importing and decoding ' + file.name + '…');
    try {
      const song = await manager.importSong({ file, gdID: TARGET.gdID, activate: true });
      fileInput.value = '';
      await loadActiveReplacement();
      setStatus('Imported and activated ' + song.name + '. Restart Geometrical Dominator to hear it.');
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
    if (event.detail?.type === 'activeChanged' || event.detail?.type === 'deleted') {
      await loadActiveReplacement();
    }
    await refresh();
  });

  // Sound records can be populated after this module starts. Re-apply only to
  // the exact target filename; never touch SFX or other built-in tracks.
  const monitor = window.setInterval(() => {
    if (replacementBuffer) applyToLoadedSounds();
    else if (manager.getActiveSong(TARGET.gdID) && gameContext()) loadActiveReplacement();
  }, 1000);

  const api = {
    targetSongId: TARGET.trackNumber,
    targetStorageId: TARGET.gdID,
    targetSoundName: TARGET.filename,
    manager,
    previewPlayer,
    listSongs: () => manager.list({ sort: 'recent' }),
    getActiveSong: () => manager.getActiveSong(TARGET.gdID),
    activate: async id => { await manager.setActive(TARGET.gdID, id); return loadActiveReplacement(); },
    clearReplacement: async () => { await manager.setActive(TARGET.gdID, null); return loadActiveReplacement(); },
    open: () => panel.classList.add('open'),
    close: () => panel.classList.remove('open'),
    applyToLoadedSounds,
    destroy: () => { window.clearInterval(monitor); restoreOriginals(); }
  };
  window.GDWebJukebox = api;
  await loadActiveReplacement();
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
