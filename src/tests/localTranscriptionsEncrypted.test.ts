import {afterEach, beforeAll, beforeEach, describe, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {IDBFactory} from 'fake-indexeddb';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

import {AppStoragesManager} from '@appManagers/appStoragesManager';
import LocalTranscriptions, {
  TRANSCRIPTIONS_CLEARED_KEY,
  type LocalTranscriptionsRecords
} from '@appManagers/utils/messages/localTranscriptions';
import {getDatabaseState} from '@config/databases/state';
import deferredPromise from '@helpers/cancellablePromise';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import EncryptedStorageLayer from '@lib/encryptedStorageLayer';
import IDBStorage, {IDB} from '@lib/files/idb';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import AppStorage from '@lib/storage';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';
import {createEncryptedTranscriptions, saveAsAnotherWorker} from '@/tests/helpers/encryptedTranscriptions';
import {decryptForTest, encryptForTest, fakeEncryptionKey, setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';
import {makeLocalTranscriptionsStorage} from '@/tests/helpers/localTranscriptionsStorage';

const KEY = fakeEncryptionKey(0x3c);

beforeAll(() => {
  setUpFakeIndexedDB();
});

beforeEach(() => {
  vi.restoreAllMocks();
  IDB.closeDatabases();
  (IDB as any).INSTANCES.length = 0;
  (AppStorage as any).STORAGES.length = 0;
  (EncryptedStorageLayer as any).instances.clear();
  (globalThis as any).indexedDB = new IDBFactory();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('encrypted transcriptions with passcode on', () => {
  test('a passcode turned on before any transcription was asked for encrypts the slot\'s kept ones', async() => {
    DeferredIsUsingPasscode.resolveDeferred(false);
    EncryptionKeyStore.save(undefined);

    const db = getDatabaseState(2);
    const kept = {text: 'Hello there', language: 'en', documentId: '5'};
    await new IDBStorage(db, 'transcriptions').save('100_7', kept);

    const getAllKeys = vi.spyOn(IDBStorage.prototype, 'getAllKeys');
    const manager = new AppStoragesManager(2, Promise.resolve() as any);
    expect(getAllKeys).not.toHaveBeenCalled();
    getAllKeys.mockRestore();

    DeferredIsUsingPasscode.resolveDeferred(true);
    EncryptionKeyStore.save(KEY);
    await AppStorage.toggleEncryptedForAll(true);

    expect(await new IDBStorage(db, 'transcriptions').getAllEntries()).toEqual([]);
    const encrypted = Object.fromEntries(await new IDBStorage(db, 'transcriptions__encrypted').getAllEntries());
    expect(Object.keys(encrypted).sort()).toEqual(['data', 'revision']);
    expect(decryptForTest(encrypted.data, KEY)).toEqual({'100_7': kept});
    expect(await manager.getBotStore('transcriptions').get('100_7')).toEqual(kept);
  });

  test('with the passcode on, "Clear cache" in another worker is not undone by this one, nor what it cleared served', async() => {
    const {db, store} = createEncryptedTranscriptions(3, KEY);
    const USER = 200 as PeerId;
    const onDisk = async() => {
      return decryptForTest(await new IDBStorage(db, 'transcriptions__encrypted').get('data') as Uint8Array, KEY);
    };

    await store.set(USER, 1, {text: 'cleared'}, Date.now());
    await vi.waitFor(async() => expect(await onDisk()).toHaveProperty(`${USER}_1`));
    expect(await store.get(USER, 1)).toEqual({text: 'cleared'});

    const cleared = Date.now();
    await saveAsAnotherWorker(new IDBStorage(db, 'transcriptions__encrypted'), {[TRANSCRIPTIONS_CLEARED_KEY]: cleared}, KEY);

    expect(await store.get(USER, 1)).toBeUndefined();
    await store.set(USER, 2, {text: 'new'}, cleared + 1);
    await vi.waitFor(async() => expect(await onDisk()).toHaveProperty(`${USER}_2`));
    expect(await onDisk()).toEqual({[TRANSCRIPTIONS_CLEARED_KEY]: cleared, [`${USER}_2`]: {text: 'new', startedAt: cleared + 1}, index_2: `${USER}_2`});
    expect(await store.get(USER, 1)).toBeUndefined();
  });

  test('with the passcode on, a write holds the store till it is on the disk, encrypted: a clear after it is not overwritten', async() => {
    const {raw, store} = createEncryptedTranscriptions(4, KEY);
    const USER = 200 as PeerId;
    const onDisk = async() => decryptForTest(await raw.get('data') as Uint8Array, KEY);

    const encrypt = EncryptedStorageLayer.encrypt.bind(EncryptedStorageLayer);
    const encrypting = deferredPromise<void>();
    const resume = deferredPromise<void>();
    const spy = vi.spyOn(EncryptedStorageLayer, 'encrypt').mockImplementation(async(data) => {
      if(data[`${USER}_3`]) {
        encrypting.resolve();
        await resume;
      }

      return encrypt(data);
    });

    try {
      let written = false;
      const writing = store.set(USER, 3, {text: 'kept'}, Date.now()).then(() => written = true);
      await encrypting;
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(written).toBe(false);

      resume.resolve();
      await writing;
      expect(await onDisk()).toHaveProperty(`${USER}_3`);

      const mark = {[TRANSCRIPTIONS_CLEARED_KEY]: Date.now()};
      await saveAsAnotherWorker(raw, mark, KEY);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(await onDisk()).toEqual(mark);
    } finally {
      resume.resolve();
      spy.mockRestore();
    }
  });

  test('with the passcode on, a transcription another worker kept after this one missed it is read: the miss is not trusted', async() => {
    const {raw, store} = createEncryptedTranscriptions(1, KEY);
    const USER = 200 as PeerId;

    await store.set(USER, 1, {text: 'first'}, Date.now());
    await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_1`));
    expect(await store.get(USER, 2)).toBeUndefined();

    await saveAsAnotherWorker(raw, {[`${USER}_1`]: {text: 'first'}, [`${USER}_2`]: {text: 'second'}}, KEY);

    expect(await store.get(USER, 2)).toEqual({text: 'second'});
    expect(await store.get(USER, 1)).toEqual({text: 'first'});
  });

  test('with the passcode on, a message\'s transcription another worker deleted is not served from what this one read', async() => {
    const {raw, store} = createEncryptedTranscriptions(3, KEY);
    const USER = 200 as PeerId;

    await store.set(USER, 1, {text: 'deleted'}, Date.now());
    await store.set(USER, 2, {text: 'kept'}, Date.now());
    await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_2`));
    expect(await store.get(USER, 1)).toEqual({text: 'deleted'});

    await saveAsAnotherWorker(raw, {[`${USER}_2`]: {text: 'kept'}}, KEY);

    expect(await store.get(USER, 1)).toBeUndefined();
    expect(await store.get(USER, 2)).toEqual({text: 'kept'});
  });

  test('with the passcode on, a write is called off while the store cannot be checked: another worker\'s write is not undone', async() => {
    const {raw, store} = createEncryptedTranscriptions(2, KEY);
    const USER = 300 as PeerId;
    const onDisk = async() => decryptForTest(await raw.get('data') as Uint8Array, KEY);

    await store.set(USER, 1, {text: 'mine'}, Date.now());
    await vi.waitFor(async() => expect(await onDisk()).toHaveProperty(`${USER}_1`));

    const other = {...await onDisk(), [`${USER}_2`]: {text: 'other'}};
    await saveAsAnotherWorker(raw, other, KEY);

    const get = IDBStorage.prototype.get;
    const spy = vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, key: any) {
      if(key === 'revision') return Promise.reject(new Error('not now'));
      return get.call(this, key);
    } as any);

    try {
      await store.deleteMessages(USER, [1]);
    } finally {
      spy.mockRestore();
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await onDisk()).toHaveProperty(`${USER}_2`, {text: 'other'});

    await store.deleteMessages(USER, [1]);
    await vi.waitFor(async() => expect(await onDisk()).not.toHaveProperty(`${USER}_1`));
    expect(await onDisk()).toHaveProperty(`${USER}_2`, {text: 'other'});
  });

  test('with the passcode on, "Clear cache" keeps the clear mark in the very write that clears the rest', async() => {
    const {raw, store} = createEncryptedTranscriptions(4, KEY);
    const USER = 200 as PeerId;
    const onDisk = async() => decryptForTest(await raw.get('data') as Uint8Array, KEY);

    await store.set(USER, 1, {text: 'cleared'}, Date.now());
    await vi.waitFor(async() => expect(await onDisk()).toHaveProperty(`${USER}_1`));

    const clear = vi.spyOn(IDBStorage.prototype, 'clear');
    try {
      await store.clear();
      const encryptedClears = clear.mock.contexts.filter((context: any) => context.storeName === 'transcriptions__encrypted');
      expect(encryptedClears).toEqual([]);
    } finally {
      clear.mockRestore();
    }

    const kept = await onDisk();
    expect(kept).toHaveProperty(TRANSCRIPTIONS_CLEARED_KEY);
    expect(kept).not.toHaveProperty(`${USER}_1`);
    expect(await store.get(USER, 1)).toBeUndefined();
  });

  test('with the passcode on, what this worker holds is not served while whether another worker changed it cannot be told', async() => {
    const {raw, store} = createEncryptedTranscriptions(1, KEY);
    const USER = 400 as PeerId;

    await store.set(USER, 1, {text: 'deleted'}, Date.now());
    await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_1`));
    expect(await store.get(USER, 1)).toEqual({text: 'deleted'});

    await saveAsAnotherWorker(raw, {}, KEY);
    const get = IDBStorage.prototype.get;
    const spy = vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, key: any) {
      if(key === 'revision') return Promise.reject(new Error('not now'));
      return get.call(this, key);
    } as any);

    try {
      expect(await store.get(USER, 1)).toBeUndefined();
    } finally {
      spy.mockRestore();
    }

    expect(await store.get(USER, 1)).toBeUndefined();
  });

  test('with the passcode on, a deletion whose encrypted write failed is done again: the transcription does not stay on the disk', async() => {
    const {raw, store} = createEncryptedTranscriptions(2, KEY);
    const USER = 500 as PeerId;
    const onDisk = async() => decryptForTest(await raw.get('data') as Uint8Array, KEY);

    await store.set(USER, 1, {text: 'deleted'}, Date.now());
    await vi.waitFor(async() => expect(await onDisk()).toHaveProperty(`${USER}_1`));

    const save = IDBStorage.prototype.save;
    let refused = 0;
    const spy = vi.spyOn(IDBStorage.prototype, 'save').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
      if((this as any).storeName === 'transcriptions__encrypted' && !refused++) return Promise.reject(new Error('refused'));
      return (save as any).apply(this, args);
    } as any);

    try {
      const unhandled = await collectUnhandledRejections(async() => {
        await store.deleteMessages(USER, [1]);
        expect(refused).toBe(1);
        expect(await onDisk()).toHaveProperty(`${USER}_1`);

        await store.get(USER, 2);
        expect(await onDisk()).not.toHaveProperty(`${USER}_1`);
      });
      expect(unhandled).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('encrypted transcriptions on passcode change', () => {
  function failValueReads(times: number) {
    const get = IDBStorage.prototype.get;
    let left = times;
    vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
      if(Array.isArray(args[0]) && args[0].includes('data') && left > 0) {
        --left;
        return Promise.reject(new Error('value unreadable'));
      }

      return (get as any).apply(this, args);
    } as any);
  }

  test('a passcode change re-encrypts the transcriptions as they are on the disk: another worker\'s adds and clears stay', async() => {
    const {raw, store} = createEncryptedTranscriptions(1, KEY);
    const USER = 200 as PeerId;

    await store.set(USER, 1, {text: 'cleared elsewhere'}, Date.now());
    await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_1`));
    expect(await store.get(USER, 1)).toEqual({text: 'cleared elsewhere'});

    const after = {[TRANSCRIPTIONS_CLEARED_KEY]: Date.now(), [`${USER}_2`]: {text: 'added elsewhere'}};
    await saveAsAnotherWorker(raw, after, KEY);

    const NEW_KEY = fakeEncryptionKey(0x5a);
    await AppStorage.loadEncryptedForAll();
    EncryptionKeyStore.save(NEW_KEY);
    await AppStorage.reEncryptEncrypted();

    expect(decryptForTest(await raw.get('data') as Uint8Array, NEW_KEY)).toEqual(after);
  });

  test('a passcode change is called off while the transcriptions held here cannot be told fresh', async() => {
    const OLD_KEY = fakeEncryptionKey(0x5a);
    const {raw, store} = createEncryptedTranscriptions(2, OLD_KEY);
    const USER = 300 as PeerId;

    await store.set(USER, 1, {text: 'cleared elsewhere'}, Date.now());
    await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, OLD_KEY)).toHaveProperty(`${USER}_1`));
    expect(await store.get(USER, 1)).toEqual({text: 'cleared elsewhere'});

    const after = {[TRANSCRIPTIONS_CLEARED_KEY]: Date.now(), [`${USER}_2`]: {text: 'added elsewhere'}};
    await saveAsAnotherWorker(raw, after, OLD_KEY);

    const get = IDBStorage.prototype.get;
    vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
      if(args[0] === 'revision') return Promise.reject(new Error('revision unreadable'));
      return (get as any).apply(this, args);
    } as any);

    await expect(AppStorage.loadEncryptedForAll()).rejects.toThrow('revision unreadable');
    vi.restoreAllMocks();
    expect(decryptForTest(await raw.get('data') as Uint8Array, OLD_KEY)).toEqual(after);
  });

  test('transcriptions whose first read failed are read with the old key before a passcode change re-encrypts them', async() => {
    const OLD_KEY = fakeEncryptionKey(0x5a);
    const {raw, store} = createEncryptedTranscriptions(3, OLD_KEY);
    const USER = 400 as PeerId;

    const kept = {[`${USER}_1`]: {text: 'kept before'}};
    await saveAsAnotherWorker(raw, kept, OLD_KEY);

    failValueReads(1);
    expect(await store.get(USER, 1)).toBeUndefined();
    vi.restoreAllMocks();

    const NEW_KEY = fakeEncryptionKey(0x21);
    await AppStorage.loadEncryptedForAll();
    EncryptionKeyStore.save(NEW_KEY);
    await AppStorage.reEncryptEncrypted();

    expect(decryptForTest(await raw.get('data') as Uint8Array, NEW_KEY)).toEqual(kept);
  });

  test('a passcode change is called off while transcriptions whose first read failed still cannot be read', async() => {
    const OLD_KEY = fakeEncryptionKey(0x21);
    const {raw, store} = createEncryptedTranscriptions(4, OLD_KEY);
    const USER = 500 as PeerId;

    const kept = {[`${USER}_1`]: {text: 'kept before'}};
    await saveAsAnotherWorker(raw, kept, OLD_KEY);

    failValueReads(1);
    expect(await store.get(USER, 1)).toBeUndefined();
    failValueReads(Infinity);

    await expect(AppStorage.loadEncryptedForAll()).rejects.toThrow('the store cannot be read');
    vi.restoreAllMocks();
    expect(decryptForTest(await raw.get('data') as Uint8Array, OLD_KEY)).toEqual(kept);
  });
});

