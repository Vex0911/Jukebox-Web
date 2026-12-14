/**
 * GD-WEB bridge for the standalone Jukebox-Web song library.
 *
 * This module runs on the GD-WEB origin, so IndexedDB is local to that
 * deployment/browser. It intentionally imports songs as library-only records
 * (gdID: null): it does not activate global replacements or alter game audio.
 */
import { Player } from '../audio/player.js';
import { probeAudio } from '../audio/probe.js';
import { SongManager } from '../core/songManager.js';
import { IdbStore } from '../storage/idbStore.js';

const STYLE = `
#gdwb-jukebox{position:fixed;left:12px;bottom:12px;z-index:99999;color:#f4f4f4;font:14px/1.4 Arial,sans-serif}
#gdwb-jukebox *{box-sizing:border-box}
#gdwb-jukebox-toggle{border:1px solid #777;border-radius:9px;background:#20242b;color:#fff;padding:10px 14px;cursor:pointer;font-weight:700;box-shadow:0 3px 14px #0008}
#gdwb-jukebox-panel{display:none;width:min(360px,calc(100vw - 24px));max-height:min(65vh,560px);overflow:auto;margin-bottom:8px;padding:14px;border:1px solid #555;border-radius:12px;background:#171a20;box-shadow:0 8px 28px #000b}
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

async function start() {
  if (window.GDWebJukebox) return window.GDWebJukebox;

  const store = await IdbStore.open();
  const manager = new SongManager({ store, probe: probeAudio });
  await manager.init();
  const player = new Player();
  let nowPlaying = null;

  const style = make('style');
  style.textContent = STYLE;
  document.head.append(style);

  const root = make('div', { id: 'gdwb-jukebox' });
  const panel = make('section', { id: 'gdwb-jukebox-panel', 'aria-label': 'Jukebox Web library' });
  const heading = make('h2', {}, 'Jukebox Web');
  const explanation = make('p', { className: 'gdwb-note' },
    'Import personal audio files and preview them here. Level assignment and in-game switching are not connected yet.');
  const fileInput = make('input', { className: 'gdwb-import', type: 'file', accept: 'audio/*,.mp3,.ogg,.wav,.flac,.m4a,.aac,.opus', multiple: '' });
  const status = make('p', { className: 'gdwb-status', role: 'status' });
  const list = make('div', { id: 'gdwb-song-list' });
  panel.append(heading, explanation, fileInput, status, list);
  const toggle = make('button', { id: 'gdwb-jukebox-toggle', type: 'button' }, '♫ Jukebox');
  toggle.addEventListener('click', () => panel.classList.toggle('open'));
  root.append(panel, toggle);
  document.body.append(root);

  function setStatus(message) { status.textContent = message; }

  async function refresh() {
    list.replaceChildren();
    const songs = manager.list({ sort: 'recent' }).filter(song => song.gdID === null);
    if (!songs.length) {
      list.append(make('p', {}, 'No personal songs imported yet.'));
      return;
    }
    for (const song of songs) {
      const row = make('div', { className: 'gdwb-song' });
      const main = make('div', { className: 'gdwb-song-main' });
      main.append(
        make('div', { className: 'gdwb-song-name' }, song.name),
        make('div', { className: 'gdwb-song-meta' }, song.artist + ' · ' + song.filename)
      );
      const play = make('button', { type: 'button' }, nowPlaying === song.uniqueID && player.state === 'playing' ? 'Pause' : 'Preview');
      play.addEventListener('click', async () => {
        try {
          if (nowPlaying === song.uniqueID && player.state === 'playing') {
            player.pause();
            play.textContent = 'Resume';
            return;
          }
          if (nowPlaying === song.uniqueID && player.state === 'paused') {
            await player.context?.resume?.();
            player.resume();
            play.textContent = 'Pause';
            return;
          }
          const blob = await manager.getAudio(song.uniqueID);
          await player.load(blob, { id: song.uniqueID, startOffsetMs: song.startOffset });
          await player.context?.resume?.();
          player.play();
          nowPlaying = song.uniqueID;
          setStatus('Previewing: ' + song.name);
          refresh();
        } catch (error) {
          setStatus(error.message || String(error));
        }
      });
      const remove = make('button', { type: 'button' }, 'Delete');
      remove.addEventListener('click', async () => {
        try {
          if (nowPlaying === song.uniqueID) {
            player.stop();
            player.unload();
            nowPlaying = null;
          }
          await manager.deleteSong(song.uniqueID);
          setStatus('Deleted ' + song.name);
          await refresh();
        } catch (error) { setStatus(error.message || String(error)); }
      });
      row.append(main, play, remove);
      list.append(row);
    }
  }

  fileInput.addEventListener('change', async () => {
    const files = [...(fileInput.files || [])];
    if (!files.length) return;
    fileInput.disabled = true;
    try {
      let imported = 0;
      for (const file of files) {
        await manager.importSong({ file, gdID: null });
        imported++;
      }
      setStatus('Imported ' + imported + ' song' + (imported === 1 ? '' : 's') + '.');
      fileInput.value = '';
      await refresh();
      if (navigator.storage?.persist) {
        try { await navigator.storage.persist(); } catch {}
      }
    } catch (error) {
      setStatus(error.message || String(error));
    } finally {
      fileInput.disabled = false;
    }
  });

  manager.addEventListener('change', refresh);
  const api = {
    manager,
    player,
    listSongs: () => manager.list({ sort: 'recent' }).filter(song => song.gdID === null),
    getSong: id => manager.getSong(id),
    getAudio: id => manager.getAudio(id),
    importSong: file => manager.importSong({ file, gdID: null }),
    deleteSong: id => manager.deleteSong(id),
    open: () => panel.classList.add('open'),
    close: () => panel.classList.remove('open')
  };
  window.GDWebJukebox = api;
  await refresh();
  return api;
}

start().catch(error => {
  console.error('[Jukebox-Web] GD-WEB bridge failed to start:', error);
  const notice = make('div', { style: 'position:fixed;left:12px;bottom:12px;z-index:99999;background:#351b1b;color:white;padding:10px;border-radius:8px;font:13px Arial,sans-serif' },
    'Jukebox failed to start: ' + (error.message || String(error)));
  document.body.append(notice);
});
