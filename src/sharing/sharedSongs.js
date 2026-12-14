/**
 * Community song sharing backed by the existing Supabase project.
 * Shared files stay in a private bucket; signed-in users can browse/download
 * through Storage RLS. Each uploader can remove only their own uploads.
 */
import { probeAudio } from '../audio/probe.js';
import { formatBytes, formatSongID } from '../ui/format.js';

const BUCKET = 'song-replacements';
const MAX_BYTES = 25 * 1024 * 1024;
const ACCEPTED = new Set([
  'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/flac',
  'audio/mp4', 'audio/aac', 'audio/webm', 'audio/opus',
]);
const MIME_BY_EXTENSION = {
  mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
  flac: 'audio/flac', m4a: 'audio/mp4', mp4: 'audio/mp4',
  aac: 'audio/aac', webm: 'audio/webm', opus: 'audio/opus',
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function safeFilename(name) {
  return String(name || 'audio')
    .normalize('NFKC')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(-100) || 'audio';
}

function message(root, text, kind = '') {
  const node = root.querySelector('[data-share-message]');
  node.textContent = text;
  node.dataset.kind = kind;
}

export function mountSharedSongs(root, supabase, manager) {
  if (!root || !supabase || !manager) return;
  root.replaceChildren();

  const heading = element('h2', '', 'Community song library');
  heading.id = 'sharing-heading';
  const intro = element('p', 'sharing-intro',
    'Upload a replacement for other Jukebox users to download and import into their own library. Files are limited to 25 MB.');
  const layout = element('div', 'sharing-layout');
  const upload = element('form', 'sharing-upload');
  upload.noValidate = true;

  const uploadTitle = element('h3', '', 'Share a song');
  const fileLabel = element('label', 'field');
  fileLabel.append(element('span', 'field-label', 'Audio file'));
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'audio/*,.mp3,.ogg,.wav,.flac,.m4a,.aac,.opus';
  fileInput.required = true;
  fileLabel.append(fileInput);

  const titleLabel = element('label', 'field');
  titleLabel.append(element('span', 'field-label', 'Song title'));
  const titleInput = document.createElement('input');
  titleInput.type = 'text';
  titleInput.maxLength = 120;
  titleInput.placeholder = 'Use the file name if blank';
  titleLabel.append(titleInput);

  const artistLabel = element('label', 'field');
  artistLabel.append(element('span', 'field-label', 'Artist'));
  const artistInput = document.createElement('input');
  artistInput.type = 'text';
  artistInput.maxLength = 120;
  artistInput.placeholder = 'Optional';
  artistLabel.append(artistInput);

  const levelLabel = element('label', 'field');
  levelLabel.append(element('span', 'field-label', 'Geometry Dash main level (optional)'));
  const levelSelect = document.createElement('select');
  const noLevel = new Option('Not tied to a main level', '');
  levelSelect.add(noLevel);
  const levels = [
    'Stereo Madness', 'Back on Track', 'Polargeist', 'Dry Out', 'Base after Base',
    "Can't Let Go", 'Jumper', 'Time Machine', 'Cycles', 'xStep', 'Clutterfunk',
    'Theory of Everything', 'Electroman Adventures', 'Clubstep', 'Electrodynamix',
    'Hexagon Force', 'Blast Processing', 'Theory of Everything 2',
    'Geometrical Dominator', 'Deadlocked', 'Fingerdash', 'Dash',
  ];
  levels.forEach((name, id) => levelSelect.add(new Option(name, String(id))));
  levelLabel.append(levelSelect);

  const uploadButton = element('button', 'btn btn-primary wide', 'Upload song');
  uploadButton.type = 'submit';
  upload.append(uploadTitle, fileLabel, titleLabel, artistLabel, levelLabel, uploadButton);

  const browse = element('div', 'sharing-browse');
  const browseHead = element('div', 'sharing-head');
  const browseTitle = element('h3', '', 'Shared songs');
  const refreshButton = element('button', 'btn btn-ghost', 'Refresh');
  refreshButton.type = 'button';
  browseHead.append(browseTitle, refreshButton);
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Search shared songs';
  search.setAttribute('aria-label', 'Search shared songs');
  const list = element('div', 'shared-song-list');
  browse.append(browseHead, search, list);
  layout.append(upload, browse);

  const status = element('p', 'sharing-message', 'Sign in to browse or upload shared songs.');
  status.dataset.shareMessage = 'true';
  root.append(heading, intro, layout, status);

  let currentUser = null;
  let rows = [];
  let busy = false;

  function setBusy(value) {
    busy = value;
    uploadButton.disabled = value || !currentUser;
    refreshButton.disabled = value || !currentUser;
  }

  function renderList() {
    list.replaceChildren();
    const term = search.value.trim().toLowerCase();
    const filtered = rows.filter((row) =>
      [row.title, row.artist, row.original_filename].some((value) =>
        String(value || '').toLowerCase().includes(term)));
    if (!filtered.length) {
      list.append(element('p', 'empty', rows.length
        ? 'No shared songs match that search.'
        : 'No songs have been shared yet.'));
      return;
    }

    for (const row of filtered) {
      const card = element('article', 'shared-song');
      const info = element('div', 'shared-song-info');
      info.append(element('strong', 'shared-song-title', row.title || row.original_filename || 'Untitled'));
      const details = [row.artist || 'Unknown artist', formatBytes(Number(row.size_bytes) || 0)];
      if (row.gd_song_id !== null && row.gd_song_id !== undefined) {
        details.push(formatSongID(Number(row.gd_song_id)));
      }
      details.push(new Date(row.created_at).toLocaleDateString());
      info.append(element('p', 'song-meta', details.join(' · ')));
      const actions = element('div', 'shared-song-actions');
      const importButton = element('button', 'btn btn-primary', 'Download & import');
      importButton.type = 'button';
      importButton.addEventListener('click', () => downloadAndImport(row, importButton));
      actions.append(importButton);
      if (row.owner_id === currentUser?.id) {
        const deleteButton = element('button', 'btn btn-danger', 'Delete');
        deleteButton.type = 'button';
        deleteButton.addEventListener('click', () => deleteShared(row, deleteButton));
        actions.append(deleteButton);
      }
      card.append(info, actions);
      list.append(card);
    }
  }

  async function loadRows() {
    if (!currentUser) {
      rows = [];
      list.replaceChildren(element('p', 'empty', 'Sign in to see the community library.'));
      return;
    }
    setBusy(true);
    message(root, 'Loading shared songs…');
    try {
      const { data, error } = await supabase
        .from('song_replacements')
        .select('id, owner_id, title, artist, original_filename, storage_path, content_type, size_bytes, gd_song_id, created_at')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      rows = data || [];
      renderList();
      message(root, `Showing ${rows.length} recent shared song${rows.length === 1 ? '' : 's'}.`, 'success');
    } catch (error) {
      message(root, error.message || 'Could not load shared songs.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function downloadAndImport(row, button) {
    if (busy) return;
    setBusy(true);
    button.disabled = true;
    button.textContent = 'Downloading…';
    try {
      const { data: blob, error } = await supabase.storage.from(BUCKET).download(row.storage_path);
      if (error) throw error;
      if (!blob || !blob.size) throw new Error('The shared audio file is empty.');
      const file = new File([blob], row.original_filename || 'shared-audio', {
        type: row.content_type || blob.type || 'application/octet-stream',
      });
      // Shared rows store built-in track numbers as 0–21. The local
      // Jukebox library (and GD-WEB bridge) stores built-in tracks as
      // -(trackNumber + 1), so Stereo Madness (0) becomes -1.
      const hasBuiltinTarget = row.gd_song_id !== null && row.gd_song_id !== undefined;
      const gdID = hasBuiltinTarget ? -Number(row.gd_song_id) - 1 : null;
      const imported = await manager.importSong({
        gdID,
        file,
        name: row.title,
        artist: row.artist,
        activate: hasBuiltinTarget,
      });
      message(root, `Imported “${imported.name}” into your local library.`, 'success');
    } catch (error) {
      message(root, error.message || 'Could not download and import this song.', 'error');
    } finally {
      setBusy(false);
      button.disabled = false;
      button.textContent = 'Download & import';
    }
  }

  async function deleteShared(row, button) {
    if (busy || row.owner_id !== currentUser?.id) return;
    if (!confirm(`Delete “${row.title || row.original_filename}” from the shared library?`)) return;
    setBusy(true);
    button.disabled = true;
    try {
      const { error: fileError } = await supabase.storage.from(BUCKET).remove([row.storage_path]);
      if (fileError) throw fileError;
      const { error: rowError } = await supabase.from('song_replacements')
        .delete().eq('id', row.id).eq('owner_id', currentUser.id);
      if (rowError) throw rowError;
      rows = rows.filter((item) => item.id !== row.id);
      renderList();
      message(root, 'Shared song deleted.', 'success');
    } catch (error) {
      message(root, error.message || 'Could not delete this shared song.', 'error');
    } finally {
      setBusy(false);
    }
  }

  upload.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!currentUser) return message(root, 'Log in before uploading a song.', 'error');
    const file = fileInput.files?.[0];
    if (!file) return message(root, 'Choose an audio file first.', 'error');
    if (!file.size || file.size > MAX_BYTES) {
      return message(root, 'Choose a non-empty audio file no larger than 25 MB.', 'error');
    }
    const extension = file.name.split('.').pop()?.toLowerCase() || '';
    const contentType = file.type === 'audio/x-wav' ? 'audio/wav' : file.type || MIME_BY_EXTENSION[extension] || '';
    if (!ACCEPTED.has(contentType)) {
      return message(root, 'This audio format is not supported. Try MP3, OGG, WAV, FLAC, M4A, AAC, WebM or Opus.', 'error');
    }

    setBusy(true);
    uploadButton.textContent = 'Checking audio…';
    let storagePath = null;
    try {
      const tags = await probeAudio(file);
      const cleanTitle = titleInput.value.trim().slice(0, 120) || tags.title || file.name.replace(/\.[^.]+$/, '').slice(0, 120);
      const cleanArtist = artistInput.value.trim().slice(0, 120) || tags.artist || null;
      const cleanName = safeFilename(file.name);
      storagePath = `${currentUser.id}/${crypto.randomUUID()}-${cleanName}`;
      uploadButton.textContent = 'Uploading…';
      const { error: uploadError } = await supabase.storage.from(BUCKET).upload(storagePath, file, {
        contentType,
        cacheControl: '3600',
        upsert: false,
      });
      if (uploadError) throw uploadError;

      const { error: insertError } = await supabase.from('song_replacements').insert({
        owner_id: currentUser.id,
        title: cleanTitle,
        artist: cleanArtist,
        original_filename: file.name.slice(0, 255),
        storage_path: storagePath,
        content_type: contentType,
        size_bytes: file.size,
        gd_song_id: levelSelect.value === '' ? null : Number(levelSelect.value),
      });
      if (insertError) {
        await supabase.storage.from(BUCKET).remove([storagePath]);
        storagePath = null;
        throw insertError;
      }

      message(root, `“${cleanTitle}” is now in the shared library.`, 'success');
      upload.reset();
      await loadRows();
    } catch (error) {
      message(root, error.message || 'Song upload failed.', 'error');
    } finally {
      uploadButton.textContent = 'Upload song';
      setBusy(false);
    }
  });

  refreshButton.addEventListener('click', loadRows);
  search.addEventListener('input', renderList);

  supabase.auth.getSession().then(({ data, error }) => {
    if (error) {
      message(root, error.message, 'error');
      return;
    }
    currentUser = data.session?.user ?? null;
    if (currentUser) loadRows();
    else {
      list.replaceChildren(element('p', 'empty', 'Sign in to see the community library.'));
      setBusy(false);
    }
  }).catch((error) => message(root, error.message || 'Could not check account session.', 'error'));

  supabase.auth.onAuthStateChange((_event, session) => {
    currentUser = session?.user ?? null;
    if (currentUser) loadRows();
    else {
      rows = [];
      renderList();
      message(root, 'Sign in to browse or upload shared songs.');
      setBusy(false);
    }
  });
}
