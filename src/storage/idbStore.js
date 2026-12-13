/**
 * IndexedDB-backed store.
 *
 * Database "jukebox-web", version 1:
 *   songs  keyPath "uniqueID", index "gdID"   song metadata (JSON-like records)
 *   audio  out-of-line key = uniqueID          the audio Blob
 *   slots  keyPath "gdID"                      { gdID, active } - only present
 *                                              when a replacement is active
 *
 * Metadata and audio live in separate stores so listing the library never
 * has to touch multi-megabyte blobs. Every mutation goes through `batch()`,
 * which spans all three stores in ONE transaction, so a song record can never
 * exist without its audio (or vice versa) after a crash or quota error.
 */
const DB_NAME = 'jukebox-web';
const DB_VERSION = 1;

/** @param {IDBRequest} req */
const promisify = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export class IdbStore {
  persistent = true;
  #db;

  /** @param {IDBDatabase} db */
  constructor(db) {
    this.#db = db;
    // Another tab upgrading the schema must not be blocked by this one.
    db.onversionchange = () => db.close();
  }

  /**
   * @param {string} [name] override for tests
   * @returns {Promise<IdbStore>}
   */
  static open(name = DB_NAME) {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB is not available in this browser'));
        return;
      }
      const req = indexedDB.open(name, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = req.result;
        // Future migrations: branch on event.oldVersion.
        if (event.oldVersion < 1) {
          db.createObjectStore('songs', { keyPath: 'uniqueID' }).createIndex('gdID', 'gdID');
          db.createObjectStore('audio');
          db.createObjectStore('slots', { keyPath: 'gdID' });
        }
      };
      req.onsuccess = () => resolve(new IdbStore(req.result));
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Database upgrade is blocked by another open tab'));
    });
  }

  #store(name, mode = 'readonly') {
    return this.#db.transaction(name, mode).objectStore(name);
  }

  getAllSongs() {
    return promisify(this.#store('songs').getAll());
  }
  getAllSlots() {
    return promisify(this.#store('slots').getAll());
  }
  async audioKeys() {
    return promisify(this.#store('audio').getAllKeys());
  }
  getAudio(id) {
    return promisify(this.#store('audio').get(id));
  }

  /**
   * Atomic multi-store write. Resolves only when the transaction has
   * committed; rejects (e.g. QuotaExceededError) after it has rolled back.
   * @param {{songs?:object, audio?:object, slots?:object}} ops same shape as MemoryStore.batch
   */
  async batch({ songs = {}, audio = {}, slots = {} } = {}) {
    const tx = this.#db.transaction(['songs', 'audio', 'slots'], 'readwrite');
    const finished = new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
    });
    try {
      const songStore = tx.objectStore('songs');
      const audioStore = tx.objectStore('audio');
      const slotStore = tx.objectStore('slots');
      for (const s of songs.put ?? []) songStore.put(s);
      for (const id of songs.delete ?? []) songStore.delete(id);
      for (const [id, blob] of audio.put ?? []) audioStore.put(blob, id);
      for (const id of audio.delete ?? []) audioStore.delete(id);
      for (const s of slots.put ?? []) slotStore.put(s);
      for (const g of slots.delete ?? []) slotStore.delete(g);
    } catch (err) {
      // e.g. DataCloneError thrown synchronously: roll back, then surface it.
      try { tx.abort(); } catch { /* already finished */ }
      await finished.catch(() => {});
      throw err;
    }
    await finished;
  }

  async clear() {
    const tx = this.#db.transaction(['songs', 'audio', 'slots'], 'readwrite');
    for (const name of ['songs', 'audio', 'slots']) tx.objectStore(name).clear();
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  }

  close() {
    this.#db.close();
  }
}