describe('encrypted transcriptions when turning passcode off', () => {
  function failRevisionReads() {
    const get = IDBStorage.prototype.get;
    vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
      if(args[0] === 'revision') return Promise.reject(new Error('revision unreadable'));
      return (get as any).apply(this, args);
    } as any);
  }

  function createPlainTranscriptions(slot: number) {
    DeferredIsUsingPasscode.resolveDeferred(false);
    const db = getDatabaseState(slot as ActiveAccountNumber);
    const storage = new AppStorage<LocalTranscriptionsRecords, typeof db>(db, 'transcriptions');
    const store = new LocalTranscriptions(storage, {
      isChannel: () => false,
      getMessage: (): undefined => undefined,
      getUser: () => 1 as PeerId,
      settle: async() => true
    });

    return {plain: new IDBStorage(db, 'transcriptions'), store};
  }

  test('the passcode is not turned off while the transcriptions held here cannot be told fresh: nothing stale is moved', async() => {
    const {db, raw, store} = createEncryptedTranscriptions(2, KEY);
    const USER = 300 as PeerId;

    await store.set(USER, 1, {text: 'cleared elsewhere'}, Date.now());
    await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_1`));
    expect(await store.get(USER, 1)).toEqual({text: 'cleared elsewhere'});

    const after = {[TRANSCRIPTIONS_CLEARED_KEY]: Date.now(), [`${USER}_2`]: {text: 'added elsewhere'}};
    await saveAsAnotherWorker(raw, after, KEY);
    failRevisionReads();

    await expect(AppStorage.reloadSharedEncryptedForAll()).rejects.toThrow('revision unreadable');

    DeferredIsUsingPasscode.resolveDeferred(false);
    await AppStorage.toggleEncryptedForAll(false);
    vi.restoreAllMocks();

    expect(await new IDBStorage(db, 'transcriptions').getAllEntries()).toEqual([]);
    expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toEqual(after);
    DeferredIsUsingPasscode.resolveDeferred(true);
  });

  test('the passcode turned off moves the transcriptions as they are on the disk: another worker\'s adds and clears stay', async() => {
    const {db, raw, store} = createEncryptedTranscriptions(1, KEY);
    const USER = 200 as PeerId;

    await store.set(USER, 1, {text: 'cleared elsewhere'}, Date.now());
    await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_1`));
    expect(await store.get(USER, 1)).toEqual({text: 'cleared elsewhere'});

    const after = {[TRANSCRIPTIONS_CLEARED_KEY]: Date.now(), [`${USER}_2`]: {text: 'added elsewhere'}};
    await saveAsAnotherWorker(raw, after, KEY);

    DeferredIsUsingPasscode.resolveDeferred(false);
    await AppStorage.toggleEncryptedForAll(false);

    expect(Object.fromEntries(await new IDBStorage(db, 'transcriptions').getAllEntries())).toEqual(after);
    expect(await raw.getAllEntries()).toEqual([]);
    expect(await store.get(USER, 1)).toBeUndefined();
    expect(await store.get(USER, 2)).toEqual({text: 'added elsewhere'});
  });

  test('a store of transcriptions this worker never opened is read before the passcode goes off: one that cannot be read calls it off, and none is left encrypted with the key that goes', async() => {
    const {db, raw} = createEncryptedTranscriptions(3, KEY);
    const kept = {[`${400 as PeerId}_1`]: {text: 'kept elsewhere'}};
    await saveAsAnotherWorker(raw, kept, KEY);

    let failing = true;
    const get = IDBStorage.prototype.get;
    vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
      if(failing && Array.isArray(args[0]) && (this as any).storeName === 'transcriptions__encrypted') {
        return Promise.reject(new Error('the store cannot be read'));
      }

      return (get as any).apply(this, args);
    } as any);

    await expect(AppStorage.reloadSharedEncryptedForAll()).rejects.toThrow('the store cannot be read');

    failing = false;
    await AppStorage.reloadSharedEncryptedForAll();
    failing = true;
    DeferredIsUsingPasscode.resolveDeferred(false);
    await AppStorage.toggleEncryptedForAll(false);
    vi.restoreAllMocks();

    expect(Object.fromEntries(await new IDBStorage(db, 'transcriptions').getAllEntries())).toEqual(kept);
    expect(await raw.getAllEntries()).toEqual([]);
  });

  test('with the passcode off, a history\'s deletion whose keys could not be read is done again: the transcription does not stay on the disk', async() => {
    const {storage, store} = createEncryptedTranscriptions(4, KEY);
    DeferredIsUsingPasscode.resolveDeferred(false);
    const USER = 500 as PeerId;
    const db = getDatabaseState(4);
    const plain = new IDBStorage(db, 'transcriptions');

    await store.set(USER, 1, {text: 'deleted'}, Date.now());
    expect(await plain.get(`${USER}_1` as any)).toEqual(expect.objectContaining({text: 'deleted'}));

    const getAllKeys = IDBStorage.prototype.getAllKeys;
    let refused = 0;
    vi.spyOn(IDBStorage.prototype, 'getAllKeys').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
      if((this as any).storeName === 'transcriptions' && !refused++) return Promise.reject(new Error('refused'));
      return (getAllKeys as any).apply(this, args);
    } as any);

    await expect(storage.getAllKeys(true)).rejects.toThrow('refused');
    refused = 0;

    await store.deletePeer(USER);
    expect(refused).toBe(1);
    expect(await plain.get(`${USER}_1` as any)).toBeDefined();

    await store.get(USER, 2);
    expect(await plain.get(`${USER}_1` as any)).toBeUndefined();
  });

  test('the passcode turned off moves the transcriptions read as the change began, though their revision cannot be read again as they move', async() => {
    const {db, raw} = createEncryptedTranscriptions(5 as ActiveAccountNumber, KEY);
    const kept = {[`${600 as PeerId}_1`]: {text: 'kept elsewhere'}};
    await saveAsAnotherWorker(raw, kept, KEY);

    await AppStorage.reloadSharedEncryptedForAll();
    failRevisionReads();
    DeferredIsUsingPasscode.resolveDeferred(false);
    await AppStorage.toggleEncryptedForAll(false);
    vi.restoreAllMocks();

    expect(Object.fromEntries(await new IDBStorage(db, 'transcriptions').getAllEntries())).toEqual(kept);
    expect(await raw.getAllEntries()).toEqual([]);
  });

  test('with the passcode off, a private message\'s deletion whose key by id could not be read is done again: the transcription does not stay on the disk', async() => {
    const {plain, store} = createPlainTranscriptions(7);
    const USER = 700 as PeerId;
    await store.set(USER, 1, {text: 'deleted'}, Date.now());
    expect(await plain.get('index_1')).toBe(`${USER}_1`);

    const get = IDBStorage.prototype.get;
    let refused = 0;
    vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
      if((this as any).storeName === 'transcriptions' && ([] as unknown[]).concat(args[0]).includes('index_1') && !refused++) {
        return Promise.reject(new Error('refused'));
      }

      return (get as any).apply(this, args);
    } as any);

    await store.deleteLegacyMids([1]);
    expect(refused).toBe(1);
    expect(await plain.get(`${USER}_1`)).toBeDefined();

    await store.get(USER, 2);
    expect(await plain.get(`${USER}_1`)).toBeUndefined();
    expect(await plain.get('index_1')).toBeUndefined();
  });

  test('with the passcode off, "Clear cache" leaves its own mark in the very write that clears: one whose write of it failed is not the clear before', async() => {
    const {plain, store} = createPlainTranscriptions(6);
    const USER = 800 as PeerId;
    await plain.save(TRANSCRIPTIONS_CLEARED_KEY, 1);
    const startedAt = Date.now();

    const save = IDBStorage.prototype.save;
    vi.spyOn(IDBStorage.prototype, 'save').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
      if((this as any).storeName === 'transcriptions' && ([] as unknown[]).concat(args[0]).includes(TRANSCRIPTIONS_CLEARED_KEY)) {
        return Promise.reject(new Error('refused'));
      }

      return (save as any).apply(this, args);
    } as any);
    await store.clear();
    vi.restoreAllMocks();

    expect(await plain.get(TRANSCRIPTIONS_CLEARED_KEY)).toBeGreaterThanOrEqual(startedAt);

    const {store: other} = createPlainTranscriptions(6);
    await other.set(USER, 5, {text: 'started before the clear'}, startedAt);
    expect(await plain.get(`${USER}_5`)).toBeUndefined();
  });
});

