import {createHash, randomBytes} from 'node:crypto';
import Database from 'better-sqlite3';

/** @param {string} token */
const hash = (token) => createHash('sha256').update(token).digest('hex');

export class Store {
  /** @param {string} filename */
  constructor(filename) {
    this.db = new Database(filename);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS owner (one INTEGER PRIMARY KEY CHECK (one = 1), user_id INTEGER NOT NULL) STRICT;
    `);
  }

  /** The only Telegram account that may use this companion, once one has connected. */
  getOwner() {
    const row = /** @type {{user_id: number} | undefined} */ (this.db.prepare('SELECT user_id FROM owner').get());
    return row?.user_id;
  }

  /** @param {number} userId */
  setOwner(userId) {
    this.clearOwner();
    this.db.prepare('INSERT INTO owner (one, user_id) VALUES (1, ?)').run(userId);
  }

  /** Every browser loses its access with the owner. */
  clearOwner() {
    this.db.exec('DELETE FROM owner; DELETE FROM tokens;');
  }

  createToken() {
    const token = randomBytes(32).toString('base64url');
    this.db.prepare('INSERT INTO tokens (hash, created_at) VALUES (?, ?)').run(hash(token), Date.now());
    return token;
  }

  /** @param {string} token */
  hasToken(token) {
    return !!token && !!this.db.prepare('SELECT 1 FROM tokens WHERE hash = ?').get(hash(token));
  }

  close() {
    this.db.close();
  }
}
