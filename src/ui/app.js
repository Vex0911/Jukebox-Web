/**
 * App wiring: connects the SongManager, the Player and the DOM.
 * Contains no song logic of its own - that lives in src/core.
 */
import { Player } from '../audio/player.js';
import { mountAccountPanel } from '../auth/account.js';
import { mountSharedSongs } from '../sharing/sharedSongs.js';
import { probeAudio } from '../audio/probe.js';
import { adjustSongID, normalizeSongID } from '../core/ids.js';
import { SongManager } from '../core/songManager.js';
import { IdbStore } from '../storage/idbStore.js';
import { MemoryStore } from '../storage/memoryStore.js';
import { h } from './dom.js';
import { openEditDialog } from './editDialog.js';
import { formatBytes, formatSongID } from './format.js';
import { mountPlayerBar } from './playerBar.js';
import { renderLibrary } from './songList.js';

const $ = (id) => document.getElementById(id);

export async function startApp() {
  const accountClientPromise = mountAccountPanel($('account-panel')).catch((error) => {
    console.error('Account panel failed:', error);
    return null;
  });
  // ---- storage: IndexedDB, or a loudly-flagged in-memory fallback ----------
  let store;
  try {
    store = await IdbStore.open();
  } catch (err) {
    console.warn('IndexedDB unavailable, falling back to memory:', err);
    store = new MemoryStore();
    $('banner').textContent =
      'Browser storage is unavailable here (private mode?). Songs will be lost when you close this tab.';
    $('banner').hidden = false;
  }

  const manager = new SongManager({ store, probe: probeAudio });
  await manager.init();
  const accountClient = await accountClientPromise;
  if (accountClient) mountSharedSongs($('shared-songs-root'), accountClient, manager);
  else $('shared-songs-root').textContent = 'Shared songs are unavailable because the account service did not load.';
  const player = new Player();
  const playerBar = mountPlayerBar($('player-bar'), player, (id) => manager.getSong(id));

  // Debug / integration handle. The GD-WEB bridge will import the modules
  // directly; this exists so the page can be inspected from the console.
  window.jukeboxWeb = { manager, player, store };

  const view = { query: '', sort: 'recent' };
  let staged = [];

  // ---- toasts ---------------------------------------------------------------
  function toast(message, kind = 'info') {
    const el = h('div', { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status' }, message);
    $('toasts').append(el);
    setTimeout(() => el.remove(), kind === 'error' ? 9000 : 4500);
  }
  const reportError = (err) => toast(err?.message ?? String(err), 'error');

  // ---- library --------------------------------------------------------------
  function renderAll() {
    const stats = manager.stats();
    renderLibrary($('song-list'), {
      groups: manager.groups(view),
      totalSongs: stats.songs,
      nowPlayingId: player.currentId,
      playing: player.state === 'playing',
      handlers,
    });
    $('summary').textContent = stats.songs
      ? `${stats.songs} song${stats.songs === 1 ? '' : 's'}${stats.ids ? ` across ${stats.ids} GD song ID${stats.ids === 1 ? '' : 's'}` : ' in your personal library'} · ${formatBytes(stats.bytes)}`
      : 'No songs yet';
    updateStorageInfo();
  }

  async function togglePreview(song) {
    try {
      if (player.currentId === song.uniqueID) {
        if (player.state === 'playing') return player.pause();
        if (player.state === 'paused') return player.resume();
        return player.play(0);
      }
      const blob = await manager.getAudio(song.uniqueID);
      await player.load(blob, { id: song.uniqueID, startOffsetMs: song.startOffset });
      player.play(0);
    } catch (err) {
      reportError(err);
    }
  }

  const handlers = {
    onTogglePreview: togglePreview,
    onUse: (gdID, uniqueID) => manager.setActive(gdID, uniqueID).catch(reportError),
    onEdit: (song) => openEditDialog($('edit-dialog'), song, async (patch) => {
      await manager.updateSong(song.uniqueID, patch);
      toast('Saved changes');
    }),
    onDelete: async (song) => {
      if (!confirm(`Delete "${song.name}"? This removes its audio from this browser.`)) return;
      try { await manager.deleteSong(song.uniqueID); toast(`Deleted "${song.name}"`); } catch (err) { reportError(err); }
    },
    onDeleteAll: async (gdID) => {
      if (!confirm(`Delete every replacement for ${formatSongID(gdID)}? The original audio will be used again.`)) return;
      try {
        const n = await manager.deleteAllSongs(gdID);
        toast(`Deleted ${n} song${n === 1 ? '' : 's'}`);
      } catch (err) { reportError(err); }
    },
    onOffset: async (song, value) => {
      try { await manager.updateSong(song.uniqueID, { startOffset: value }); } catch (err) { reportError(err); renderAll(); }
    },
  };

  manager.addEventListener('change', (e) => {
    const { type, uniqueID } = e.detail;
    if (type === 'deleted') player.evict(uniqueID);
    if (type === 'updated' && uniqueID === player.currentId) {
      player.setStartOffset(manager.getSong(uniqueID).startOffset);
    }
    renderAll();
    playerBar.repaint();
  });
  player.addEventListener('statechange', renderAll);

  // ---- search / sort --------------------------------------------------------
  $('search').addEventListener('input', (e) => { view.query = e.target.value; renderAll(); });
  $('sort').addEventListener('change', (e) => { view.sort = e.target.value; renderAll(); });

  // ---- import form ----------------------------------------------------------
  const fileInput = $('import-files');
  const dropzone = $('dropzone');
  const importMode = $('import-mode');
  const gdTargetFields = $('gd-target-fields');
  const activateField = $('activate-field');

  function syncImportMode() {
    const libraryOnly = importMode.value === 'library';
    gdTargetFields.hidden = libraryOnly;
    activateField.hidden = libraryOnly;
  }
  importMode.addEventListener('change', syncImportMode);
  syncImportMode();

  function stage(files) {
    staged = staged.concat(files);
    renderStaged();
  }
  function renderStaged() {
    $('staged').replaceChildren(...staged.map((file, i) =>
      h('li', {},
        h('span', { class: 'staged-name' }, file.name),
        h('span', { class: 'staged-size' }, formatBytes(file.size)),
        h('button', {
          class: 'icon-btn small', type: 'button', 'aria-label': `Remove ${file.name}`,
          onclick: () => { staged.splice(i, 1); renderStaged(); },
        }, '✕'))));
    $('import-btn').disabled = staged.length === 0;
  }

  fileInput.addEventListener('change', () => { stage([...fileInput.files]); fileInput.value = ''; });
  for (const evt of ['dragenter', 'dragover']) {
    dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add('is-over'); });
  }
  for (const evt of ['dragleave', 'drop']) {
    dropzone.addEventListener(evt, () => dropzone.classList.remove('is-over'));
  }
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    stage([...e.dataTransfer.files]);
  });

  $('import-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const libraryOnly = importMode.value === 'library';
    let gdID = null;
    try {
      if (!libraryOnly) {
        const typed = normalizeSongID($('import-id').value);
        if (typed < 0) throw new Error('Song ID cannot be negative');
        gdID = adjustSongID(typed, $('import-builtin').checked);
      }
      if (!staged.length) throw new Error('Choose at least one audio file first');
    } catch (err) { reportError(err); return; }

    const startOffset = $('import-offset').value;
    const activate = !libraryOnly && $('import-activate').checked;
    const btn = $('import-btn');
    const files = staged;
    const failures = [];
    let done = 0;
    let lastImported = null;
    btn.disabled = true;
    for (const [i, file] of files.entries()) {
      btn.textContent = `Importing ${i + 1}/${files.length}…`;
      try {
        lastImported = await manager.importSong({ gdID, file, startOffset });
        done++;
      } catch (err) {
        failures.push(err.message);
      }
    }
    // The last file that imported successfully becomes the active replacement.
    if (activate && lastImported) {
      await manager.setActive(gdID, lastImported.uniqueID).catch(reportError);
    }
    btn.textContent = 'Import';
    staged = [];
    renderStaged();
    if (done) toast(libraryOnly
      ? `Added ${done} song${done === 1 ? '' : 's'} to your personal library`
      : `Imported ${done} song${done === 1 ? '' : 's'} to ${formatSongID(gdID)}`);
    for (const msg of failures) toast(msg, 'error');
    if (done) navigator.storage?.persist?.().then(updateStorageInfo, () => {});
  });

  // ---- storage footer -------------------------------------------------------
  async function updateStorageInfo() {
    const el = $('storage-info');
    if (!store.persistent) { el.textContent = 'Storage: temporary (not saved)'; return; }
    try {
      const { usage = 0, quota = 0 } = (await navigator.storage?.estimate?.()) ?? {};
      const persisted = (await navigator.storage?.persisted?.()) ? ' · persistent' : '';
      el.textContent = quota
        ? `Browser storage: ${formatBytes(usage)} used of ${formatBytes(quota)}${persisted}`
        : 'Browser storage: saved in this browser';
    } catch {
      el.textContent = 'Browser storage: saved in this browser';
    }
  }

  renderStaged();
  renderAll();
  document.documentElement.dataset.ready = 'true';
}