describe('encrypted transcriptions read efficiency and locking', () => {
  const USER = 200 as PeerId;
  const KEPT = 1000;
  const PAGE = 50;

  const kept = (from = 1) => Object.fromEntries(Array.from({length: KEPT}, (_, i) => [
    `${USER}_${from + i}`,
    {text: `the transcription of the voice message number ${from + i}, a sentence or two long as most are`, language: 'en'}
  ]));

  async function countValueReads(run: () => Promise<unknown>) {
    const get = IDBStorage.prototype.get;
    let reads = 0, bytes = 0;
    const spy = vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: any, entryName: any, ...args: any[]) {
      const result = (get as any).call(this, entryName, ...args);
      if(this.storeName !== 'transcriptions__encrypted' || !([] as unknown[]).concat(entryName).includes('data')) return result;
      ++reads;
      return Promise.resolve(result).then((value: any) => {
        const value_ = Array.isArray(entryName) ? value[entryName.indexOf('data')] : value;
        bytes += value_?.length ?? 0;
        return value;
      });
    });

    try {
      await run();
    } finally {
      spy.mockRestore();
    }

    return {reads, bytes};
  }

  test('a page of voice rows looks its transcriptions up without reading the whole store, while nothing changed', async() => {
    const {raw, store} = createEncryptedTranscriptions(1, KEY);
    await raw.save('data', encryptForTest(kept(), KEY));
    expect(await store.get(USER, 1)).toEqual(expect.objectContaining({language: 'en'}));

    const oneByOne = await countValueReads(async() => {
      for(let mid = 1; mid <= PAGE; ++mid) expect(await store.get(USER, mid)).toBeDefined();
    });
    const atOnce = await countValueReads(() => Promise.all(Array.from({length: PAGE}, (_, i) => store.get(USER, KEPT + 1 + i))));
    expect(oneByOne.reads).toBe(0);
    expect(atOnce.reads).toBe(0);
  });

  test('a change another worker made is read once for every lookup asked meanwhile, and served', async() => {
    const {raw, store} = createEncryptedTranscriptions(2, KEY);
    await raw.save('data', encryptForTest(kept(), KEY));
    await store.get(USER, 1);

    await saveAsAnotherWorker(raw, {...kept(), ...kept(KEPT + 1)}, KEY);
    let found!: unknown[];
    const atOnce = await countValueReads(async() => {
      found = await Promise.all(Array.from({length: PAGE}, (_, i) => store.get(USER, KEPT + 1 + i)));
    });
    expect(found.every(Boolean)).toBe(true);
    expect(atOnce.reads).toBe(1);
    expect(atOnce.bytes).toBe((await raw.get<Uint8Array>('data')).length);
  });

  test('a lookup holds the store\'s lock shared, a write exclusive; one that lets waiting deletions go first, exclusive', async() => {
    const modes: (LockMode | undefined)[] = [];
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {request: (_name: string, options: LockOptions, task: () => Promise<unknown>) => (modes.push(options.mode), task())}
    });

    try {
      let settled = true;
      const store = new LocalTranscriptions(makeLocalTranscriptionsStorage(), {
        isChannel: () => false,
        getMessage: (): undefined => undefined,
        getUser: () => USER,
        settle: async() => settled,
        lockName: 'transcriptions'
      });

      await store.set(USER, 1, {text: 'hi'}, Date.now());
      expect(modes).toEqual(['exclusive']);
      modes.length = 0;
      expect(await Promise.all([store.get(USER, 1), store.get(USER, 2), store.get(USER, 1)])).toEqual([{text: 'hi'}, undefined, {text: 'hi'}]);
      expect(modes).toEqual(['shared']);

      settled = false;
      await store.deleteMessages(USER, [1]);
      settled = true;
      modes.length = 0;
      expect(await store.get(USER, 1)).toBeUndefined();
      expect(modes).toEqual(['exclusive']);
    } finally {
      delete (navigator as any).locks;
    }
  });
});
