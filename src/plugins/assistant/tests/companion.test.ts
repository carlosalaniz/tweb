/* The browser's side of the companion's API: connecting, polling and errors. */

import {createRoot} from 'solid-js';

const mocks = vi.hoisted(() => ({
  setToken: undefined as unknown as (token: string) => void,
  invokeApi: vi.fn()
}));

vi.mock('@lib/rootScope', () => ({default: {managers: {apiManager: {invokeApi: mocks.invokeApi}}}}));
vi.mock('@/plugins/assistant/settings', async() => {
  const {createSignal} = await import('solid-js');
  const [token, setToken] = createSignal('');
  mocks.setToken = setToken;
  return {assistantSettings: {
    values: {get token(): string {
      return token();
    }},
    set: async(_: string, value: string) => {
      setToken(value);
    }
  }};
});

import createCompanion, {Companion} from '@/plugins/assistant/companion';

type Answer = {status?: number, body: unknown};
let answers: Record<string, Answer | (() => Answer)>;
let requests: {key: string, token: string, body: any}[];
let companion: Companion, dispose: () => void;

const flush = () => vi.advanceTimersByTimeAsync(0);
const asked = (key: string) => requests.filter((request) => request.key === key).length;

const start = async(token = '') => {
  mocks.setToken(token);
  createRoot((d) => {
    dispose = d;
    companion = createCompanion();
  });
  await flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  requests = [];
  mocks.invokeApi.mockReset().mockResolvedValue({});
  answers = {'GET /status': {body: {status: 'signed_out'}}};
  vi.stubGlobal('fetch', vi.fn(async(url: string, init: RequestInit) => {
    const key = `${init.method} ${url.replace('/assistant/api', '')}`;
    const headers = init.headers as Record<string, string>;
    requests.push({key, token: headers['Authorization'], body: init.body && JSON.parse(init.body as string)});
    const found = answers[key] ?? {body: {ok: true}};
    const {status = 200, body} = typeof found === 'function' ? found() : found;
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), {status});
  }));
});

afterEach(() => {
  dispose?.();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const connectWith = (...states: object[]) => {
  answers['POST /connect'] = {body: {ticket: 'TICKET'}};
  answers['GET /connect'] = () => ({body: states.length > 1 ? states.shift() : states[0]});
};
const approve = (token: string) => ({status: 'approve', url: `tg://login?token=${token}`});

test('connects by approving the login from the open account', async() => {
  await start();
  expect(requests).toEqual([]);

  // -_ are base64url's; the same login is approved once, a renewed one again
  connectWith({status: 'preparing'}, approve('-_8B'), approve('-_8B'), approve('AQID'), {status: 'done', token: 'T'});
  const done = companion.connect();
  await vi.advanceTimersByTimeAsync(5000);
  await done;
  expect(mocks.invokeApi.mock.calls).toEqual([
    ['auth.acceptLoginToken', {token: new Uint8Array([251, 255, 1])}],
    ['auth.acceptLoginToken', {token: new Uint8Array([1, 2, 3])}]
  ]);
  expect(requests.find(({key}) => key === 'GET /connect')!.token).toBe('Bearer TICKET');
  expect(requests[requests.length - 1]).toEqual({key: 'GET /status', token: 'Bearer T', body: undefined});
  expect(companion.connecting()).toBe(undefined);
});

test('asks for the password when Telegram does', async() => {
  await start();
  connectWith({status: 'password', hint: null, wrong: false});
  companion.connect();
  await flush();
  expect(companion.connecting()!.status).toBe('password');
  await companion.sendPassword('p');
  expect(requests[requests.length - 1]).toEqual({key: 'POST /connect/password', token: 'Bearer TICKET', body: {password: 'p'}});
});

test('a refusal, by Telegram or the companion, ends the attempt and says why', async() => {
  await start();
  connectWith(approve('AQID'));
  mocks.invokeApi.mockRejectedValue({type: 'AUTH_TOKEN_INVALID'});
  await companion.connect();
  expect(companion.error()).toBe('Telegram did not let the companion in: AUTH_TOKEN_INVALID');
  expect(asked('DELETE /connect')).toBe(1);

  connectWith({status: 'failed', error: 'This companion belongs to another Telegram account.'});
  await companion.connect();
  expect(companion.error()).toBe('This companion belongs to another Telegram account.');
  expect(companion.connecting()).toBe(undefined);
  expect(companion.hasAccess()).toBe(false);
});

test('only a login link is approved', async() => {
  await start();
  connectWith({status: 'approve', url: 'https://example.com/?token=AQID'});
  await companion.connect();
  expect(mocks.invokeApi).not.toHaveBeenCalled();
  expect(companion.error()).toMatch(/cannot approve/);
});

test('cancelling, or closing the screen, stops it', async() => {
  await start();
  connectWith({status: 'checking'});
  for(const stop of [() => companion.cancelConnect(), () => dispose()]) {
    requests = [];
    companion.connect();
    await flush();
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(asked('GET /connect')).toBe(1);
    expect(asked('DELETE /connect')).toBe(1);
  }
});

test('cancelling before the companion answered stops it too', async() => {
  await start();
  connectWith(approve('AQID'));
  const done = companion.connect();
  companion.cancelConnect();
  await done;
  expect(asked('GET /connect')).toBe(0);
  expect(asked('DELETE /connect')).toBe(1);
  expect(mocks.invokeApi).not.toHaveBeenCalled();
});

test('polls while the companion reconnects and stops once it has', async() => {
  answers['GET /status'] = {body: {status: 'connecting'}};
  await start('T');
  await vi.advanceTimersByTimeAsync(3000);
  expect(asked('GET /status')).toBe(3);

  answers['GET /status'] = {body: {status: 'connected', account: {id: 1, name: 'Me', username: null}}};
  await vi.advanceTimersByTimeAsync(1500);
  expect(companion.state()!.status).toBe('connected');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(asked('GET /status')).toBe(4);
});

test('stops polling when the screen closes', async() => {
  answers['GET /status'] = {body: {status: 'starting'}};
  await start('T');
  dispose();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(asked('GET /status')).toBe(1);
});

test('a token the companion no longer knows is dropped', async() => {
  answers['GET /status'] = {status: 401, body: {error: 'no_access', message: '…'}};
  await start('T');
  expect(companion.hasAccess()).toBe(false);
});

test('a web page instead of the companion keeps the token', async() => {
  for(const status of [200, 404, 502]) {
    answers['GET /status'] = {status, body: '<html></html>'};
    await start('T');
    expect(companion.hasAccess()).toBe(true);
    expect(companion.error()).toMatch(/does not answer/);
    dispose();
  }
});

test('disconnecting gives up the token, unless it failed', async() => {
  await start('T');
  answers['POST /disconnect'] = {status: 502, body: {error: 'telegram', message: 'Could not reach Telegram.'}};
  await companion.disconnect();
  expect(companion.hasAccess()).toBe(true);
  expect(companion.error()).toBe('Could not reach Telegram.');

  delete answers['POST /disconnect'];
  await companion.disconnect();
  expect(companion.hasAccess()).toBe(false);
});
