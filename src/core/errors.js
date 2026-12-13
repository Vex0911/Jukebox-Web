/**
 * Error type thrown by the song manager. `code` is a stable, machine-readable
 * string (e.g. "not-found", "undecodable", "storage-full") so the UI and the
 * future GD-WEB integration can react without parsing messages.
 */
export class JukeboxError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {ErrorOptions} [options]
   */
  constructor(code, message, options) {
    super(message, options);
    this.name = 'JukeboxError';
    this.code = code;
  }
}
