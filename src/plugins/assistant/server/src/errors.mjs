/** An error the plugin is told about; anything else is answered as `internal`. */
export class ApiError extends Error {
  /**
   * @param {number} status HTTP status
   * @param {string} code
   * @param {string} message shown to the user
   */
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
