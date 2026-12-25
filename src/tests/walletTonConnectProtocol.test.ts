// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, describe, expect, it, test, vi} from 'vitest';
import bytesToHex from '@helpers/bytes/bytesToHex';
import bytesFromHex from '@helpers/bytes/bytesFromHex';
import {
  deriveSessionKeyPair,
  deriveSessionSecret,
  deriveSigningSeed,
  openChallenge,
  openFromPeer,
  sealToPeer,
  signDataDigest,
  signDigest,
  signingPublicKey
} from '@lib/wallet/tonConnectCrypto';
import {ed25519Verify, ensureCryptoReady, x25519DerivePublic} from '@lib/calls/e2e/crypto';
import sodium from 'libsodium-wrappers';
import {
  buildConnectErrorEvent,
  buildConnectEvent,
  buildDisconnectEvent,
  buildErrorResponse,
  buildSignDataResult,
  buildSuccessResponse,
  decodeTonConnectStartParam,
  getTonConnectDomain,
  getTonConnectHost,
  isTonConnectProofDomainAllowed,
  isTonConnectUrl,
  parseAppRequest,
  parseConnectRequest,
  parseTonConnectUrl,
  sumTonConnectAmounts,
  toRawTonAddress,
  TonConnectErrorCode
} from '@lib/wallet/tonConnectWire';
import {formatTonAddress} from '@lib/wallet/tonAddress';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import I18n from '@lib/langPack';
import lang from '@/lang';
import {DAPP_NAME_SPEECH, DAPP_NAME_SPEECH_CUT} from '@/tests/helpers/dappNames';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';
import {oneHourInSeconds as HOUR} from '@lib/constants';

// * the worker proxy is not needed to write a service message's line
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

// The two BIP-39 halves match the wallet engine's rotation vector in crypto.rs.
const ROTATION_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about ' +
  'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
const HALF = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

const ALICE_SECRET = '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a';
const ALICE_PUBLIC = '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a';
const BOB_SECRET = '5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb';
const BOB_PUBLIC = 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f';
const NACL_NONCE = '69696ee955b62b73cd62bda875fc73d68219e0036b7a0b37';
const NACL_MESSAGE = 'be075fc53c81f2d5cf141316ebeb0c7b5228c52a4c62cbd44b66849b64244ffce5ecbaaf33bd751a1ac728d45e6c61296cdc3c01233561f41db66cce314adb310e3be8250c46f06dceea3a7fa1348057e2f6556ad6b1318a024a838f21af1fde048977eb48f59ffd4924ca1c60902e52f0a089bc76897040e082f937763848645e0705';
const NACL_BOX = 'f3ffc7703f9400e52a7dfb4b3d3305d98e993b9f48681273c29650ba32fc76ce48332ea7164d96a4476fb8c531a1186ac0dfc17c98dce87b4da7f011ec48c97271d2c20f9b928fe2270d6fb863d51738b48eeee314a7cc8ab932164548e526ae90224368517acfeabd6bb3732bc0e9da99832b61ca01b6de56244a9e88d5f9b37973f622a43d14a6599b1f654cb45a74e355a5';

const seedOf = (length: number, start = 0) => Uint8Array.from({length}, (_, i) => start + i);

describe('TON Connect keys', () => {
  it('derives the signing seed of a rotated phrase from words 13-24', async() => {
    const seed = await deriveSigningSeed(new TextEncoder().encode(ROTATION_PHRASE));
    expect(bytesToHex(seed)).toBe('a7e4e571135b501905f0be50d4bbd7a407e194cc23b1573c0be8a769aef43333');
    expect(bytesToHex(await signingPublicKey(seed))).toBe('5d6320a0546c2df0908f0477e1ade79226faf854d041548f846b58872de5213e');
  });

  it('derives the signing seed of a phrase that never rotated from its 12 words', async() => {
    const seed = await deriveSigningSeed(HALF.split(' '));
    expect(bytesToHex(seed)).toBe('b477ef5ed17fb8a2b8faddd7a9835a227243a82c70b190c7af4896155aa7df9f');
    expect(bytesToHex(await signingPublicKey(seed))).toBe('7952e94118f34607c75e23258dd9220d66ccac5a3ee074125c25068e8107bfbf');
  });

  it('refuses a phrase that is neither 12 nor 24 words', async() => {
    await expect(deriveSigningSeed(HALF.split(' ').slice(1))).rejects.toThrow();
  });

  it('derives the session secret of the fixed vector', async() => {
    const secret = await deriveSessionSecret(seedOf(32), bytesFromHex(ALICE_PUBLIC), seedOf(16, 0xa0));
    expect(bytesToHex(secret)).toBe('a0ca52b8e8de99d0f834cb243f61edd4079886b64c196ca082b7f64e1511db5d');

    const flipped = seedOf(16, 0xa0);
    flipped[0] ^= 1;
    expect(bytesToHex(await deriveSessionSecret(seedOf(32), bytesFromHex(ALICE_PUBLIC), flipped))).not.toBe(bytesToHex(secret));
  });

  it('gives the fixed vector W as the wallet client id', async() => {
    const pair = await deriveSessionKeyPair(seedOf(32), bytesFromHex(ALICE_PUBLIC), seedOf(16, 0xa0));
    expect(bytesToHex(pair.publicKey)).toBe('a8ed199729d5efd0c212c2542fd7d353e692e42c95e7e97a9e47e2569cbe4f61');
  });
});

