/**
 * Fixed player bar: play/pause, restart, seek, time, volume.
 * It only talks to the Player; the app decides what gets loaded.
 */
import { h } from './dom.js';
import { formatDuration, formatSongID } from './format.js';

/**
 * @param {HTMLElement} root
 * @param {import('../audio/player.js').Player} player
 * @param {(id: string) => object|null} getSong  resolves the loaded song's current metadata
 */
export function mountPlayerBar(root, player, getSong) {
  let seeking = false;

  const title = h('p', { class: 'np-title' }, 'Nothing loaded');
  const sub = h('p', { class: 'np-sub' }, 'Press ▶ on a song to preview it.');
  const toggle = h('button', { class: 'icon-btn big', type: 'button', 'aria-label': 'Play', disabled: true }, '▶');
  const restart = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Restart', disabled: true }, '↺');
  const seek = h('input', {
    type: 'range', class: 'seek', min: 0, max: 0, step: 10, value: '0', disabled: true,
    'aria-label': 'Seek',
  });
  const time = h('span', { class: 'time', 'aria-hidden': 'true' }, '0:00 / 0:00');
  const volume = h('input', {
    type: 'range', class: 'volume', min: 0, max: 1, step: 0.01, value: String(player.volume),
    'aria-label': 'Volume',
  });

  root.replaceChildren(
    h('div', { class: 'np' }, title, sub),
    h('div', { class: 'transport' }, restart, toggle),
    h('div', { class: 'scrub' }, seek, time),
    h('label', { class: 'vol' }, h('span', { class: 'vol-label' }, 'Vol'), volume),
  );

  toggle.addEventListener('click', () => {
    if (player.state === 'playing') player.pause();
    else if (player.state === 'paused') player.resume();
    else if (player.state === 'stopped' || player.state === 'ended') player.play(0);
  });
  restart.addEventListener('click', () => player.restart());
  volume.addEventListener('input', () => player.setVolume(Number(volume.value)));

  seek.addEventListener('pointerdown', () => { seeking = true; });
  seek.addEventListener('input', () => {
    time.textContent = `${formatDuration(Number(seek.value))} / ${formatDuration(player.durationMs)}`;
  });
  seek.addEventListener('change', () => { seeking = false; player.seek(Number(seek.value)); });

  function paint() {
    const loaded = player.state !== 'idle';
    const song = player.currentId ? getSong(player.currentId) : null;
    title.textContent = song ? song.name : 'Nothing loaded';
    sub.textContent = song
      ? `${song.artist} · ${formatSongID(song.gdID)}`
      : 'Press ▶ on a song to preview it.';
    toggle.disabled = restart.disabled = seek.disabled = !loaded;
    const playing = player.state === 'playing';
    toggle.textContent = playing ? '❚❚' : '▶';
    toggle.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    seek.max = String(Math.round(player.durationMs));
    tick();
  }

  function tick() {
    const pos = player.positionMs;
    if (!seeking) seek.value = String(Math.round(pos));
    if (!seeking) time.textContent = `${formatDuration(pos)} / ${formatDuration(player.durationMs)}`;
    root.dataset.state = player.state;
  }

  let raf = 0;
  function loop() {
    tick();
    raf = player.state === 'playing' ? requestAnimationFrame(loop) : 0;
  }

  player.addEventListener('statechange', () => {
    paint();
    if (player.state === 'playing' && !raf) raf = requestAnimationFrame(loop);
  });
  player.addEventListener('loaded', paint);
  paint();

  return { repaint: paint };
}
