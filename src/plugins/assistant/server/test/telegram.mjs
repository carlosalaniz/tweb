import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, beforeEach, test} from 'node:test';
import {Telegram} from '../src/telegram.mjs';

const ME = {id: 7, displayName: 'Me', username: 'me'};
const rpc = (/** @type {string} */ text) => Object.assign(new Error(text), {text});
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** @type {string} */
let dir;
/** @type {any[]} every client made, the live one last */
let clients;
/** @type {any} what the next clients do */
let behaviour;
/** @type {Telegram} */
let telegram;

function createClient() {
  const client = {
    destroyed: false,
    loggedOut: false,
    onError: {add() {}},
    storage: {self: {fetch: async() => clients.length === 1 ? behaviour.self : null}},
    prepare: async() => {},
    destroy: async() => {
      client.destroyed = true;
    },
    getMe: async() => behaviour.getMe ? behaviour.getMe() : ME,
    logOut: async() => {
      client.loggedOut = true;
    },
    iterDialogs: async function*() {
      ++behaviour.listed;
      yield* await behaviour.dialogs();
    }
  };
  clients.push(client);
  return /** @type {any} */ (client);
}

async function make() {
  telegram = new Telegram({
    sessionFile: join(dir, 'session'),
    credentials: {apiId: 1, apiHash: 'x'},
    log: () => {},
    createClient
  });
  await telegram.start();
  await tick();
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'companion-'));
  clients = [];
  behaviour = {self: null, listed: 0, dialogs: async() => []};
});
afterEach(async() => {
  await telegram.close();
  rmSync(dir, {recursive: true, force: true});
});

test('without credentials nothing is started', async() => {
  telegram = new Telegram({sessionFile: join(dir, 'session'), createClient});
  await telegram.start();
  assert.deepEqual(telegram.state, {status: 'unconfigured'});
  assert.equal(clients.length, 0);
});

test('a kept session connects by itself after a restart', async() => {
  behaviour.self = {userId: 7};
  await make();
  assert.deepEqual(telegram.state, {status: 'connected', account: {id: 7, name: 'Me', username: 'me'}});
});

test('a session ended on the phone is forgotten', async() => {
  behaviour.self = {userId: 7};
  behaviour.getMe = () => Promise.reject(rpc('AUTH_KEY_UNREGISTERED'));
  writeFileSync(join(dir, 'session'), 'old');
  await make();
  await tick();
  assert.equal(telegram.state.status, 'signed_out');
  assert.equal(existsSync(join(dir, 'session')), false);
  assert.equal(clients[0].destroyed, true);
});

test('a network failure keeps the session', async() => {
  behaviour.self = {userId: 7};
  behaviour.getMe = () => Promise.reject(new Error('offline'));
  writeFileSync(join(dir, 'session'), 'old');
  await make();
  assert.deepEqual(telegram.state, {status: 'connecting', error: 'Could not reach Telegram.'});
  assert.equal(existsSync(join(dir, 'session')), true);
});

const dialog = (/** @type {any} */ peer, archived = false) => ({
  isArchived: archived,
  lastMessage: {date: new Date(9000)},
  peer: {username: null, displayName: 'Chat', ...peer}
});

test('the chat list: kinds, no duplicates, cached until refreshed', async() => {
  behaviour.self = {userId: 7};
  behaviour.dialogs = async() => [
    dialog({type: 'user', id: 7, isSelf: true}),
    dialog({type: 'user', id: 8, isBot: true}),
    dialog({type: 'chat', id: -1001, isGroup: true, membersCount: 3, hasContentProtection: true}, true),
    dialog({type: 'chat', id: -1002, isGroup: false, membersCount: 9, hasContentProtection: false}),
    dialog({type: 'user', id: 8, isBot: true})
  ];
  await make();
  const [chats] = await Promise.all([telegram.getChats(), telegram.getChats()]);
  assert.deepEqual(chats.map((chat) => [chat.id, chat.type, chat.title]), [
    [7, 'user', 'Saved Messages'], [8, 'bot', 'Chat'], [-1001, 'group', 'Chat'], [-1002, 'channel', 'Chat']
  ]);
  assert.deepEqual(chats[2], {
    id: -1001, type: 'group', title: 'Chat', username: null, members: 3, archived: true, protected: true, lastMessageAt: 9000
  });
  assert.equal(behaviour.listed, 1);
  await telegram.getChats({refresh: true});
  assert.equal(behaviour.listed, 2);
});

test('the chat list notices a session ended on the phone', async() => {
  behaviour.self = {userId: 7};
  behaviour.dialogs = () => Promise.reject(rpc('SESSION_REVOKED'));
  await make();
  const results = await Promise.allSettled([telegram.getChats(), telegram.getChats()]);
  for(const result of results) {
    assert.equal(result.status === 'rejected' && result.reason.code, 'not_connected');
  }
  assert.equal(telegram.state.status, 'signed_out');
  assert.equal(clients.length, 2);
});

test('adopting a session replaces the empty one', async() => {
  await make();
  writeFileSync(join(dir, 'session'), 'empty');
  writeFileSync(join(dir, 'new'), 'signed in');
  await telegram.adopt(join(dir, 'new'));
  assert.equal(clients[0].destroyed, true);
  assert.equal(readFileSync(join(dir, 'session'), 'utf8'), 'signed in');
  assert.equal(existsSync(join(dir, 'new')), false);
});

test('logging out ends the Telegram session', async() => {
  behaviour.self = {userId: 7};
  await make();
  await telegram.logOut();
  assert.equal(clients[0].loggedOut, true);
  assert.deepEqual(telegram.state, {status: 'signed_out'});
  await assert.rejects(telegram.getChats(), {code: 'not_connected'});
});

test('a client leaves the stop signals to the companion', async() => {
  await make();
  const real = new Telegram({sessionFile: join(dir, 'real'), credentials: {apiId: 1, apiHash: 'x'}, log: () => {}});
  const count = () => process.listenerCount('SIGTERM') + process.listenerCount('SIGINT') + process.listenerCount('beforeExit');
  const before = count();
  await real.start();
  assert.equal(real.state.status, 'signed_out');
  assert.equal(count(), before);
  await real.close();
});