describe('TON Connect boxes', () => {
  it('seals like NaCl crypto_box: the known vector opens', async() => {
    await ensureCryptoReady();
    expect(bytesToHex(x25519DerivePublic(bytesFromHex(ALICE_SECRET)))).toBe(ALICE_PUBLIC);
    const body = bytesFromHex(NACL_NONCE + NACL_BOX);
    const opened = await openFromPeer(bytesFromHex(BOB_SECRET), bytesFromHex(ALICE_PUBLIC), body);
    expect(bytesToHex(opened)).toBe(NACL_MESSAGE);
    expect(bytesToHex(sodium.crypto_box_easy(bytesFromHex(NACL_MESSAGE), bytesFromHex(NACL_NONCE), bytesFromHex(BOB_PUBLIC), bytesFromHex(ALICE_SECRET)))).toBe(NACL_BOX);
  });

  it('round-trips a packet both ways and refuses a tampered one', async() => {
    const plaintext = new TextEncoder().encode('{"event":"connect","id":1,"payload":{}}');
    const sealed = await sealToPeer(bytesFromHex(ALICE_SECRET), bytesFromHex(BOB_PUBLIC), plaintext);
    expect(sealed.length).toBe(24 + 16 + plaintext.length);
    expect(bytesToHex(await openFromPeer(bytesFromHex(BOB_SECRET), bytesFromHex(ALICE_PUBLIC), sealed))).toBe(bytesToHex(plaintext));

    sealed[sealed.length - 1] ^= 1;
    await expect(openFromPeer(bytesFromHex(BOB_SECRET), bytesFromHex(ALICE_PUBLIC), sealed)).rejects.toThrow();
  });

  it('opens the server challenge sealed to W under an ephemeral key', async() => {
    const pair = await deriveSessionKeyPair(seedOf(32), bytesFromHex(ALICE_PUBLIC), seedOf(16, 0xa0));
    const answer = new Uint8Array(32).fill(0x42);
    const sealed = await sealToPeer(bytesFromHex(BOB_SECRET), pair.publicKey, answer);
    const challenge = new Uint8Array(104);
    challenge.set(bytesFromHex(BOB_PUBLIC), 0);
    challenge.set(sealed, 32);
    expect(bytesToHex(await openChallenge(pair.secretKey, challenge))).toBe(bytesToHex(answer));

    challenge[103] ^= 1;
    await expect(openChallenge(pair.secretKey, challenge)).rejects.toThrow();
    await expect(openChallenge(pair.secretKey, challenge.subarray(0, 100))).rejects.toThrow();
  });
});

describe('TON Connect signData', () => {
  const address = {workchain: 0, hash: new Uint8Array(32).fill(0x11)};

  it('hashes text and binary like ton-connect-core', async() => {
    expect(bytesToHex(await signDataDigest(address, 'example.com', 1_700_000_000, {type: 'text', text: 'Hello 🌍'})))
    .toBe('5ec8d5210d541e5e6995ef4a003557a04f3ed070fc1b6e78631895bb23002e32');
    expect(bytesToHex(await signDataDigest(address, 'example.com', 1_700_000_000, {type: 'binary', bytes: new Uint8Array([0, 1, 2, 253, 254, 255])})))
    .toBe('e009a87c047c8dedb7e193819dc2b7b21898f9b56968bcf3a569f2a05370b509');
  });

  it('signs a digest with the signing key', async() => {
    const seed = await deriveSigningSeed(new TextEncoder().encode(ROTATION_PHRASE));
    const digest = await signDataDigest(address, 'example.com', 1_700_000_000, {type: 'text', text: 'Hello'});
    const signature = await signDigest(seed, digest);
    expect(ed25519Verify(await signingPublicKey(seed), digest, signature)).toBe(true);
  });
});

