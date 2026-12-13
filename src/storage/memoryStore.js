/**
 * In-memory implementation of the store interface. Used by the unit tests and
 * as a visible, non-persistent fallback when IndexedDB is unavailable (for
 * example some private-browsing modes).
 *
 * Store interface (all async):
 *   getAllSongs() / getAllSlots() / audioKeys() / getAudio(id)
 *   batch({ songs, audio, slots })   atomic multi-store write
 *   clear()
 */
export class MemoryStore {
  persistent = false;
  #songs = new Map();
  #audio = new Map();
  #slots = new Map();

  async getAllSongs() {
    return [...this.#songs.values()].map((s) => structuredClone(s));
  }
  async getAllSlots() {
    return [...this.#slots.values()].map((s) => structuredClone(s));
  }
  async audioKeys() {
    return [...this.#audio.keys()];
  }
  async getAudio(id) {
    return this.#audio.get(id);
  }

  /**
   * @param {{songs?:{put?:object[],delete?:string[]}, audio?:{put?:[string,Blob][],delete?:string[]}, slots?:{put?:{gdID:number,active:string}[],delete?:number[]}}} ops
   */
  async batch({ songs = {}, audio = {}, slots = {} } = {}) {
    // Clone first so a failing clone leaves the store untouched (atomicity).
    const songPuts = (songs.put ?? []).map((s) => structuredClone(s));
    const slotPuts = (slots.put ?? []).map((s) => structuredClone(s));
    for (const s of songPuts) this.#songs.set(s.uniqueID, s);
    for (const id of songs.delete ?? []) this.#songs.delete(id);
    for (const [id, blob] of audio.put ?? []) this.#audio.set(id, blob);
    for (const id of audio.delete ?? []) this.#audio.delete(id);
    for (const s of slotPuts) this.#slots.set(s.gdID, s);
    for (const g of slots.delete ?? []) this.#slots.delete(g);
  }

  async clear() {
    this.#songs.clear();
    this.#audio.clear();
    this.#slots.clear();
  }
}
