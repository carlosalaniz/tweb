import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, beforeEach, test} from 'node:test';
import {Connector} from '../src/connector.mjs';
import {Store} from '../src/store.mjs';

const ME = {id: 7};
const OTHER = {id: 8};
const URL = 'tg://login?token=a';
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** @type {string} */
let dir;
/** @type {any[]} */
let clients;
/** @type {any} */
let telegram;
/** @type {(params: any) => Promise<any>} */
let signInQr;
/** @type {Store} */
let store;
/** @type {Connector} */
let connector;

const make = () => new Connector({telegram, store, dir, log: () => {}});

/** @param {any} user signs in as soon as it is approved */
const approvedBy = (user) => async(/** @type {any} */ params) => {
  params.onUrlUpdated(URL);
  await settle();
  params.onQrScanned();
  return user;
};
const hang = (/** @type {any} */ {abortSignal, onUrlUpdated}) => new Promise((_, reject) => {
  onUrlUpdated(URL);
  abortSignal.addEventListener('abort', () => reject(abortSignal.reason));
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'connector-'));
  clients = [];
  store = new Store(':memory:');
  telegram = {
    configured: true,
    state: {status: 'signed_out'},
    adopted: 0,
    adopt: async() => {
      await settle();
      ++telegram.adopted;
      telegram.state = {status: 'connected'};
    },
    logOut: async() => {
      telegram.state = {status: 'signed_out'};
    },
    createClient: (/** @type {string} */ file) => {
      writeFileSync(file, 'session');
      const client = {
        loggedOut: false,
        destroyed: false,
        onError: {add() {}},
        getPasswordHint: async() => 'pet',
        logOut: async() => {
          client.loggedOut = true;
        },
        destroy: async() => {
          client.destroyed = true;
        },
        signInQr: (/** @type {any} */ params) => signInQr(params)
      };
      clients.push(client);
      return client;
    }
  };
  signInQr = approvedBy(ME);
  connector = make();
});
afterEach(async() => {
  await connector.close();
  rmSync(dir, {recursive: true, force: true});
});

const finish = async() => {
  const ticket = connector.start();
  await settle();
  await settle();
  await settle();
  return connector.getState(ticket);
};

test('the first account becomes the owner and its login the session', async() => {
  const ticket = connector.start();
  assert.deepEqual(connector.getState(ticket), {status: 'approve', url: URL});
  await settle();
  await settle();
  await settle();
  const state = connector.getState(ticket);
  assert.ok(state.status === 'done' && store.hasToken(state.token));
  assert.equal(store.hasToken(ticket), false);
  assert.equal(store.getOwner(), 7);
  assert.equal(telegram.adopted, 1);
  assert.equal(clients[0].loggedOut, false);
  // the token is handed out once
  assert.throws(() => connector.getState(ticket), {code: 'expired'});
});

test('another browser of the owner gets in without a second device', async() => {
  await finish();
  const state = await finish();
  assert.equal(state.status, 'done');
  assert.equal(telegram.adopted, 1);
  assert.equal(clients[1].loggedOut, true);
});

test('another account is refused and signed out, even while the companion is signed out', async() => {
  await finish();
  signInQr = approvedBy(OTHER);
  for(const status of ['connected', 'signed_out']) {
    telegram.state = {status};
    assert.deepEqual(await finish(), {status: 'failed', error: 'This companion belongs to another Telegram account.'});
    assert.equal(clients.at(-1).loggedOut, true);
  }
  assert.equal(telegram.adopted, 1);
  assert.equal(store.getOwner(), 7);
});

test('of two accounts connecting at once only one becomes the owner', async() => {
  const first = connector.start();
  signInQr = approvedBy(OTHER);
  const second = connector.start();
  await settle();
  await settle();
  await settle();
  await settle();
  assert.equal(connector.getState(first).status, 'done');
  assert.equal(connector.getState(second).status, 'failed');
  assert.equal(telegram.adopted, 1);
});

test('two-step verification: wrong password, then the right one', async() => {
  /** @type {string[]} */
  const passwords = [];
  signInQr = async(params) => {
    passwords.push(await params.password());
    await params.invalidPasswordCallback();
    passwords.push(await params.password());
    return ME;
  };
  const ticket = connector.start();
  assert.throws(() => connector.submitPassword(ticket, 'early'), {code: 'no_password_needed'});
  await settle();
  assert.deepEqual(connector.getState(ticket), {status: 'password', hint: 'pet', wrong: false});
  connector.submitPassword(ticket, 'bad');
  await settle();
  assert.deepEqual(connector.getState(ticket), {status: 'password', hint: 'pet', wrong: true});
  connector.submitPassword(ticket, 'good');
  await settle();
  await settle();
  assert.equal(connector.getState(ticket).status, 'done');
  assert.deepEqual(passwords, ['bad', 'good']);
});

test('cancelling leaves nothing behind, at the password too', async() => {
  for(const wait of [hang, (/** @type {any} */ params) => params.password()]) {
    signInQr = wait;
    const ticket = connector.start();
    await settle();
    await connector.cancel(ticket);
    assert.throws(() => connector.getState(ticket), {code: 'expired'});
    assert.equal(clients.at(-1).destroyed, true);
  }
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(store.getOwner(), undefined);
});

test('a login Telegram lets in after it was cancelled is ended', async() => {
  /** @type {(user: any) => void} */
  let letIn = () => {};
  signInQr = () => new Promise((resolve) => letIn = resolve);
  const cancelled = connector.cancel(connector.start());
  letIn(ME);
  await cancelled;
  assert.equal(clients[0].loggedOut, true);
  assert.equal(telegram.adopted, 0);
  assert.equal(store.getOwner(), undefined);
});

test('refused app keys say so', async() => {
  signInQr = () => Promise.reject(Object.assign(new Error(), {text: 'API_ID_INVALID'}));
  assert.deepEqual(await finish(), {
    status: 'failed',
    error: 'Telegram refused the api_id or api_hash set on the server.'
  });
});

test('disconnecting frees the companion for any account', async() => {
  const state = await finish();
  await connector.disconnect();
  assert.equal(state.status === 'done' && store.hasToken(state.token), false);
  signInQr = approvedBy(OTHER);
  assert.equal((await finish()).status, 'done');
  assert.equal(store.getOwner(), 8);
});

test('attempts are limited, and need app keys', () => {
  signInQr = hang;
  for(let i = 0; i < 5; ++i) connector.start();
  assert.throws(() => connector.start(), {code: 'busy'});
  telegram.configured = false;
  assert.throws(() => connector.start(), {code: 'unconfigured'});
});

test('logins a crash left behind are removed', () => {
  writeFileSync(join(dir, 'connect-x.session'), '');
  writeFileSync(join(dir, 'telegram.session'), '');
  make();
  assert.deepEqual(readdirSync(dir), ['telegram.session']);
});
