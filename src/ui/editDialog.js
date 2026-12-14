/**
 * Edit dialog for one song (name, artist, level, GD song ID, offset).
 * Port of the edit mode of Jukebox's NongAddPopup. Uses the native <dialog>,
 * which gives focus trapping and Escape-to-close for free.
 */
import { adjustSongID, builtinTrackNumber, isBuiltinID, normalizeSongID } from '../core/ids.js';
import { h } from './dom.js';

/**
 * @param {HTMLDialogElement} dialog
 * @param {object} song
 * @param {(patch: object) => Promise<void>} save  throw to show an inline error
 */
export function openEditDialog(dialog, song, save) {
  const libraryOnly = song.gdID === null;
  const builtin = !libraryOnly && isBuiltinID(song.gdID);
  const field = (label, input, hint) =>
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input,
      hint ? h('span', { class: 'field-hint' }, hint) : null);

  const name = h('input', { type: 'text', value: song.name, required: true, maxlength: 200 });
  const artist = h('input', { type: 'text', value: song.artist, maxlength: 200 });
  const level = h('input', { type: 'text', value: song.level ?? '', maxlength: 200 });
  const idInput = h('input', {
    type: 'number', min: 0, step: 1, required: true,
    value: String(builtin ? builtinTrackNumber(song.gdID) : song.gdID),
  });
  const builtinBox = h('input', { type: 'checkbox', checked: builtin });
  const offset = h('input', { type: 'number', step: 1, value: String(song.startOffset) });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const saveBtn = h('button', { class: 'btn btn-primary', type: 'submit', value: 'save' }, 'Save');

  const form = h('form', { class: 'edit-form' },
    h('h2', { id: 'edit-title' }, 'Edit song'),
    field('Name', name),
    field('Artist', artist),
    field('Level (optional)', level),
    ...(libraryOnly ? [] : [
      field('Geometry Dash song ID', idInput, 'Changing this moves the song to another song ID.'),
      h('label', { class: 'check' }, builtinBox, h('span', {}, 'Built-in Geometry Dash track')),
    ]),
    field('Start offset (ms)', offset, 'Added to the playback position, like Jukebox. Negative values delay the start.'),
    error,
    h('div', { class: 'dialog-actions' },
      h('button', { class: 'btn btn-ghost', type: 'submit', value: 'cancel', formnovalidate: true }, 'Cancel'),
      saveBtn,
    ),
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (event.submitter?.value === 'cancel') { dialog.close(); return; }
    error.textContent = '';
    saveBtn.disabled = true;
    try {
      const patch = {
        name: name.value,
        artist: artist.value,
        level: level.value,
        startOffset: offset.value,
      };
      if (!libraryOnly) {
        const typedID = normalizeSongID(idInput.value);
        if (typedID < 0) throw new Error('Song ID cannot be negative');
        patch.gdID = adjustSongID(typedID, builtinBox.checked);
      }
      await save(patch);
      dialog.close();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      saveBtn.disabled = false;
    }
  });

  dialog.setAttribute('aria-labelledby', 'edit-title');
  dialog.replaceChildren(form);
  dialog.showModal();
  name.focus();
  name.select();
}
