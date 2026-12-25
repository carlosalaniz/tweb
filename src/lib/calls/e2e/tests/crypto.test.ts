// @vitest-environment node
import aesjs from 'aes-js';
import {beforeAll, describe, expect, it} from 'vitest';
import {appendAudioTrailer, stripAudioTrailer} from '../audioTrailer';
import {E2eCall} from '../call';
import {
  AES_CBC_SUBTLE_MIN_BYTES,
  aesCbcDecrypt,
  aesCbcDecryptSubtle,
  aesCbcEncrypt,
  aesCbcEncryptSubtle,
  bytesToHex,
  ensureCryptoReady,
  hexToBytes
} from '../crypto';
import {PrivateKey, PublicKey} from '../keys';
import {GroupParticipant, GroupState, PERM_ADD_USERS, PERM_REMOVE_USERS} from '../tlTypes';
import {HANDSHAKE_VECTORS} from './vectors';

beforeAll(() => ensureCryptoReady());

describe('Keys', () => {
  // jsdom + libsodium realm clash: jsdom's TextEncoder yields a jsdom-realm
  // Uint8Array that libsodium's `instanceof Uint8Array` check rejects. Wrap.
  const utf8 = (s: string) => new Uint8Array(new TextEncoder().encode(s));

  it('generated keypair signs + verifies', () => {
    const sk = PrivateKey.generate();
    const pk = sk.publicKey();
    const msg = utf8('hello world');
    const sig = sk.sign(msg);
    expect(sig.length).toBe(64);
    expect(pk.verify(msg, sig)).toBe(true);
    expect(pk.verify(utf8('hello mars'), sig)).toBe(false);
  });

  it('fromSeed is deterministic', () => {
    const seed = hexToBytes('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff');
    const a = PrivateKey.fromSeed(seed);
    const b = PrivateKey.fromSeed(seed);
    expect(bytesToHex(a.publicKeyBytes)).toBe(bytesToHex(b.publicKeyBytes));
    const msg = new Uint8Array([1, 2, 3]);
    expect(bytesToHex(a.sign(msg))).toBe(bytesToHex(b.sign(msg)));
  });

  it('ECDH is symmetric', async() => {
    const alice = PrivateKey.generate();
    const bob = PrivateKey.generate();
    const aliceShared = await alice.ecdh(bob.publicKey());
    const bobShared = await bob.ecdh(alice.publicKey());
    expect(bytesToHex(aliceShared)).toBe(bytesToHex(bobShared));
    expect(aliceShared.length).toBe(32);
  });

  it('PublicKey.equals does byte comparison', () => {
    const sk = PrivateKey.generate();
    const a = sk.publicKey();
    const b = new PublicKey(sk.publicKeyBytes);
    expect(a.equals(b)).toBe(true);

    const c = PrivateKey.generate().publicKey();
    expect(a.equals(c)).toBe(false);
  });

  it('destroy wipes secret material', () => {
    const sk = PrivateKey.generate();
    sk.destroy();
    expect(() => sk.sign(new Uint8Array([1]))).toThrow();
  });

  it('matches C++ handshake vector (Ed25519 → X25519 ECDH)', () => {
    const v = HANDSHAKE_VECTORS[0];
    const b64uToBytes = (s: string) => {
      const std = s.replace(/-/g, '+').replace(/_/g, '/');
      const pad = '='.repeat((4 - (std.length % 4)) % 4);
      const binary = atob(std + pad);
      const out = new Uint8Array(binary.length);
      for(let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
      return out;
    };

    const alicePub = new PublicKey(b64uToBytes(v.inputs.alice_public_key));
    const aliceSk = PrivateKey.fromSeed(b64uToBytes(v.inputs.alice_private_key));
    expect(bytesToHex(aliceSk.publicKeyBytes)).toBe(bytesToHex(alicePub.bytes));
  });
});

describe('raw AES-256-CBC — Web Crypto matches the reference', () => {
  // getRandomValues takes at most 64 KB a call.
  function randomBytes(size: number): Uint8Array {
    const out = new Uint8Array(size);
    for(let i = 0; i < size; i += 65536) crypto.getRandomValues(out.subarray(i, i + 65536));
    return out;
  }

  function referenceEncrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array {
    return new aesjs.ModeOfOperation.cbc(key, iv).encrypt(data);
  }

  function referenceDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array {
    return new aesjs.ModeOfOperation.cbc(key, iv).decrypt(data);
  }

  function view(bytes: Uint8Array): Uint8Array {
    const backing = randomBytes(bytes.length + 7);
    backing.set(bytes, 3);
    return backing.subarray(3, 3 + bytes.length);
  }

  const T = AES_CBC_SUBTLE_MIN_BYTES;
  const LENGTHS = [
    0, 16, 32, 48, 64, 160, 256,
    T - 32, T - 16, T, T + 16, T + 32,
    1024, 2048, 2064, 8192, 61440, 61456, 65536, 131072 + 16
  ];
  for(let i = 0; i < 24; i++) LENGTHS.push(16 * Math.floor(Math.random() * 4096));

  for(const length of LENGTHS) {
    it(`${length} bytes`, async() => {
      const key = randomBytes(32);
      const iv = randomBytes(16);
      const plaintext = randomBytes(length);
      const ciphertext = referenceEncrypt(key, iv, plaintext);

      expect(bytesToHex(await aesCbcEncryptSubtle(view(key), view(iv), view(plaintext)))).toBe(bytesToHex(ciphertext));
      expect(bytesToHex(await aesCbcDecryptSubtle(view(key), view(iv), view(ciphertext)))).toBe(bytesToHex(plaintext));
      expect(bytesToHex(await aesCbcEncrypt(key, iv, plaintext))).toBe(bytesToHex(ciphertext));
      expect(bytesToHex(await aesCbcDecrypt(key, iv, ciphertext))).toBe(bytesToHex(plaintext));

      const forged = randomBytes(length);
      expect(bytesToHex(await aesCbcDecryptSubtle(key, iv, forged))).toBe(bytesToHex(referenceDecrypt(key, iv, forged)));
    });
  }

  it('keeps plaintext tails that look like PKCS#7 padding', async() => {
    const key = randomBytes(32);
    const iv = randomBytes(16);
    const tails = [
      [0x01],
      [0x02, 0x02],
      new Array(16).fill(0x10),
      new Array(15).fill(0x0f),
      new Array(16).fill(0x00)
    ];
    for(const tail of tails) {
      for(const length of [16, T + 16]) {
        const plaintext = randomBytes(length);
        plaintext.set(tail, length - tail.length);
        const ciphertext = await aesCbcEncryptSubtle(key, iv, plaintext);
        expect(bytesToHex(ciphertext)).toBe(bytesToHex(referenceEncrypt(key, iv, plaintext)));
        expect(bytesToHex(await aesCbcDecryptSubtle(key, iv, ciphertext))).toBe(bytesToHex(plaintext));
      }
    }
  });

  it('leaves its inputs untouched', async() => {
    const key = randomBytes(32);
    const iv = randomBytes(16);
    const plaintext = randomBytes(T * 2);
    const ciphertext = referenceEncrypt(key, iv, plaintext);
    const copies = [key, iv, plaintext, ciphertext].map((b) => bytesToHex(b));
    await aesCbcEncryptSubtle(key, iv, plaintext);
    await aesCbcDecryptSubtle(key, iv, ciphertext);
    expect([key, iv, plaintext, ciphertext].map((b) => bytesToHex(b))).toEqual(copies);
  });

  it('rejects unaligned input on both paths', async() => {
    const key = randomBytes(32);
    const iv = randomBytes(16);
    for(const length of [1, 15, 17, T + 1]) {
      const data = randomBytes(length);
      await expect(aesCbcEncryptSubtle(key, iv, data)).rejects.toThrow(/not 16-aligned/);
      await expect(aesCbcDecryptSubtle(key, iv, data)).rejects.toThrow(/not 16-aligned/);
      await expect(aesCbcEncrypt(key, iv, data)).rejects.toThrow(/not 16-aligned/);
      await expect(aesCbcDecrypt(key, iv, data)).rejects.toThrow(/not 16-aligned/);
    }
  });
});

describe('audioTrailer — pure wrap/unwrap', () => {
  it('appendAudioTrailer appends exactly 2 bytes: 0x01 then the level byte', () => {
    const original = new Uint8Array([0xaa, 0xbb, 0xcc]);
    const wrapped = appendAudioTrailer(original);
    expect(wrapped.length).toBe(original.length + 2);
    expect(Array.from(wrapped.subarray(0, original.length))).toEqual(Array.from(original));
    expect(wrapped[wrapped.length - 2]).toBe(0x01);
    // The level is in -dBov: silence is 127 (0x7f), 0 is the loudest.
    expect(wrapped[wrapped.length - 1]).toBe(0x7f);
  });

  it('appendAudioTrailer does not mutate the input', () => {
    const original = new Uint8Array([1, 2, 3, 4]);
    const before = Array.from(original);
    appendAudioTrailer(original);
    expect(Array.from(original)).toEqual(before);
  });

  it('strip handles the 2-byte trailer branch (last-but-one byte has bit 0 set)', () => {
    const payload = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
    const wrapped = appendAudioTrailer(payload);
    const stripped = stripAudioTrailer(wrapped);
    expect(Array.from(stripped)).toEqual(Array.from(payload));
  });

  it('strip handles the legacy 1-byte trailer branch (last-but-one byte has bit 0 clear)', () => {
    const buf = new Uint8Array([0x11, 0x22, 0x33, 0x00, 0xff]);
    const stripped = stripAudioTrailer(buf);
    expect(Array.from(stripped)).toEqual([0x11, 0x22, 0x33, 0x00]);
  });

  it('strip flag detection inspects only bit 0 of the last-but-one byte', () => {
    const a = new Uint8Array([0x77, 0x88, 0x02, 0x99]);
    expect(Array.from(stripAudioTrailer(a))).toEqual([0x77, 0x88, 0x02]);

    const b = new Uint8Array([0x77, 0x88, 0x03, 0x99]);
    expect(Array.from(stripAudioTrailer(b))).toEqual([0x77, 0x88]);
  });

  it('strip is no-op-safe on length 0 / 1 inputs', () => {
    expect(Array.from(stripAudioTrailer(new Uint8Array(0)))).toEqual([]);
    expect(Array.from(stripAudioTrailer(new Uint8Array([0x42])))).toEqual([]);
  });

  it('round-trips arbitrary payloads', () => {
    for(const payload of [
      new Uint8Array(),
      new Uint8Array([0x00]),
      new Uint8Array([0x01]),
      new Uint8Array([0x00, 0x01]),
      new Uint8Array([0x01, 0x00]),
      new Uint8Array([0xff, 0xff, 0xff, 0xff]),
      new Uint8Array(Array.from({length: 100}, (_, i) => i & 0xff))
    ]) {
      const wrapped = appendAudioTrailer(payload);
      const recovered = stripAudioTrailer(wrapped);
      expect(Array.from(recovered)).toEqual(Array.from(payload));
    }
  });
});

describe('audioTrailer — E2eCall encrypt/decrypt round-trip', () => {
  function participantFor(userId: bigint, sk: PrivateKey, version = 1): GroupParticipant {
    return {
      userId,
      publicKey: sk.publicKeyBytes,
      canAddUsers: true,
      canRemoveUsers: true,
      version
    };
  }

  async function makeTwoPartyCall() {
    const alice = PrivateKey.fromSeed(new Uint8Array(32).fill(0xa1));
    const bob = PrivateKey.fromSeed(new Uint8Array(32).fill(0xb2));
    const aliceId = BigInt(1001);
    const bobId = BigInt(2002);

    const groupState: GroupState = {
      participants: [participantFor(aliceId, alice)],
      externalPermissions: PERM_ADD_USERS | PERM_REMOVE_USERS
    };
    const zero = await E2eCall.createZeroBlock(alice, groupState);
    const aliceCall = await E2eCall.create(aliceId, alice, zero);
    const selfAdd = await E2eCall.createSelfAddBlock(bob, zero, participantFor(bobId, bob));
    await aliceCall.applyBlockBytes(selfAdd);
    const bobCall = await E2eCall.create(bobId, bob, selfAdd);

    return {aliceCall, bobCall, aliceId, bobId};
  }

  it('audio frame survives wrap + encrypt + decrypt + strip', async() => {
    const {aliceCall, bobCall, aliceId} = await makeTwoPartyCall();
    const channelId = 0;

    const opusFrame = new Uint8Array([
      0xfc, 0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0x01, 0x00
    ]);

    const wrapped = appendAudioTrailer(opusFrame);
    const onWire = await aliceCall.encrypt(channelId, wrapped, 0);

    const decrypted = await bobCall.decrypt(aliceId, channelId, onWire);
    const recovered = stripAudioTrailer(decrypted);

    expect(bytesToHex(recovered)).toBe(bytesToHex(opusFrame));
  });

  it('strip recovers the original payload when the decrypted bytes carry the 2-byte trailer', async() => {
    const {aliceCall, bobCall, aliceId} = await makeTwoPartyCall();

    const payload = new Uint8Array([0xa0, 0xa1, 0xa2, 0x00]);
    const wrapped = appendAudioTrailer(payload);
    const onWire = await aliceCall.encrypt(0, wrapped, 0);
    const decrypted = await bobCall.decrypt(aliceId, 0, onWire);

    expect(decrypted[decrypted.length - 2]).toBe(0x01);
    const recovered = stripAudioTrailer(decrypted);
    expect(Array.from(recovered)).toEqual(Array.from(payload));
  });

  it('strip drops only the final byte when the decrypted bytes carry a 1-byte (legacy) trailer', async() => {
    const {aliceCall, bobCall, aliceId} = await makeTwoPartyCall();

    const payload = new Uint8Array([0x10, 0x20, 0x30, 0x00]);
    const legacy = new Uint8Array(payload.length + 1);
    legacy.set(payload, 0);
    legacy[payload.length] = 0xff;

    const onWire = await aliceCall.encrypt(0, legacy, 0);
    const decrypted = await bobCall.decrypt(aliceId, 0, onWire);

    expect(decrypted[decrypted.length - 1]).toBe(0xff);
    expect((decrypted[decrypted.length - 2] & 0x01)).toBe(0);
    const recovered = stripAudioTrailer(decrypted);
    expect(Array.from(recovered)).toEqual(Array.from(payload));
  });
});
