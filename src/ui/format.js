import { builtinTrackNumber, isBuiltinID } from '../core/ids.js';

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

/** 83500 -> "1:23" */
export function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function formatSongID(gdID) {
  if (gdID === null || gdID === undefined) return 'Personal song library';
  return isBuiltinID(gdID) ? `Built-in track ${builtinTrackNumber(gdID)}` : `Song ID ${gdID}`;
}

export function formatOffset(ms) {
  return ms === 0 ? 'no offset' : `${ms > 0 ? '+' : ''}${ms} ms`;
}
