/**
 * Player - Web Audio playback of one song at a time.
 *
 * Time model (this is what the GD-WEB integration will rely on):
 *   "level time"  = milliseconds since the level's music started (what the game knows)
 *   "file time"   = level time + startOffset
 * This is the same rule Jukebox applies in its FMODAudioEngine hook
 * (`queueStartMusic` / `setMusicTimeMS` add `startOffset` to the requested
 * position; fmod_audio_engine.cpp, MIT, see LICENSE). A negative offset
 * delays the audio start instead (silence for |offset| ms).
 *
 * Playback uses a decoded AudioBuffer + AudioBufferSourceNode, so start
 * positions are sample-accurate and the position is derived from the audio
 * clock (`AudioContext.currentTime`), not from timers.
 *
 * Separation from game SFX: by default the Player owns its own AudioContext
 * and master GainNode, so it never touches anything else on the page. A host
 * may instead pass `{ ctx, destination }` to share a context deliberately.
 *
 * States: idle (nothing loaded) | stopped | playing | paused | ended.
 * Events (EventTarget): "statechange" {state}, "ended", "loaded".
 */
const CACHE_SIZE = 3;

export class Player extends EventTarget {
  #ctx;
  #ownsCtx;
  #destination;
  #master = null;
  #analyser = null;
  #volume;

  /** decoded buffers by song id (LRU) */
  #cache = new Map();
  #buffer = null;
  #id = null;
  #offsetMs = 0;

  #state = 'idle';
  #src = null;
  #gen = 0;
  #loadToken = 0;
  #t0 = 0; // ctx.currentTime when the current run started
  #fromMs = 0; // level time at #t0
  #pausedAtMs = 0;

  /**
   * @param {{ctx?: AudioContext, destination?: AudioNode, volume?: number}} [opts]
   */
  constructor({ ctx = null, destination = null, volume = 1 } = {}) {
    super();
    this.#ctx = ctx;
    this.#ownsCtx = !ctx;
    this.#destination = destination;
    this.#volume = volume;
    if (ctx) this.#buildGraph();
  }

  // ---------------------------------------------------------------- getters

