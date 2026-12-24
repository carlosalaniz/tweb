import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {createApi} from '../src/http.mjs';
import {Store} from '../src/store.mjs';

let base = '';
/** @type {string[]} */
const calls = [];
/** @type {string[]} */
const logged = [];
const store = new Store(':memory:');
const server = createApi({
  store,
  log: (message) => logged.push(message),
  connector: {
    start: () => 'TICKET',
    getState: (ticket) => {
      calls.push(`state ${ticket}`);
      return {status: 'preparing'};
    },
    submitPassword: (ticket, password) => void calls.push(`password ${ticket} ${password}`),
    cancel: async(ticket) => void calls.push(`cancel ${ticket}`),
    disconnect: async() => {
      throw new Error('secret detail');
    }
  },
  telegram: {
    state: {status: 'signed_out'},
    getChats: async(options) => {
      calls.push(`chats ${options?.refresh}`);
      return [];
    }
  }
});

before(async() => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/assistant/api`;
});
after(() => server.close());

/**
 * @param {string} method
 * @param {string} path
 * @param {{token?: string, body?: unknown, type?: string}} [options]
 */
async function call(method, path, {token, body, type = 'application/json'} = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(token && {authorization: `Bearer ${token}`}),
      ...(body !== undefined && {'content-type': type})
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  });
  return {status: res.status, body: await res.json(), headers: res.headers};
}

test('the account is out of reach without a token, a ticket included', async() => {
  assert.equal((await call('GET', '/health')).status, 200);
  for(const [method, path] of [
    ['GET', '/status'], ['POST', '/disconnect'], ['GET', '/chats'], ['GET', '/nothing'], ['GET', '/constructor']
  ]) {
    for(const token of [undefined, 'wrong', 'TICKET']) {
      assert.equal((await call(method, path, {token})).status, 401, `${method} ${path}`);
    }
  }
  assert.deepEqual(calls, []);
});

test('connecting is followed with the ticket', async() => {
  assert.deepEqual((await call('POST', '/connect')).body, {ticket: 'TICKET'});
  const state = await call('GET', '/connect', {token: 'TICKET'});
  assert.deepEqual(state.body, {status: 'preparing'});
  assert.equal(state.headers.get('access-control-allow-origin'), null);
  assert.equal(state.headers.get('cache-control'), 'no-store');
  await call('POST', '/connect/password', {token: 'TICKET', body: {password: 'p'}});
  await call('DELETE', '/connect', {token: 'TICKET'});
  assert.deepEqual(calls.splice(0), ['state TICKET', 'password TICKET p', 'cancel TICKET']);
});

test('a token opens the account until the owner is cleared', async() => {
  const token = store.createToken();
  assert.deepEqual((await call('GET', '/status', {token})).body, {status: 'signed_out'});
  assert.deepEqual((await call('GET', '/chats?refresh', {token})).body, {chats: []});
  assert.deepEqual(calls, ['chats true']);
  assert.equal((await call('GET', '/nothing', {token})).status, 404);

  // an unexpected failure goes to the log, not to the browser
  const failed = await call('POST', '/disconnect', {token});
  assert.equal(failed.status, 500);
  assert.ok(!JSON.stringify(failed.body).includes('secret detail'));
  assert.ok(logged[0].includes('secret detail'));

  assert.ok(!JSON.stringify(store.db.prepare('SELECT * FROM tokens').all()).includes(token));
  store.clearOwner();
  assert.equal((await call('GET', '/status', {token})).status, 401);
});

test('bad bodies are refused', async() => {
  const send = (/** @type {unknown} */ body, type = 'application/json') => call('POST', '/connect/password', {body, type});
  assert.equal((await send({password: 'p'}, 'text/plain')).status, 415);
  assert.equal((await send('{')).status, 400);
  assert.equal((await send('null')).status, 400);
  assert.equal((await send({password: 'x'.repeat(20_000)})).status, 413);
});
