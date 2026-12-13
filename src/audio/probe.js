/**
 * Import-time validation (browser only).
 *
 * Jukebox validates a file by asking FMOD to open it (`createSound` in
 * nong_add_popup.cpp). The browser equivalent is decoding it with the same
 * decoder the player uses, so "imported" always means "playable".
 */
import { readTags } from './tags.js';

/**
 * @param {Blob} blob
 * @returns {Promise<{durationMs: number, title?: string, artist?: string}>}
 * @throws if the browser cannot decode the data as audio
 */
export async function probeAudio(blob) {
  const tags = await readTags(blob); // read before decode; decode detaches buffers
  const ctx = new OfflineAudioContext(1, 1, 44100); // no user gesture needed
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  return { durationMs: Math.round(decoded.duration * 1000), ...tags };
}
