/**
 * Library rendering: songs grouped by GD song ID, each group showing the
 * original audio plus its replacements (the layout idea of Jukebox's NONG list).
 * Pure view code - all actions go back through `handlers`.
 */
import { h } from './dom.js';
import { formatBytes, formatDuration, formatSongID } from './format.js';

/**
 * @typedef {object} LibraryHandlers
 * @property {(song: object) => void} onTogglePreview
 * @property {(gdID: number, uniqueID: string|null) => void} onUse
 * @property {(song: object) => void} onEdit
 * @property {(song: object) => void} onDelete
 * @property {(gdID: number) => void} onDeleteAll
 * @property {(song: object, value: string) => void} onOffset
 */

/**
 * @param {HTMLElement} root
 * @param {{groups: object[], totalSongs: number, nowPlayingId: string|null, playing: boolean, handlers: LibraryHandlers}} view
 */
export function renderLibrary(root, { groups, totalSongs, nowPlayingId, playing, handlers }) {
  if (totalSongs === 0) {
    root.replaceChildren(
      h('div', { class: 'empty' },
        h('p', { class: 'empty-title' }, 'Your library is empty'),
        h('p', {}, 'Choose audio files on the left and import them to your personal library, or select replacement mode to target a Geometry Dash song ID.'),
      ),
    );
    return;
  }
  if (groups.length === 0) {
    root.replaceChildren(h('div', { class: 'empty' }, h('p', {}, 'No songs match your search.')));
    return;
  }
  root.replaceChildren(...groups.map((g) => renderGroup(g, nowPlayingId, playing, handlers)));
}

function renderGroup(group, nowPlayingId, playing, handlers) {
  if (group.gdID === null) return renderPersonalLibrary(group, nowPlayingId, playing, handlers);
  const usingOriginal = group.activeID === null;
  const headingId = `group-${group.gdID}`;
  return h('section', { class: 'group', 'aria-labelledby': headingId, dataset: { gdid: group.gdID } },
    h('header', { class: 'group-head' },
      h('div', {},
        h('h3', { id: headingId, class: 'group-title' }, formatSongID(group.gdID)),
        h('p', { class: 'group-sub' },
          `${group.total} replacement${group.total === 1 ? '' : 's'} · `,
          usingOriginal ? 'playing original game audio' : 'replacement active'),
      ),
      h('div', { class: 'group-actions' },
        h('button', {
          class: 'btn btn-ghost', type: 'button', disabled: usingOriginal,
          onclick: () => handlers.onUse(group.gdID, null),
        }, 'Use original'),
        h('button', {
          class: 'btn btn-danger', type: 'button',
          'aria-label': `Delete all replacements for ${formatSongID(group.gdID)}`,
          onclick: () => handlers.onDeleteAll(group.gdID),
        }, 'Delete all'),
      ),
    ),
    h('ul', { class: 'songs' },
      h('li', { class: `song song-original${usingOriginal ? ' is-active' : ''}` },
        h('div', { class: 'song-main' },
          h('p', { class: 'song-name' }, 'Original game audio'),
          h('p', { class: 'song-meta' }, 'Default. Not stored here, so it cannot be previewed.'),
        ),
        usingOriginal ? h('span', { class: 'badge' }, 'Active') : null,
      ),
      ...group.songs.map((song) => renderSong(song, nowPlayingId, playing, handlers)),
    ),
  );
}

function renderSong(song, nowPlayingId, playing, handlers) {
  const isNow = song.uniqueID === nowPlayingId;
  const isPlaying = isNow && playing;
  return h('li', {
    class: `song${song.active ? ' is-active' : ''}${isNow ? ' is-now' : ''}`,
    dataset: { id: song.uniqueID },
  },
    h('button', {
      class: 'icon-btn play-btn', type: 'button',
      'aria-label': `${isPlaying ? 'Pause' : 'Preview'} ${song.name}`,
      disabled: song.audioMissing,
      onclick: () => handlers.onTogglePreview(song),
    }, isPlaying ? '❚❚' : '▶'),
    h('div', { class: 'song-main' },
      h('p', { class: 'song-name' }, song.name, song.active ? h('span', { class: 'badge' }, 'Active') : null),
      h('p', { class: 'song-meta' },
        [song.artist, song.level ? `Level: ${song.level}` : null, formatDuration(song.durationMs),
          formatBytes(song.size), song.filename].filter(Boolean).join(' · ')),
      song.audioMissing
        ? h('p', { class: 'song-warn', role: 'alert' }, 'Audio is missing from browser storage. Delete this entry and import the file again.')
        : null,
    ),
    h('label', { class: 'offset' },
      h('span', {}, 'Offset (ms)'),
      h('input', {
        type: 'number', step: 1, value: String(song.startOffset), class: 'offset-input',
        'aria-label': `Start offset in milliseconds for ${song.name}`,
        onchange: (e) => handlers.onOffset(song, e.target.value),
      }),
    ),
    h('div', { class: 'song-actions' },
      song.gdID === null ? null : h('button', {
        class: `btn ${song.active ? 'btn-ghost' : 'btn-primary'}`, type: 'button',
        disabled: song.active || song.audioMissing,
        'aria-label': `Use ${song.name} for ${formatSongID(song.gdID)}`,
        onclick: () => handlers.onUse(song.gdID, song.uniqueID),
      }, song.active ? 'In use' : 'Use'),
      h('button', {
        class: 'btn btn-ghost', type: 'button', 'aria-label': `Edit ${song.name}`,
        onclick: () => handlers.onEdit(song),
      }, 'Edit'),
      h('button', {
        class: 'btn btn-danger', type: 'button', 'aria-label': `Delete ${song.name}`,
        onclick: () => handlers.onDelete(song),
      }, 'Delete'),
    ),
  );
}


function renderPersonalLibrary(group, nowPlayingId, playing, handlers) {
  return h('section', { class: 'group', 'aria-label': 'Personal song library' },
    h('header', { class: 'group-head' },
      h('div', {},
        h('h3', { class: 'group-title' }, 'Personal song library'),
        h('p', { class: 'group-sub' }, 'Standalone custom songs · select one per level in the future GD-WEB editor integration'),
      ),
    ),
    h('ul', { class: 'songs' },
      ...group.songs.map((song) => renderSong(song, nowPlayingId, playing, {
        ...handlers,
        onUse: () => {},
      }))
    ),
  );
}