  get state() { return this.#state; }
  /** uniqueID of the loaded song, or null */
  get currentId() { return this.#id; }
  get startOffsetMs() { return this.#offsetMs; }
  get context() { return this.#ctx; }
  /** AnalyserNode tapping the output (meters, tests) */
  get analyser() { return this.#analyser; }
  get volume() { return this.#volume; }

  /** Length in level time: file length minus the offset. */
  get durationMs() {
    return this.#buffer ? Math.max(0, this.#buffer.duration * 1000 - this.#offsetMs) : 0;
  }

  /** Current position in level time. */
  get positionMs() {
    switch (this.#state) {
      case 'playing':
        return Math.min(this.durationMs, this.#fromMs + (this.#ctx.currentTime - this.#t0) * 1000);
      case 'paused': return this.#pausedAtMs;
      case 'ended': return this.durationMs;
      default: return 0;
    }
  }

  // ------------------------------------------------------------------- load

  /**
   * Decode and load a song, stopping whatever was playing.
   * @param {Blob} blob
   * @param {{id?: string, startOffsetMs?: number}} [opts]
   */
  async load(blob, { id = null, startOffsetMs = 0 } = {}) {
    this.#ensureContext();
    const token = ++this.#loadToken;
    this.#killSource();
    let buffer = id ? this.#cache.get(id) : undefined;
    if (buffer) {
      this.#cache.delete(id); // refresh LRU position
    } else {
      buffer = await this.#ctx.decodeAudioData(await blob.arrayBuffer());
    }
    if (token !== this.#loadToken) return; // a newer load() superseded this one
    if (id) {
      this.#cache.set(id, buffer);
      while (this.#cache.size > CACHE_SIZE) this.#cache.delete(this.#cache.keys().next().value);
    }
    this.#buffer = buffer;
    this.#id = id;
    this.#offsetMs = startOffsetMs;
    this.#pausedAtMs = 0;
    this.#setState('stopped');
    this.dispatchEvent(new Event('loaded'));
  }

  /** Forget a song (call when it is deleted or its audio changes). */
  evict(id) {
    this.#cache.delete(id);
    if (this.#id === id) this.unload();
  }

  unload() {
    this.#loadToken++;
    this.#killSource();
    this.#buffer = null;
    this.#id = null;
    this.#pausedAtMs = 0;
    this.#setState('idle');
  }

  // --------------------------------------------------------------- controls

  /** Start playing from a level-time position (default: the beginning). */
  play(fromMs = 0) {
    if (!this.#buffer) throw new Error('No audio loaded');
    this.#ensureContext();
    this.#killSource();
    const ctx = this.#ctx;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {}); // clock starts once allowed

    const dur = this.durationMs;
    const from = Math.min(Math.max(0, fromMs), dur);
    if (from >= dur) {
      this.#pausedAtMs = dur;
      this.#setState('ended');
      this.dispatchEvent(new Event('ended'));
      return;
    }

    let fileSec = (from + this.#offsetMs) / 1000;
    let delay = 0;
    if (fileSec < 0) { delay = -fileSec; fileSec = 0; } // negative offset = leading silence

    const src = ctx.createBufferSource();
    src.buffer = this.#buffer;
    src.connect(this.#master);
    const gen = ++this.#gen;
    src.onended = () => {
      if (gen !== this.#gen) return; // stopped/paused/restarted on purpose
      this.#src = null;
      this.#pausedAtMs = this.durationMs;
      this.#setState('ended');
      this.dispatchEvent(new Event('ended'));
    };
    const now = ctx.currentTime;
    src.start(now + delay, fileSec);
    this.#src = src;
    this.#t0 = now;
    this.#fromMs = from;
    this.#setState('playing');
  }

  pause() {
    if (this.#state !== 'playing') return;
    this.#pausedAtMs = this.positionMs;
    this.#killSource();
    this.#setState('paused');
  }

  resume() {
    if (this.#state === 'paused') this.play(this.#pausedAtMs);
  }

  restart() {
    if (this.#buffer) this.play(0);
  }

  stop() {
    if (!this.#buffer) return;
    this.#killSource();
    this.#pausedAtMs = 0;
    this.#setState('stopped');
  }

  /** Jump to a level-time position, keeping the play/pause state. */
  seek(ms) {
    if (!this.#buffer) return;
    if (this.#state === 'playing') {
      this.play(ms);
    } else {
      this.#pausedAtMs = Math.min(Math.max(0, ms), this.durationMs);
      if (this.#state !== 'paused') this.#setState('paused');
    }
  }

  /** Change the offset of the loaded song; a running song keeps its level position. */
  setStartOffset(ms) {
    const wasPlaying = this.#state === 'playing';
    const pos = this.positionMs;
    this.#offsetMs = ms;
    if (wasPlaying) this.play(pos);
    else this.#pausedAtMs = Math.min(this.#pausedAtMs, this.durationMs);
  }

  setVolume(v) {
    this.#volume = Math.min(1, Math.max(0, v));
    if (this.#master) this.#master.gain.setTargetAtTime(this.#volume, this.#ctx.currentTime, 0.01);
  }

  /** Release audio resources. */
  async dispose() {
    this.unload();
    this.#cache.clear();
    if (this.#ownsCtx && this.#ctx) await this.#ctx.close().catch(() => {});
    this.#ctx = null;
  }

  // ---------------------------------------------------------------- private

  #ensureContext() {
    if (!this.#ctx) {
      const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!AC) throw new Error('Web Audio API is not available in this browser');
      this.#ctx = new AC({ latencyHint: 'interactive' });
      this.#buildGraph();
    }
  }

  #buildGraph() {
    const ctx = this.#ctx;
    this.#master = ctx.createGain();
    this.#master.gain.value = this.#volume;
    this.#analyser = ctx.createAnalyser();
    this.#analyser.fftSize = 2048;
    this.#master.connect(this.#analyser);
    this.#analyser.connect(this.#destination ?? ctx.destination);
  }

  /** Stop the running source without firing the natural-end handler. */
  #killSource() {
    this.#gen++;
    if (this.#src) {
      this.#src.onended = null;
      try { this.#src.stop(); } catch { /* already stopped */ }
      this.#src.disconnect();
      this.#src = null;
    }
  }

  #setState(state) {
    if (state === this.#state) return;
    this.#state = state;
    this.dispatchEvent(new CustomEvent('statechange', { detail: { state } }));
  }
}
