import {randomBytes} from 'node:crypto';
import {readdirSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {ApiError} from './errors.mjs';
import {describe, removeSession} from './telegram.mjs';

/**
 * @typedef {{status: 'preparing' | 'checking'}
 *   | {status: 'approve', url: string}
 *   | {status: 'password', hint: string | null, wrong: boolean}
 *   | {status: 'done', token: string}
 *   | {status: 'failed', error: string}} ConnectState
 * @typedef {{
 *   state: ConnectState,
 *   controller: AbortController,
 *   done: Promise<void>,
 *   password?: PromiseWithResolvers<string>
 * }} Attempt
 */

const TIMEOUT_MS = 5 * 60_000;
// anyone who can open the page can start one, and each is a connection to Telegram
const MAX_ATTEMPTS = 5;
const FILE_PREFIX = 'connect-';

/**
 * Gives a browser access. The companion asks Telegram for a login, and the
 * browser approves it from the account it is signed in to, as a phone does by
 * scanning a QR code. Telegram then tells the companion whose account that is:
 * the first one becomes the owner, and nobody else gets in after it.
 */
export class Connector {
  /** @type {Map<string, Attempt>} by ticket */
  #attempts = new Map();
  /** One login is settled at a time: two first ones must not both become the owner. */
  #settling = Promise.resolve();
  #closed = false;

  /**
   * @param {{
   *   telegram: import('./telegram.mjs').Telegram,
   *   store: import('./store.mjs').Store,
   *   dir: string,
   *   log?: (message: string) => void
   * }} options
   */
  constructor({telegram, store, dir, log = console.log}) {
    this.telegram = telegram;
    this.store = store;
    this.dir = dir;
    this.log = log;
    // logins a crash left behind
    for(const name of readdirSync(dir)) if(name.startsWith(FILE_PREFIX)) rmSync(join(dir, name));
  }

  /** @returns {string} the ticket that follows this login */
  start() {
    if(!this.telegram.configured) {
      throw new ApiError(
        409, 'unconfigured',
        'The companion has no Telegram app keys. Set TELEGRAM_API_ID and TELEGRAM_API_HASH on the server and restart it.'
      );
    }
    if(this.#closed || this.#attempts.size >= MAX_ATTEMPTS) {
      throw new ApiError(429, 'busy', 'Too many connections are being made. Try again in a few minutes.');
    }

    const ticket = randomBytes(32).toString('base64url');
    const controller = new AbortController();
    /** @type {Attempt} */
    const attempt = {state: {status: 'preparing'}, controller, done: Promise.resolve()};
    this.#attempts.set(ticket, attempt);
    const timeout = setTimeout(() => {
      controller.abort();
      this.#attempts.delete(ticket);
    }, TIMEOUT_MS);
    timeout.unref();
    attempt.done = this.#run(attempt);
    return ticket;
  }

  /** @param {string} ticket */
  #get(ticket) {
    const attempt = this.#attempts.get(ticket);
    if(!attempt) throw new ApiError(410, 'expired', 'Connecting took too long. Try again.');
    return attempt;
  }

  /** @param {string} ticket */
  getState(ticket) {
    const {state} = this.#get(ticket);
    if(state.status === 'done' || state.status === 'failed') this.#attempts.delete(ticket);
    return state;
  }

  /**
   * @param {string} ticket
   * @param {unknown} password
   */
  submitPassword(ticket, password) {
    const attempt = this.#get(ticket);
    if(!attempt.password) throw new ApiError(409, 'no_password_needed', 'Telegram is not asking for a password.');
    if(typeof password !== 'string' || !password) throw new ApiError(400, 'bad_request', 'Enter the password.');
    attempt.state = {status: 'checking'};
    attempt.password.resolve(password);
    attempt.password = undefined;
  }

  /** @param {string} ticket */
  async cancel(ticket) {
    const attempt = this.#attempts.get(ticket);
    this.#attempts.delete(ticket);
    attempt?.controller.abort();
    await attempt?.done;
  }

  /** @param {Attempt} attempt */
  async #run(attempt) {
    const {signal} = attempt.controller;
    const file = join(this.dir, `${FILE_PREFIX}${randomBytes(8).toString('hex')}.session`);
    const client = this.telegram.createClient(file);
    client.onError.add((err) => this.log(`telegram login: ${err.message}`));
    let wrong = false, signedIn = false;

    try {
      const user = await client.signInQr({
        abortSignal: signal,
        onUrlUpdated: (url) => {
          attempt.state = {status: 'approve', url};
        },
        onQrScanned: () => {
          attempt.state = {status: 'checking'};
        },
        password: async() => {
          const hint = await client.getPasswordHint().catch(() => null);
          signal.throwIfAborted();
          /** @type {PromiseWithResolvers<string>} */
          const password = attempt.password = Promise.withResolvers();
          signal.addEventListener('abort', () => password.reject(signal.reason), {once: true});
          attempt.state = {status: 'password', hint, wrong};
          return password.promise;
        },
        invalidPasswordCallback: () => {
          wrong = true;
        }
      });
      signedIn = true;
      attempt.state = {status: 'checking'};

      const settled = this.#settling.then(async() => {
        signal.throwIfAborted();
        const owner = this.store.getOwner();
        if(owner && owner !== user.id) {
          throw new ApiError(403, 'other_account', 'This companion belongs to another Telegram account.');
        }
        // before the session: a crash between the two must not leave one that anybody can claim
        if(!owner) this.store.setOwner(user.id);
        if(this.telegram.state.status === 'signed_out') {
          await client.destroy();
          signedIn = false;
          await this.telegram.adopt(file);
        }
        return this.store.createToken();
      });
      this.#settling = settled.then(() => {}, () => {});
      attempt.state = {status: 'done', token: await settled};
    } catch(err) {
      const error = err instanceof ApiError ? err.message : describe(err);
      if(!signal.aborted) this.log(`telegram login: ${error}`);
      attempt.state = {status: 'failed', error};
    } finally {
      // the companion keeps one device: a login that only proved whose browser it is, or was refused, is ended
      if(signedIn) await client.logOut().catch((err) => this.log(`telegram login: could not end it: ${describe(err)}`));
      await client.destroy();
      removeSession(file);
    }
  }

  /** Signs the companion out and frees it for any account. */
  async disconnect() {
    await this.telegram.logOut();
    this.store.clearOwner();
  }

  async close() {
    this.#closed = true;
    await Promise.all([...this.#attempts.keys()].map((ticket) => this.cancel(ticket)));
  }
}
