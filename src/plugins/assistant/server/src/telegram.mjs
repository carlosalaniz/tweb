import {renameSync, rmSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {NodePlatform, TelegramClient} from '@mtcute/node';
import {ApiError} from './errors.mjs';

/**
 * @typedef {{id: number, name: string, username: string | null}} Account
 * @typedef {{
 *   id: number,
 *   type: 'user' | 'bot' | 'group' | 'channel',
 *   title: string,
 *   username: string | null,
 *   members: number | null,
 *   archived: boolean,
 *   protected: boolean,
 *   lastMessageAt: number | null
 * }} ChatInfo `id` is the marked one (-100… for channels and supergroups)
 * @typedef {{status: 'unconfigured' | 'starting'}
 *   | {status: 'signed_out', error?: string}
 *   | {status: 'connecting', error?: string}
 *   | {status: 'connected', account: Account}} TelegramState
 */

const RETRY_MS = 30_000;
const CHATS_TTL_MS = 60_000;

const SIGNED_OUT_ERRORS = new Set([
  'AUTH_KEY_UNREGISTERED', 'AUTH_KEY_INVALID', 'AUTH_KEY_DUPLICATED', 'SESSION_REVOKED', 'SESSION_EXPIRED',
  'USER_DEACTIVATED', 'USER_DEACTIVATED_BAN'
]);

/** @param {unknown} err the server's error name, e.g. `AUTH_KEY_UNREGISTERED` */
const rpcText = (err) => /** @type {{text?: string}} */ (err)?.text ?? '';

/** @param {unknown} err */
export const isSignedOut = (err) => SIGNED_OUT_ERRORS.has(rpcText(err));

/** @param {unknown} err */
export function describe(err) {
  const text = rpcText(err);
  if(text.startsWith('API_ID_')) return 'Telegram refused the api_id or api_hash set on the server.';
  if(text.startsWith('FLOOD')) return 'Telegram asks to wait before trying again. Try later.';
  return text ? `Telegram answered: ${text}` : 'Could not reach Telegram.';
}

/** @param {import('@mtcute/node').User} user */
const toAccount = (user) => ({id: user.id, name: user.displayName, username: user.username});

/**
 * @param {import('@mtcute/node').Dialog} dialog
 * @returns {ChatInfo}
 */
function toChatInfo(dialog) {
  const {peer} = dialog;
  const common = {
    id: peer.id,
    username: peer.username,
    archived: dialog.isArchived,
    lastMessageAt: dialog.lastMessage?.date.getTime() ?? null
  };

  if(peer.type === 'user') {
    return {
      ...common,
      type: peer.isBot ? 'bot' : 'user',
      title: peer.isSelf ? 'Saved Messages' : peer.displayName,
      members: null,
      protected: false
    };
  }

  return {
    ...common,
    type: peer.isGroup ? 'group' : 'channel',
    title: peer.displayName,
    members: peer.membersCount,
    protected: peer.hasContentProtection
  };
}

/**
 * mtcute closes its database by itself as soon as a stop signal comes, and a
 * client that is destroyed after that writes to a closed one and throws.
 * `main.mjs` closes every client on those signals.
 */
class Platform extends NodePlatform {
  /** @override */
  beforeExit = () => () => {};
}

/** @param {string} file */
export function removeSession(file) {
  for(const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, {force: true});
}

/**
 * The companion's own Telegram device: its session and the chat list. The
 * session is made by `Connector` and handed over with `adopt`.
 */
export class Telegram {
  /** @type {TelegramState} */
  state = {status: 'starting'};
  /** @type {TelegramClient | undefined} */
  #client;
  /** @type {{at: number, list: Promise<ChatInfo[]>} | undefined} */
  #chats;
  #closing = new AbortController();

  /**
   * @param {{
   *   sessionFile: string,
   *   credentials?: {apiId: number, apiHash: string},
   *   log?: (message: string) => void,
   *   createClient?: (sessionFile: string) => TelegramClient
   * }} options
   */
  constructor({sessionFile, credentials, log = console.log, createClient}) {
    this.sessionFile = sessionFile;
    this.configured = !!credentials;
    this.log = log;
    this.createClient = createClient ?? ((file) => new TelegramClient({
      apiId: /** @type {NonNullable<typeof credentials>} */ (credentials).apiId,
      apiHash: /** @type {NonNullable<typeof credentials>} */ (credentials).apiHash,
      storage: file,
      platform: new Platform(),
      logLevel: 2,
      // what Settings > Devices shows
      initConnectionOptions: {deviceModel: 'tweb Assistant', systemVersion: 'Companion', appVersion: '0.1.0'}
    }));
  }

  async start() {
    if(!this.configured) {
      this.state = {status: 'unconfigured'};
      return;
    }

    const client = this.#client = this.createClient(this.sessionFile);
    client.onError.add((err) => this.log(`telegram: ${err.message}`));
    await client.prepare();
    if(await client.storage.self.fetch()) {
      this.state = {status: 'connecting'};
      void this.#resume(client);
    } else {
      this.state = {status: 'signed_out'};
    }
  }

  /** @param {TelegramClient} client */
  async #resume(client) {
    while(this.#client === client && !this.#closing.signal.aborted) {
      try {
        const user = await client.getMe();
        if(this.#client === client) this.state = {status: 'connected', account: toAccount(user)};
        return;
      } catch(err) {
        if(this.#client !== client || this.#closing.signal.aborted) return;
        if(isSignedOut(err)) return this.#reset('Telegram ended this session. Connect again.');
        this.log(`telegram: ${describe(err)}`);
        this.state = {status: 'connecting', error: describe(err)};
        await sleep(RETRY_MS, undefined, {signal: this.#closing.signal}).catch(() => {});
      }
    }
  }

  /**
   * Forgets the session and starts from an empty one, or from `replacement`.
   * @param {string} [error]
   * @param {string} [replacement] a session file no client has open
   */
  async #reset(error, replacement) {
    const client = this.#client;
    this.#client = undefined;
    this.#chats = undefined;
    this.state = {status: 'starting'};
    await client?.destroy();
    removeSession(this.sessionFile);
    if(replacement) renameSync(replacement, this.sessionFile);
    if(this.#closing.signal.aborted) return;
    await this.start();
    // a new session has no account in it, so it is signed out
    if(error) this.state = {status: 'signed_out', error};
  }

  /** @param {string} sessionFile a signed-in session no client has open */
  adopt(sessionFile) {
    return this.#reset(undefined, sessionFile);
  }

  async logOut() {
    const client = this.#connectedClient();
    try {
      await client.logOut();
    } catch(err) {
      if(!isSignedOut(err)) throw new ApiError(502, 'telegram', describe(err));
    }
    if(this.#client === client) await this.#reset();
  }

  #connectedClient() {
    if(this.state.status !== 'connected' || !this.#client) {
      throw new ApiError(409, 'not_connected', 'Telegram is not connected.');
    }
    return this.#client;
  }

  /** @param {{refresh?: boolean}} [options] */
  async getChats({refresh} = {}) {
    const client = this.#connectedClient();
    if(!this.#chats || refresh || Date.now() - this.#chats.at > CHATS_TTL_MS) {
      this.#chats = {at: Date.now(), list: this.#loadChats(client)};
    }

    const chats = this.#chats;
    try {
      return await chats.list;
    } catch(err) {
      if(this.#chats === chats) this.#chats = undefined;
      if(isSignedOut(err)) {
        // several requests may share the failed list; the first one resets
        if(this.#client === client) await this.#reset('Telegram ended this session. Connect again.');
        throw new ApiError(409, 'not_connected', 'Telegram ended this session. Connect again.');
      }
      this.log(`telegram chats: ${describe(err)}`);
      throw new ApiError(502, 'telegram', describe(err));
    }
  }

  /** @param {TelegramClient} client */
  async #loadChats(client) {
    /** @type {Map<number, ChatInfo>} */
    const chats = new Map();
    // a chat that gets a message between two pages comes twice
    for await (const dialog of client.iterDialogs({archived: 'keep'})) {
      const info = toChatInfo(dialog);
      if(!chats.has(info.id)) chats.set(info.id, info);
    }
    return [...chats.values()];
  }

  async close() {
    this.#closing.abort();
    await this.#client?.destroy();
  }
}
