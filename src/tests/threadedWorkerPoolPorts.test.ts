import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {AppManagersManager} from '@appManagers/appManagersManager';
import {CryptoMessagePort} from '@lib/crypto/cryptoMessagePort';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import App from '@config/app';
import {holdWebLock} from '@config/broadcastChannel';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import portTasks from '@/tests/helpers/portTasks';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';

let manager: AppManagersManager;
let asked: {payload: any, tab: MessagePort}[];
let channels: MessageChannel[];
let cryptoWorkers: number;

const channel = () => {
  const created = new MessageChannel();
  channels.push(created);
  return created;
};

const busy = () => cryptoMessagePort.onBusy!();
// the tab a request went to (none: every tab), by its place among the test's tabs - a port is not printed on a mismatch
const askedOf = (tabs: MessagePort[]) => asked.map(({payload, tab}) => ({...payload, tab: tab ? tabs.indexOf(tab) : 'all'}));
const pool = () => manager['threadedSharedWorkers'].crypto;
// a pool of two members, each with the first tab's port: the second one asked for as the first got busy
const grownPool = () => {
  const tab = channel().port1;
  manager.onThreadedPort('crypto', 0, tab, channel().port2);
  expect(asked, 'nothing to ask of a tab of a pool that has not grown').toEqual([]);

  busy();
  expect(askedOf([tab]), 'the tabs there are asked for one more').toEqual([{type: 'crypto', workers: 2, tab: 'all'}]);
  const grown = channel();
  manager.onThreadedPort('crypto', 1, tab, grown.port2);
  asked.length = 0;
  return {tab, grown};
};

beforeEach(() => {
  installWebLocks();
  channels = [];
  asked = [];
  const mainPort = MTProtoMessagePort.getInstance<false>() ?? new MTProtoMessagePort<false>(false);
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue(mainPort as any);
  vi.spyOn(mainPort, 'invokeVoid').mockImplementation((type, payload, tab) => {
    type === 'growThreadedWorkers' && asked.push({payload, tab: tab as MessagePort});
  });
  vi.spyOn(mainPort, 'addEventListener').mockImplementation(noop);

  // the pool's size follows the machine's processors, and one of a single processor never grows
  cryptoWorkers = App.cryptoWorkers;
  App.cryptoWorkers = 2;

  manager = new AppManagersManager();
  manager.start();
});

afterEach(() => {
  [...pool().members.values()].forEach((port) => cryptoMessagePort.detachPort(port));
  channels.forEach(({port1, port2}) => (port1.close(), port2.close()));
  App.cryptoWorkers = cryptoWorkers;
  vi.restoreAllMocks();
  removeWebLocks();
});

test('a tab opened after the crypto pool grew is asked to have as many members as the tabs of before', () => {
  const {tab: firstTab} = grownPool();
  const laterTab = channel().port1;
  const notTaken = channel();
  const postMessage = vi.spyOn(cryptoMessagePort as any, 'postMessage');
  manager.onThreadedPort('crypto', 0, laterTab, notTaken.port2);
  expect(askedOf([firstTab, laterTab]), 'the tab that came later is told the size the pool has').toEqual([{type: 'crypto', workers: 2, tab: 1}]);
  expect(pool().members.size, 'its port to a member the worker has is not taken').toBe(2);
  expect(portTasks(postMessage, notTaken.port2).map((task) => task.type), 'and the worker is told so, to let go of the lock it holds for it').toEqual(['close']);
});