const ID = '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a';
const REQUEST = JSON.stringify({
  manifestUrl: 'https://app.example/tonconnect-manifest.json',
  items: [{name: 'ton_addr'}, {name: 'ton_proof', payload: 'challenge-1'}]
});

function startParam(query: {[key: string]: string}) {
  const encode = (value: string) => encodeURIComponent(value).replace(/[-._~!'()*]/g, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  const joined = Object.entries(query).map(([key, value]) => key + '=' + encode(value)).join('-');
  return 'tonconnect-' + joined.replace(/=/g, '__').replace(/%/g, '--');
}

const query = (fields: {[key: string]: string}) => new URLSearchParams(fields).toString();

describe('TON Connect links', () => {
  it('reads a connect link in every form it comes in', () => {
    const fields = {v: '2', id: ID, r: REQUEST, ret: 'none'};
    for(const url of [
      'tc://?' + query(fields),
      'tg://ton-connect?' + query(fields),
      'https://t.me/sendgrams?' + query(fields),
      'tg://sendgrams?' + query(fields),
      'https://t.me/sendgrams?startapp=' + startParam(fields),
      'tg://resolve?domain=sendgrams&startapp=' + startParam(fields)
    ]) {
      expect(isTonConnectUrl(url), url).toBe(true);
      const link = parseTonConnectUrl(url);
      expect(link, url).toBeTruthy();
      expect(link!.clientId).toBe(ID);
      expect(link!.ret).toBe('none');
      expect(link!.request).toEqual({
        manifestUrl: 'https://app.example/tonconnect-manifest.json',
        items: ['ton_addr', 'ton_proof'],
        proofPayload: 'challenge-1'
      });
    }
  });

  it('decodes a start parameter in the SDK order: "--" first, then "__", then "-"', () => {
    expect(decodeTonConnectStartParam('tonconnect-v__2-id__ab-trace_id__--2D')).toBe('v=2&id=ab&trace_id=%2D');
    expect(decodeTonConnectStartParam('other')).toBeUndefined();
  });

  it('reads a wake-up link: an id and a trace id, no request', () => {
    const traceId = '0190c5ef-1234-7abc-8def-0123456789ab';
    const link = parseTonConnectUrl('https://t.me/sendgrams?startapp=' + startParam({id: ID.toUpperCase(), trace_id: traceId}));
    expect(link).toEqual({clientId: ID, traceId, ret: undefined});
  });

  it('refuses malformed links, which are still TON Connect ones', () => {
    for(const url of [
      'tc://?v=2&id=' + ID.slice(1) + '&r=' + encodeURIComponent(REQUEST),
      'tc://?v=3&id=' + ID,
      'tc://?id=' + ID + '&r=' + encodeURIComponent(REQUEST),
      'tc://?v=2&id=' + ID + '&r=',
      'tc://?v=2&id=' + ID + '&id=' + ID,
      'tc://?v=2&id=' + ID + '&trace_id=' + 'a'.repeat(101),
      'tc://?v=2&id=' + ID + '#fragment',
      'https://t.me/sendgrams?id=' + ID + '&startapp=' + startParam({id: ID}),
      'https://t.me/sendgrams?startapp=' + startParam({id: ID}) + '&startapp=' + startParam({id: ID}),
      'tc://?v=2&id=' + ID + '&r=' + encodeURIComponent('{"manifestUrl":"http://app.example/m.json","items":[{"name":"ton_addr"}]}')
    ]) {
      expect(isTonConnectUrl(url), url).toBe(true);
      expect(parseTonConnectUrl(url), url).toBeUndefined();
    }
  });

  it('leaves the wallet\'s payment links and other start parameters alone', () => {
    expect(isTonConnectUrl('https://t.me/sendgrams?to=@durov&amount=1')).toBe(false);
    expect(isTonConnectUrl('tg://sendgrams?to=UQAA')).toBe(false);
    expect(isTonConnectUrl('tg://resolve?domain=durov&startapp=' + startParam({id: ID}))).toBe(false);
    expect(isTonConnectUrl('tg://resolve?domain=sendgrams&startapp=other')).toBe(false);
    expect(isTonConnectUrl('https://t.me/durov?startapp=' + startParam({id: ID}))).toBe(false);
    expect(isTonConnectUrl('not a url')).toBe(false);
  });
});

describe('wrapUrl TON Connect links', () => {
  const globals = ['tc_tonconnect', 'tg_ton_connect', 'tg_resolve', 'tg_sendgrams', 'sendgrams'] as const;

  afterEach(() => {
    for(const key of globals) delete (globalThis as any)[key];
  });

  test('sends every form of the link to a TON Connect handler', () => {
    for(const key of globals) (globalThis as any)[key] = vi.fn();
    const id = 'ab'.repeat(32);
    expect(wrapUrl('tc://?v=2&id=' + id + '&r=%7B%7D').onclick).toBe('tc_tonconnect');
    // * the name goes into an inline onclick, so the link's dash is an underscore: `tg_ton-connect(this)` subtracted
    expect(wrapUrl('tg://ton-connect?v=2&id=' + id).onclick).toBe('tg_ton_connect');
    expect(wrapUrl('https://t.me/sendgrams?startapp=tonconnect-v__2-id__' + id).onclick).toBe('sendgrams');
    expect(wrapUrl('tg://sendgrams?id=' + id).onclick).toBe('tg_sendgrams');
    expect(wrapUrl('tg://resolve?domain=sendgrams&startapp=tonconnect-id__' + id).onclick).toBe('tg_resolve');
  });

  test('leaves a tc link alone when nothing handles it', () => {
    expect(wrapUrl('tc://?v=2').onclick).toBeUndefined();
  });
});

describe('TON Connect connect requests', () => {
  it('reads the items and the network', () => {
    expect(parseConnectRequest('{"manifestUrl":"https://a.example/m.json","items":[{"name":"ton_addr","network":"-239"}]}')).toEqual({
      manifestUrl: 'https://a.example/m.json',
      items: ['ton_addr'],
      network: '-239'
    });
  });

  it('refuses what iOS refuses', () => {
    for(const json of [
      '{"manifestUrl":"https://a.example/m.json","items":[]}',
      '{"manifestUrl":"https://a.example/m.json","items":[{"name":"ton_proof","payload":"x"}]}',
      '{"manifestUrl":"https://a.example/m.json","items":[{"name":"ton_addr"},{"name":"ton_addr"}]}',
      '{"manifestUrl":"https://a.example/m.json","items":[{"name":"ton_addr"},{"name":"something_else"}]}',
      '{"manifestUrl":"https://a.example/m.json","items":[{"name":"ton_addr","network":"mainnet"}]}',
      '{"manifestUrl":"https://a.example/m.json","items":[{"name":"ton_addr"},{"name":"ton_proof"}]}',
      '{"manifestUrl":"https://a.example/m.json","items":[{"name":"ton_addr"}],"extra":1}',
      '{"manifestUrl":"https://a.example/m.json","manifestUrl":"https://b.example/m.json","items":[{"name":"ton_addr"}]}',
      '{"manifestUrl":"https://user@a.example/m.json","items":[{"name":"ton_addr"}]}',
      '[]',
      'not json'
    ]) {
      expect(() => parseConnectRequest(json), json).toThrow();
    }
  });
});

describe('TON Connect domains', () => {
  it('binds the manifest host, with a port that is not the default one', () => {
    expect(getTonConnectHost('https://App.Example./tonconnect.json')).toBe('app.example');
    expect(getTonConnectDomain('https://app.example:443/m.json')).toBe('app.example');
    expect(getTonConnectDomain('https://app.example:8443/m.json')).toBe('app.example:8443');
  });

  it('never gives a dApp a proof for telegram.org or the wallet-ownership domain', () => {
    expect(isTonConnectProofDomainAllowed('app.example', 'wallet.telegram.org')).toBe(true);
    expect(isTonConnectProofDomainAllowed('app.example')).toBe(true);
    expect(isTonConnectProofDomainAllowed('telegram.org')).toBe(false);
    expect(isTonConnectProofDomainAllowed('Telegram.ORG..', 'other.example')).toBe(false);
    expect(isTonConnectProofDomainAllowed('wallet.telegram.org', 'wallet.telegram.org')).toBe(false);
    expect(isTonConnectProofDomainAllowed('WALLET.telegram.org.', 'wallet.telegram.org')).toBe(false);
    expect(isTonConnectProofDomainAllowed('', 'wallet.telegram.org')).toBe(false);
  });
});

describe('TON Connect requests', () => {
  const ownHash = new Uint8Array(32).fill(0x11);
  const own = formatTonAddress({workchain: 0, hash: ownHash, bounceable: false});
  const destination = formatTonAddress({workchain: 0, hash: new Uint8Array(32).fill(0x22), bounceable: true});
  const destinationNonBounce = formatTonAddress({workchain: 0, hash: new Uint8Array(32).fill(0x22), bounceable: false});
  const context = {address: own, now: 1_800_000_000};
  const request = (method: string, params: unknown[], id: unknown = '7') => JSON.stringify({method, params, id});
  const send = (payload: object, id?: unknown) => parseAppRequest(request('sendTransaction', [JSON.stringify(payload)], id), context);

  it('reads a transfer: the destination\'s flag bounces, payload and StateInit stay as sent', () => {
    const parsed = send({
      valid_until: 1_800_000_300,
      network: '-239',
      from: toRawTonAddress(own),
      messages: [
        {address: destination, amount: '1000000000', payload: 'te6cckEBAQEADAAAFAAAAABIZWxsbyGVgYQo'},
        {address: destinationNonBounce, amount: '007', stateInit: 'te6cckEBAQEAAgAAAEysuc0='}
      ]
    });
    expect(parsed.kind).toBe('sendTransaction');
    if(parsed.kind !== 'sendTransaction') return;
    expect(parsed.validUntil).toBe(1_800_000_300);
    expect(parsed.messages.map((message) => [message.bounce, message.amount])).toEqual([[true, '1000000000'], [false, '7']]);
    expect(sumTonConnectAmounts(parsed.messages)).toBe('1000000007');
    expect(parsed.intent).toEqual({
      expiration: {kind: 'exact', unixTimestamp: 1_800_000_300},
      messages: [
        {destination, amount: {kind: 'exact', nanograms: '1000000000'}, body: {kind: 'rawPayload', boc: 'te6cckEBAQEADAAAFAAAAABIZWxsbyGVgYQo'}, bounce: true, stateInit: null},
        {destination: destinationNonBounce, amount: {kind: 'exact', nanograms: '7'}, body: {kind: 'empty'}, bounce: false, stateInit: 'te6cckEBAQEAAgAAAEysuc0='}
      ]
    });
  });

  it('answers what it cannot do with the engine\'s error codes', () => {
    const message = {address: destination, amount: '1'};
    const cases: [object, TonConnectErrorCode][] = [
      [{valid_until: 1_799_999_999, messages: [message]}, TonConnectErrorCode.BAD_REQUEST],
      [{validUntil: 1_799_999_999, messages: [message]}, TonConnectErrorCode.BAD_REQUEST],
      [{network: '-3', messages: [message]}, TonConnectErrorCode.BAD_REQUEST],
      [{from: toRawTonAddress(destination), messages: [message]}, TonConnectErrorCode.BAD_REQUEST],
      [{messages: []}, TonConnectErrorCode.BAD_REQUEST],
      [{messages: [{address: toRawTonAddress(destination), amount: '1'}]}, TonConnectErrorCode.BAD_REQUEST],
      [{messages: [{address: destination, amount: 1}]}, TonConnectErrorCode.BAD_REQUEST],
      [{messages: [{address: destination, amount: '-1'}]}, TonConnectErrorCode.BAD_REQUEST],
      [{messages: [{address: destination, amount: '1', payload: '***'}]}, TonConnectErrorCode.BAD_REQUEST],
      [{messages: [{...message, extra_currency: {100: '1'}}]}, TonConnectErrorCode.METHOD_NOT_SUPPORTED],
      [{messages: new Array(256).fill(message)}, TonConnectErrorCode.METHOD_NOT_SUPPORTED],
      [{items: [], messages: [message]}, TonConnectErrorCode.METHOD_NOT_SUPPORTED]
    ];
    for(const [payload, code] of cases) {
      const parsed = send(payload);
      expect(parsed.kind, JSON.stringify(payload)).toBe('invalid');
      expect(parsed.kind === 'invalid' && parsed.code, JSON.stringify(payload)).toBe(code);
      expect(parsed.id).toBe('7');
    }

    const method = parseAppRequest(request('signMessage', ['{}']), context);
    expect(method.kind === 'invalid' && method.code).toBe(TonConnectErrorCode.METHOD_NOT_SUPPORTED);
    const unknown = parseAppRequest(request('somethingNew', []), context);
    expect(unknown.kind === 'invalid' && unknown.code).toBe(TonConnectErrorCode.METHOD_NOT_SUPPORTED);
    const params = parseAppRequest(request('sendTransaction', ['{}', '{}']), context);
    expect(params.kind === 'invalid' && params.code).toBe(TonConnectErrorCode.BAD_REQUEST);
  });

  it('cannot answer a request without a usable id', () => {
    for(const id of [7, '', 'a'.repeat(101), 'line\nbreak', null]) {
      expect(() => send({messages: [{address: destination, amount: '1'}]}, id)).toThrow();
    }
  });

  it('reads signData text and binary, and refuses cells and other networks', () => {
    const text = parseAppRequest(request('signData', [JSON.stringify({type: 'text', text: 'Hello', network: '-239'})]), context);
    expect(text.kind === 'signData' && text.payload).toEqual({type: 'text', text: 'Hello'});
    const binary = parseAppRequest(request('signData', [JSON.stringify({type: 'binary', bytes: 'AAEC/f7/', from: own})]), context);
    expect(binary.kind === 'signData' && Array.from((binary.payload as {bytes: Uint8Array}).bytes)).toEqual([0, 1, 2, 253, 254, 255]);
    expect(binary.kind === 'signData' && binary.json).toEqual({type: 'binary', bytes: 'AAEC/f7/', network: undefined, from: own});

    const cell = parseAppRequest(request('signData', [JSON.stringify({type: 'cell', schema: 'x', cell: 'te6c'})]), context);
    expect(cell.kind === 'invalid' && cell.code).toBe(TonConnectErrorCode.METHOD_NOT_SUPPORTED);
    for(const payload of [{type: 'text', text: 'x', network: '-3'}, {type: 'binary', bytes: '!!'}, {type: 'other'}, {type: 'text'}]) {
      const parsed = parseAppRequest(request('signData', [JSON.stringify(payload)]), context);
      expect(parsed.kind === 'invalid' && parsed.code, JSON.stringify(payload)).toBe(TonConnectErrorCode.BAD_REQUEST);
    }
  });

  it('refuses a signData text longer than the sheet lays out at once: it is signed only whole, read to its end', () => {
    const text = (length: number) => 'אa'.repeat(length / 2);
    const longest = parseAppRequest(request('signData', [JSON.stringify({type: 'text', text: text(16 * 1024)})]), context);
    expect(longest.kind === 'signData' && (longest.payload as {text: string}).text.length).toBe(16 * 1024);
    for(const length of [16 * 1024 + 2, 174_000]) {
      const parsed = parseAppRequest(request('signData', [JSON.stringify({type: 'text', text: text(length)})]), context);
      expect(parsed.kind === 'invalid' && parsed.code, String(length)).toBe(TonConnectErrorCode.BAD_REQUEST);
    }
  });

  it('reads a dApp\'s disconnect', () => {
    expect(parseAppRequest(request('disconnect', []), context)).toEqual({id: '7', method: 'disconnect', kind: 'disconnect'});
  });
});

describe('TON Connect packets', () => {
  const account = {address: '0:' + '11'.repeat(32), network: '-239', walletStateInit: 'te6c', publicKey: 'ab'.repeat(32)};

  it('builds the connect event with a numeric id, the account and the proof', () => {
    const json = buildConnectEvent({
      eventId: '12',
      account,
      proof: {timestamp: 1_700_000_000, domain: 'app.example', payload: 'challenge-1', signature: 'c2ln'},
      appVersion: '2.2'
    });
    expect(json.startsWith('{"event":"connect","id":12,')).toBe(true);
    expect(JSON.parse(json)).toEqual({
      event: 'connect',
      id: 12,
      payload: {
        items: [
          {name: 'ton_addr', ...account},
          {name: 'ton_proof', proof: {timestamp: 1_700_000_000, domain: {lengthBytes: 11, value: 'app.example'}, payload: 'challenge-1', signature: 'c2ln'}}
        ],
        device: {
          platform: 'browser',
          appName: 'Telegram',
          appVersion: '2.2',
          maxProtocolVersion: 2,
          features: [
            {name: 'SendTransaction', maxMessages: 255, extraCurrencySupported: false},
            {name: 'SignData', types: ['text', 'binary']}
          ]
        }
      }
    });
    expect(buildDisconnectEvent('18446744073709551615')).toBe('{"event":"disconnect","id":18446744073709551615,"payload":{}}');
    expect(() => buildDisconnectEvent('-1')).toThrow();
  });

  it('builds errors and results', () => {
    expect(JSON.parse(buildConnectErrorEvent(3, TonConnectErrorCode.USER_DECLINED))).toEqual({
      event: 'connect_error', id: 3, payload: {code: 300, message: 'User declined the request'}
    });
    expect(JSON.parse(buildErrorResponse('7', TonConnectErrorCode.UNKNOWN_APP))).toEqual({error: {code: 100, message: 'Unknown app'}, id: '7'});
    expect(JSON.parse(buildSuccessResponse('7', 'te6c'))).toEqual({result: 'te6c', id: '7'});
    expect(JSON.parse(buildSuccessResponse('8', {}))).toEqual({result: {}, id: '8'});
  });

  it('echoes the signed payload with what the signature binds', () => {
    expect(buildSignDataResult({
      signature: 'c2ln',
      address: account.address,
      timestamp: 1_700_000_000,
      domain: 'app.example',
      json: {type: 'text', text: 'Hello', network: '-239', from: undefined}
    })).toEqual({
      signature: 'c2ln',
      address: account.address,
      timestamp: 1_700_000_000,
      domain: 'app.example',
      payload: {type: 'text', text: 'Hello', network: '-239'}
    });
  });
});

describe('a connected app\'s request in the service chat', () => {
  let wrapMessageActionTextNew: typeof import('@components/wrappers/messageActionTextNew').default;

  beforeAll(async() => {
    stubBrowserGlobals();
    I18n.applyLangPack({_: 'langPackDifference', from_version: 0, version: 0, lang_code: undefined, strings: I18n.formatLocalStrings(lang)} as any);
    wrapMessageActionTextNew = (await import('@components/wrappers/messageActionTextNew')).default;
  });

  async function requestLine(dappName?: string, expires = Math.floor(Date.now() / 1000) + 3600) {
    const message: any = {
      _: 'messageService',
      id: 1,
      mid: 1,
      peerId: 777000,
      fromId: 777000,
      date: Math.floor(Date.now() / 1000),
      pFlags: {},
      action: {
        _: 'messageActionWalletTonConnectRequest',
        pFlags: {},
        session_id: '1',
        expires,
        dapp_name: dappName
      }
    };

    return wrapMessageActionTextNew({message, plain: true}) as Promise<string>;
  }

  const pending = (name: string) => I18n.format('WalletTonConnectRequestAppPending', true, [name]);

  test('names an app of an ordinary name as it is', async() => {
    expect(await requestLine('Fragment')).toBe('Fragment requests a transaction. Click to review.');
  });

  test('cuts a name longer than a name, and what pads it, before the client\'s words', async() => {
    expect(await requestLine(DAPP_NAME_SPEECH + '\u2800'.repeat(1900))).toBe(pending(DAPP_NAME_SPEECH_CUT));
  });

  test('puts a name on one line, without the marks that turn the words around it', async() => {
    expect(await requestLine('Fragment\n\u202eMarket\u2066 \u061cApp\u2069')).toBe(pending('Fragment Market App'));
  });

  describe('by the server\'s clock', () => {
    afterEach(restoreDeviceClock);

    test('is pending until the server\'s clock reaches its end, with the device\'s an hour ahead', async() => {
      skewDeviceClock(HOUR);
      expect(await requestLine(undefined, SERVER_NOW + HOUR / 2)).toBe(I18n.format('WalletTonConnectRequestPending', true));
    });

    test('has expired once the server\'s clock is past its end, with the device\'s an hour behind', async() => {
      skewDeviceClock(-HOUR);
      expect(await requestLine(undefined, SERVER_NOW - HOUR / 2)).toBe(I18n.format('WalletTonConnectRequestExpired', true));
    });
  });
});
