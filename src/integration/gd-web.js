/**
 * GD-WEB local Jukebox bridge.
 *
 * This module executes on the GD-WEB origin, so its IndexedDB is private to
 * this browser's GD-WEB site data. It reuses Jukebox-Web's song manager and
 * player without sharing storage with the standalone Jukebox-Web website.
 */
import { Player } from '../audio/player.js';
import { probeAudio } from '../audio/probe.js';
import { SongManager } from '../core/songManager.js';
import { IdbStore } from '../storage/idbStore.js';

const DB_NAME = 'gd-web-jukebox-v1';
const rootId = 'gdWebJukebox';
const $ = (tag, props = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'className') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else el.setAttribute(key, value);
  }
  for (const child of children) if (child) el.append(child);
  return el;
};

async function boot() {
  if (window.GDWebJukebox) return;
  const store = await IdbStore.open(DB_NAME);
  const manager = new SongManager({ store, probe: probeAudio });
  await manager.init();
  const player = new Player();
  let panel;

  const style = $('style', { text: `
    #gdJukeboxToggle{position:fixed;left:12px;bottom:12px;z-index:10020;border:1px solid #667085;border-radius:9px;background:#171923;color:#fff;padding:9px 13px;font:600 13px Arial,sans-serif;cursor:pointer}
    #gdJukeboxPanel{position:fixed;left:12px;bottom:56px;z-index:10021;width:min(390px,calc(100vw - 24px));max-height:min(70vh,620px);overflow:auto;box-sizing:border-box;padding:14px;border:1px solid #596273;border-radius:12px;background:#151821;color:#f3f4f6;font:13px/1.45 Arial,sans-serif;box-shadow:0 8px 28px #0009;display:none}
    #gdJukeboxPanel h3{margin:0 0 5px;font-size:17px}#gdJukeboxPanel p{margin:6px 0;color:#b8c0ce}
    #gdJukeboxPanel button,#gdJukeboxPanel label.file{border:1px solid #596273;border-radius:7px;background:#292f3b;color:#fff;padding:7px 10px;cursor:pointer;font:inherit}
    #gdJukeboxPanel button:disabled{opacity:.45;cursor:default}
    #gdJukeboxPanel input[type=file]{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
    #gdJukeboxSongs{display:grid;gap:7px;margin-top:12px}
    .gd-jb-song{display:flex;align-items:center;gap:8px;padding:8px;border:1px solid #343b49;border-radius:8px}
    .gd-jb-meta{min-width:0;flex:1}.gd-jb-name{font-weight:600;overflow-wrap:anywhere}.gd-jb-sub{color:#aab3c2;font-size:11px}
    .gd-jb-actions{display:flex;gap:5px}.gd-jb-actions button{padding:5px 7px}
    #gdJukeboxStatus{min-height:18px;overflow-wrap:anywhere;color:#a7e8bb!important}
  ` });
  document.head.append(style);

  const toggle = $('button', { id: 'gdJukeboxToggle', type: 'button', text: '♫ Jukebox' });
  panel = $('section', { id: 'gdJukeboxPanel', 'aria-label': 'Local Jukebox' });
  const title = $('h3', { text: 'Jukebox — local library' });
  const description = $('p', { text: 'Import audio files for use in your own GD-WEB levels. Songs stay in this browser.' });
  const fileInput = $('input', { type: 'file', accept: 'audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac' });
  const importLabel = $('label', { className: 'file' }, '＋ Import audio');
  importLabel.append(fileInput);
  const status = $('p', { id: 'gdJukeboxStatus', role: 'status', text: 'Loading local library…' });
  const summary = $('p', { id: 'gdJukeboxSummary' });
  const list = $('div', { id: 'gdJukeboxSongs' });
  panel.append(title, description, importLabel, summary, status, list);
  document.body.append(toggle, panel);

  function say(message, error = false) {
    status.textContent = message;
    status.style.color = error ? '#ff9696' : '#a7e8bb';
  }
  function render() {
    const songs = manager.list({ sort: 'recent' });
    summary.textContent = songs.length + ' song' + (songs.length === 1 ? '' : 's') + ' in this browser';
    list.replaceChildren();
    if (!songs.length) {
      list.append($('p', { text: 'No songs imported yet.' }));
      return;
    }
    for (const song of songs) {
      const meta = $('div', { className: 'gd-jb-meta' },
        $('div', { className: 'gd-jb-name', text: song.name }),
        $('div', { className: 'gd-jb-sub', text: song.artist + ' · ' + (song.durationMs / 1000).toFixed(1) + 's' }));
      const play = $('button', { type: 'button', text: player.currentId === song.uniqueID && player.state === 'playing' ? 'Pause' : 'Play' });
      play.addEventListener('click', async () => {
        try {
          if (player.currentId === song.uniqueID && player.state === 'playing') player.pause();
          else if (player.currentId === song.uniqueID && player.state === 'paused') player.resume();
          else {
            await player.load(await manager.getAudio(song.uniqueID), { id: song.uniqueID });
            player.play();
          }
          render();
        } catch (error) { say(error.message, true); }
      });
      const remove = $('button', { type: 'button', text: 'Delete' });
      remove.addEventListener('click', async () => {
        if (!confirm('Delete "' + song.name + '" from this browser?')) return;
        try { await manager.deleteSong(song.uniqueID); say('Song deleted.'); }
        catch (error) { say(error.message, true); }
      });
      list.append($('div', { className: 'gd-jb-song' }, meta, $('div', { className: 'gd-jb-actions' }, play, remove)));
    }
  }

  toggle.addEventListener('click', () => {
    panel.style.display = panel.style.display === 'block' ? 'none' : 'block';
    if (panel.style.display === 'block') render();
  });
  fileInput.addEventListener('change', async () => {
    const files = [...(fileInput.files || [])];
    fileInput.value = '';
    if (!files.length) return;
    let added = 0;
    for (const file of files) {
      say('Importing ' + file.name + '…');
      try { await manager.importSong({ file }); added++; }
      catch (error) { say(file.name + ': ' + error.message, true); }
    }
    if (added) {
      try { await navigator.storage?.persist?.(); } catch (_) {}
      say('Imported ' + added + ' song' + (added === 1 ? '' : 's') + ' into this browser.');
    }
    render();
  });

  manager.addEventListener('change', render);
  player.addEventListener('statechange', render);
  window.GDWebJukebox = Object.freeze({
    version: 1,
    listSongs: () => manager.list({ sort: 'recent' }),
    getSong: (id) => manager.getSong(id),
    getAudio: (id) => manager.getAudio(id),
    importSong: (file, metadata = {}) => manager.importSong({ ...metadata, file }),
    deleteSong: (id) => manager.deleteSong(id),
    player,
    manager
  });
  render();
  say('Local Jukebox ready. Songs are stored only on this GD-WEB site.');
}

boot().catch((error) => {
  console.error('[GD-WEB Jukebox] Startup failed:', error);
  const el = document.createElement('div');
  el.textContent = 'Jukebox could not start: ' + error.message;
  el.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:10030;background:#401d25;color:white;padding:10px;border-radius:8px;font:13px Arial';
  document.body.append(el);
});