test('a crypto worker that is gone gives its place up, and the tabs that stay are asked to make it anew', async() => {
  const {tab, grown} = grownPool();

  // the worker of the member tells the lock it holds, and goes with its tab: the browser lets the lock go
  const workerGone = holdWebLock('lock-member-1', 'exclusive');
  grown.port1.postMessage({type: 'lock', payload: 'lock-member-1', id: 0});
  await vi.waitFor(async() => expect((await navigator.locks.query()).pending).toHaveLength(1));
  expect(pool().members.size).toBe(2);

  workerGone();
  await vi.waitFor(() => expect(pool().members.has(1), 'the place of the member is free').toBe(false));
  expect((cryptoMessagePort as any).sendPorts.includes(grown.port2), 'nothing more is sent to it').toBe(false);
  expect(askedOf([tab]), 'the tabs that stay are asked for it again').toEqual([{type: 'crypto', workers: 2, anew: 1, tab: 'all'}]);

  const anew = channel();
  manager.onThreadedPort('crypto', 1, tab, anew.port2);
  expect(pool().members.get(1) === anew.port2, 'the member made anew takes the place').toBe(true);
});

test('a call that waited for a crypto worker that is gone is asked again of one that is there', async() => {
  const cryptoPort = new CryptoMessagePort<false>();
  // nothing is posted under test: what would have gone to a port is read off the spy
  const postMessage = vi.spyOn(cryptoPort as any, 'postMessage');
  const invokesSentTo = (port: MessagePort) => portTasks(postMessage, port).filter((task) => task.type === 'invoke');

  const gone = channel(), alive = channel();
  cryptoPort.attachPort(gone.port2);
  cryptoPort.attachPort(alive.port2);

  // the first call of a spread method goes to the first port
  const call = cryptoPort.invokeCrypto('aes-encrypt', new Uint8Array(16), new Uint8Array(32), new Uint8Array(32));
  await vi.waitFor(() => expect(invokesSentTo(gone.port2)).toHaveLength(1));
  expect(invokesSentTo(alive.port2), 'not asked of the other worker yet').toHaveLength(0);

  cryptoPort.detachPort(gone.port2);
  await vi.waitFor(() => expect(invokesSentTo(alive.port2), 'asked again of the worker that is there').toHaveLength(1));

  const [task] = invokesSentTo(alive.port2);
  expect(task.payload.payload.method).toBe('aes-encrypt');
  alive.port1.postMessage({type: 'result', id: 0, payload: {taskId: task.id, result: 'answered'}});
  expect(await call, 'answered by it').toBe('answered');
  cryptoPort.detachPort(alive.port2);
});

test('a call that handed its buffers over fails once its crypto worker is gone', async() => {
  const cryptoPort = new CryptoMessagePort<false>();
  const gone = channel();
  cryptoPort.attachPort(gone.port2);

  const data = new Uint8Array(16);
  const call = cryptoPort.invokeCryptoNew({method: 'aes-ctr-process', args: [{id: 0, data, operation: 'encrypt'}], transfer: [data.buffer]});
  await pause(0);
  cryptoPort.detachPort(gone.port2);

  await expect(call).rejects.toMatchObject({type: 'PORT_DISCONNECTED'});
});

test('a call made as the last crypto worker went leaves the turns of the workers that come as they were', async() => {
  const cryptoPort = new CryptoMessagePort<false>();
  const postMessage = vi.spyOn(cryptoPort as any, 'postMessage');
  const gone = channel();
  cryptoPort.attachPort(gone.port2);
  void cryptoPort.invokeCrypto('aes-encrypt', new Uint8Array(16), new Uint8Array(32), new Uint8Array(32));
  await pause(0);
  cryptoPort.detachPort(gone.port2);
  await pause(0);

  const first = channel().port2, second = channel().port2;
  cryptoPort.attachPort(first);
  cryptoPort.attachPort(second);
  // the call that waited goes to whoever came
  await pause(0);
  postMessage.mockClear();
  void cryptoPort.invokeCrypto('aes-encrypt', new Uint8Array(16), new Uint8Array(32), new Uint8Array(32));
  await pause(0);

  const invokes = (port: MessagePort) => portTasks(postMessage, port).filter((task) => task.type === 'invoke').length;
  expect(invokes(first) + invokes(second), 'asked of one worker, not of every one').toBe(1);
  cryptoPort.detachPort(first);
  cryptoPort.detachPort(second);
});
