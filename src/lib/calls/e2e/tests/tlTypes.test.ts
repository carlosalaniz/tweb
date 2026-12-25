// @vitest-environment node
import {describe, it, expect} from 'vitest';
import {BitString} from '../bitString';
import {bytesToHex} from '../crypto';
import {TL_MAGIC, TLReader, TLWriter} from '../tl';
import {
  Block,
  Change,
  decodeBlock,
  decodeChange,
  decodeGroupBroadcast,
  decodeGroupParticipant,
  decodeGroupState,
  decodeSharedKey,
  decodeStateProof,
  encodeBlock,
  encodeChange,
  encodeGroupBroadcastNonceCommit,
  encodeGroupBroadcastNonceReveal,
  encodeGroupParticipant,
  encodeGroupState,
  encodeSharedKey,
  encodeStateProof,
  GroupBroadcastNonceCommit,
  GroupBroadcastNonceReveal,
  GroupParticipant,
  GroupState,
  SharedKey,
  StateProof
} from '../tlTypes';
import {getByKeyBytes, TrieNode, TrieNodeType} from '../trie';

describe('TL roundtrip — e2e.chain.* types', () => {
  function roundTrip<T>(
    value: T,
    encode: (w: TLWriter, v: T) => void,
    decode: (r: TLReader) => T
  ): T {
    const w = new TLWriter();
    encode(w, value);
    const bytes = w.finish();
    const r = new TLReader(bytes);
    const decoded = decode(r);
    expect(r.eof()).toBe(true);
    return decoded;
  }

  const b32 = (seed: number) => {
    const out = new Uint8Array(32);
    for(let i = 0; i < 32; i++) out[i] = (seed + i * 7) & 0xff;
    return out;
  };
  const b64 = (seed: number) => {
    const out = new Uint8Array(64);
    for(let i = 0; i < 64; i++) out[i] = (seed + i * 11) & 0xff;
    return out;
  };

  it('GroupParticipant: full permission set', () => {
    const original: GroupParticipant = {
      userId: BigInt('123456789012345'),
      publicKey: b32(1),
      canAddUsers: true,
      canRemoveUsers: true,
      version: 7
    };
    const back = roundTrip(original, encodeGroupParticipant, decodeGroupParticipant);
    expect(back).toEqual(original);
  });

  it('GroupParticipant: no permissions', () => {
    const original: GroupParticipant = {
      userId: BigInt('1'),
      publicKey: b32(99),
      canAddUsers: false,
      canRemoveUsers: false,
      version: 0
    };
    const back = roundTrip(original, encodeGroupParticipant, decodeGroupParticipant);
    expect(back).toEqual(original);
  });

  it('GroupState: multi-participant', () => {
    const original: GroupState = {
      participants: [
        {
          userId: BigInt('10'),
          publicKey: b32(10),
          canAddUsers: true,
          canRemoveUsers: false,
          version: 1
        },
        {
          userId: BigInt('20'),
          publicKey: b32(20),
          canAddUsers: false,
          canRemoveUsers: true,
          version: 2
        }
      ],
      externalPermissions: 3
    };
    const back = roundTrip(original, encodeGroupState, decodeGroupState);
    expect(back).toEqual(original);
  });

  it('SharedKey: encrypted-for-many shape', () => {
    const original: SharedKey = {
      ek: b32(5),
      encryptedSharedKey: new Uint8Array([1, 2, 3, 4, 5, 6]),
      destUserIds: [BigInt('100'), BigInt('200'), BigInt('300')],
      destHeaders: [new Uint8Array(32), new Uint8Array([0xaa, 0xbb]), new Uint8Array([0x01])]
    };
    const back = roundTrip(original, encodeSharedKey, decodeSharedKey);
    expect(back).toEqual(original);
  });

  it('TLReader.bytes reads the three length forms tdlib reads', () => {
    const value = [1, 2, 3, 4, 5, 6];
    const tail = [0x78, 0x56, 0x34, 0x12];
    for(const form of [
      [6, ...value, 0],
      [254, 6, 0, 0, ...value, 0, 0],
      [255, 6, 0, 0, 0, 0, 0, 0, ...value, 0, 0]
    ]) {
      const read = (r: TLReader) => {
        try {
          return {value: [...r.bytes()], next: r.uint32(), eof: r.eof()};
        } catch(err) {
          return String(err);
        }
      };
      expect(read(new TLReader(new Uint8Array([...form, ...tail])))).toEqual({value, next: 0x12345678, eof: true});
    }

    for(const form of [
      [255, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, ...tail],
      [255, 4, 0, 0, 0, 1, 0, 0, ...tail],
      [255, 6, 0, 0],
      [255, 6, 0, 0, 0, 0, 0, 0, ...value],
      [6, ...value],
      [254, 6, 0, 0, ...value, 0]
    ]) {
      expect(() => new TLReader(new Uint8Array(form)).bytes()).toThrow(/out of data/);
    }
  });

  it('Change: all variants', () => {
    const variants: Change[] = [
      {kind: 'noop', nonce: b32(42)},
      {kind: 'setValue', key: new Uint8Array([0x01, 0x02]), value: new Uint8Array([0x03])},
      {
        kind: 'setGroupState',
        groupState: {
          participants: [
            {
              userId: BigInt('7'),
              publicKey: b32(70),
              canAddUsers: true,
              canRemoveUsers: true,
              version: 0
            }
          ],
          externalPermissions: 0
        }
      },
      {
        kind: 'setSharedKey',
        sharedKey: {
          ek: b32(8),
          encryptedSharedKey: new Uint8Array([9, 9, 9]),
          destUserIds: [BigInt('1')],
          destHeaders: [new Uint8Array([0xcc])]
        }
      }
    ];
    for(const v of variants) {
      const back = roundTrip(v, encodeChange, decodeChange);
      expect(back).toEqual(v);
    }
  });

  it('StateProof: all-fields-present and all-omitted', () => {
    const minimal: StateProof = {kvHash: b32(0xff)};
    const back1 = roundTrip(minimal, encodeStateProof, decodeStateProof);
    expect(back1).toEqual(minimal);

    const full: StateProof = {
      kvHash: b32(0xaa),
      groupState: {participants: [], externalPermissions: 1},
      sharedKey: {
        ek: b32(0xbb),
        encryptedSharedKey: new Uint8Array([0x01]),
        destUserIds: [],
        destHeaders: []
      }
    };
    const back2 = roundTrip(full, encodeStateProof, decodeStateProof);
    expect(back2).toEqual(full);
  });

  it('Block: with signature_public_key', () => {
    const original: Block = {
      signature: b64(50),
      prevBlockHash: b32(60),
      changes: [{kind: 'noop', nonce: b32(70)}],
      height: 42,
      stateProof: {kvHash: b32(80)},
      signaturePublicKey: b32(90)
    };
    const back = roundTrip(original, encodeBlock, decodeBlock);
    expect(back).toEqual(original);
  });

  it('Block: without signature_public_key (signer = first participant)', () => {
    const original: Block = {
      signature: b64(0),
      prevBlockHash: new Uint8Array(32),
      changes: [
        {
          kind: 'setGroupState',
          groupState: {
            participants: [
              {
                userId: BigInt('1'),
                publicKey: b32(1),
                canAddUsers: true,
                canRemoveUsers: true,
                version: 0
              }
            ],
            externalPermissions: 0
          }
        }
      ],
      height: 0,
      stateProof: {kvHash: new Uint8Array(32)}
    };
    const back = roundTrip(original, encodeBlock, decodeBlock);
    expect(back).toEqual(original);
  });

  it('GroupBroadcastNonceCommit roundtrip', () => {
    const commit: GroupBroadcastNonceCommit = {
      signature: b64(0xaa),
      userId: BigInt('123456789'),
      chainHeight: 5,
      chainHash: b32(0xbb),
      nonceHash: b32(0xcc)
    };
    const w = new TLWriter();
    encodeGroupBroadcastNonceCommit(w, commit);
    const r = new TLReader(w.finish());
    const decoded = decodeGroupBroadcast(r);
    expect(decoded.kind).toBe('commit');
    if(decoded.kind === 'commit') {
      expect(decoded.signature).toEqual(commit.signature);
      expect(decoded.userId).toBe(commit.userId);
      expect(decoded.chainHeight).toBe(commit.chainHeight);
      expect(decoded.chainHash).toEqual(commit.chainHash);
      expect(decoded.nonceHash).toEqual(commit.nonceHash);
    }
  });

  it('GroupBroadcastNonceReveal roundtrip', () => {
    const reveal: GroupBroadcastNonceReveal = {
      signature: b64(0xdd),
      userId: BigInt('987654321'),
      chainHeight: 8,
      chainHash: b32(0xee),
      nonce: b32(0xff)
    };
    const w = new TLWriter();
    encodeGroupBroadcastNonceReveal(w, reveal);
    const r = new TLReader(w.finish());
    const decoded = decodeGroupBroadcast(r);
    expect(decoded.kind).toBe('reveal');
    if(decoded.kind === 'reveal') {
      expect(decoded.signature).toEqual(reveal.signature);
      expect(decoded.userId).toBe(reveal.userId);
      expect(decoded.chainHeight).toBe(reveal.chainHeight);
      expect(decoded.chainHash).toEqual(reveal.chainHash);
      expect(decoded.nonce).toEqual(reveal.nonce);
    }
  });

  it('decodeChange rejects unknown magic', () => {
    const w = new TLWriter();
    w.uint32(0xdeadbeef);
    const r = new TLReader(w.finish());
    expect(() => decodeChange(r)).toThrow(/unknown magic/);
  });

  it('all magics are distinct', () => {
    const values = Object.values(TL_MAGIC);
    expect(new Set(values).size).toBe(values.length);
  });
});

describe('BitString', () => {
  function roundTrip(bs: BitString): BitString {
    const writer = new TLWriter();
    bs.store(writer);
    const reader = new TLReader(writer.finish());
    return BitString.parse(reader);
  }

  it('zero-length is well-defined', () => {
    const bs = BitString.empty();
    expect(bs.bitLength()).toBe(0);
    const rt = roundTrip(bs);
    expect(rt.bitLength()).toBe(0);
    expect(bs.equals(rt)).toBe(true);
  });

  it('byte-aligned input round-trips', () => {
    const bs = BitString.fromBytes(new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]));
    expect(bs.bitLength()).toBe(32);
    const rt = roundTrip(bs);
    expect(rt.bitLength()).toBe(32);
    expect(bs.equals(rt)).toBe(true);
  });

  it('256-bit key (typical trie path) round-trips', () => {
    const buf = new Uint8Array(32);
    for(let i = 0; i < 32; i++) buf[i] = i * 7 + 1;
    const bs = BitString.fromBytes(buf);
    expect(bs.bitLength()).toBe(256);
    const rt = roundTrip(bs);
    expect(bs.equals(rt)).toBe(true);
  });

  it('non-aligned begin and end round-trip', () => {
    const bs = new BitString(new Uint8Array([0b10110101, 0b01010111]), 3, 13);
    expect(bs.bitLength()).toBe(13);
    const rt = roundTrip(bs);
    expect(rt.bitLength()).toBe(13);
    expect(bs.equals(rt)).toBe(true);
  });

  it('single-byte mid-byte slice round-trips', () => {
    const bs = new BitString(new Uint8Array([0b11001010]), 2, 4);
    expect(bs.bitLength()).toBe(4);
    expect(bs.getBit(0)).toBe(0);
    expect(bs.getBit(1)).toBe(0);
    expect(bs.getBit(2)).toBe(1);
    expect(bs.getBit(3)).toBe(0);
    const rt = roundTrip(bs);
    expect(bs.equals(rt)).toBe(true);
  });

  it('getBit reads big-endian (bit 0 = MSB of first byte)', () => {
    const bs = BitString.fromBytes(new Uint8Array([0b10000001]));
    expect(bs.getBit(0)).toBe(1);
    expect(bs.getBit(7)).toBe(1);
    expect(bs.getBit(3)).toBe(0);
  });

  it('commonPrefixLength counts matching bits', () => {
    const a = BitString.fromBytes(new Uint8Array([0b11110000, 0b00000000]));
    const b = BitString.fromBytes(new Uint8Array([0b11111111, 0b11111111]));
    expect(a.commonPrefixLength(b)).toBe(4);
    expect(b.commonPrefixLength(a)).toBe(4);
    expect(a.commonPrefixLength(a)).toBe(16);
  });

  it('substr keeps bit content', () => {
    const bs = BitString.fromBytes(new Uint8Array([0b10110101]));
    const sub = bs.substr(2, 4);
    expect(sub.bitLength()).toBe(4);
    expect(sub.getBit(0)).toBe(1);
    expect(sub.getBit(1)).toBe(1);
    expect(sub.getBit(2)).toBe(0);
    expect(sub.getBit(3)).toBe(1);
  });

  it('concat joins parts losslessly', () => {
    const a = BitString.fromBytes(new Uint8Array([0b10110000])).substr(0, 4);
    const b = BitString.fromBytes(new Uint8Array([0b01010000])).substr(0, 4);
    const c = BitString.concat([a, b]);
    expect(c.bitLength()).toBe(8);
    expect(c.getBit(0)).toBe(1);
    expect(c.getBit(1)).toBe(0);
    expect(c.getBit(2)).toBe(1);
    expect(c.getBit(3)).toBe(1);
    expect(c.getBit(4)).toBe(0);
    expect(c.getBit(5)).toBe(1);
    expect(c.getBit(6)).toBe(0);
    expect(c.getBit(7)).toBe(1);
  });
});

describe('Trie', () => {
  const enc = (s: string) => new TextEncoder().encode(s);

  it('empty trie round-trips', async() => {
    const empty = await TrieNode.empty();
    const bytes = empty.serializeForNetwork();
    const parsed = await TrieNode.fetchFromNetwork(bytes);
    expect(parsed.type()).toBe(TrieNodeType.Empty);
    expect(bytesToHex(parsed.hash)).toBe(bytesToHex(empty.hash));
  });

  it('single-leaf trie round-trips and serves get()', async() => {
    const key = new Uint8Array(32);
    key[0] = 0xab;
    const value = enc('hello');
    const leaf = await TrieNode.leaf(BitString.fromBytes(key), value);

    const bytes = leaf.serializeForNetwork();
    const parsed = await TrieNode.fetchFromNetwork(bytes);
    expect(parsed.type()).toBe(TrieNodeType.Leaf);
    expect(bytesToHex(parsed.hash)).toBe(bytesToHex(leaf.hash));

    const got = getByKeyBytes(parsed, key);
    expect(got).toBeDefined();
    expect(bytesToHex(got!)).toBe(bytesToHex(value));

    const wrongKey = new Uint8Array(32);
    expect(getByKeyBytes(parsed, wrongKey)).toBeUndefined();
  });

  it('two-leaf inner trie: both keys retrievable', async() => {
    const keyA = new Uint8Array(32);
    const keyB = new Uint8Array(32);
    keyB[0] = 0x80;

    const leafA = await TrieNode.leaf(BitString.fromBytes(keyA).substr(1), enc('alpha'));
    const leafB = await TrieNode.leaf(BitString.fromBytes(keyB).substr(1), enc('beta'));
    const root = await TrieNode.inner(BitString.empty(), leafA, leafB);

    const bytes = root.serializeForNetwork();
    const parsed = await TrieNode.fetchFromNetwork(bytes);
    expect(bytesToHex(parsed.hash)).toBe(bytesToHex(root.hash));

    expect(bytesToHex(getByKeyBytes(parsed, keyA)!)).toBe(bytesToHex(enc('alpha')));
    expect(bytesToHex(getByKeyBytes(parsed, keyB)!)).toBe(bytesToHex(enc('beta')));
  });

  it('pruned subtree preserves ancestor hash (the merkle property)', async() => {
    const keyA = new Uint8Array(32);
    const keyB = new Uint8Array(32);
    keyB[0] = 0x80;

    const leafA = await TrieNode.leaf(BitString.fromBytes(keyA).substr(1), enc('alpha'));
    const leafB = await TrieNode.leaf(BitString.fromBytes(keyB).substr(1), enc('beta'));
    const root = await TrieNode.inner(BitString.empty(), leafA, leafB);

    const prunedRight = TrieNode.pruned(leafB.hash);
    const prunedRoot = await TrieNode.inner(BitString.empty(), leafA, prunedRight);
    expect(bytesToHex(prunedRoot.hash)).toBe(bytesToHex(root.hash));

    const bytes = prunedRoot.serializeForNetwork();
    const parsed = await TrieNode.fetchFromNetwork(bytes);
    expect(bytesToHex(parsed.hash)).toBe(bytesToHex(root.hash));

    expect(bytesToHex(getByKeyBytes(parsed, keyA)!)).toBe(bytesToHex(enc('alpha')));
    expect(() => getByKeyBytes(parsed, keyB)).toThrow(/pruned/i);
  });

  it('Inner with shared prefix routes lookups correctly', async() => {
    const keyA = new Uint8Array(32);
    const keyB = new Uint8Array(32);
    keyA[0] = 0b10100000;
    keyB[0] = 0b10101000;

    const sharedPrefix = BitString.fromBytes(keyA).substr(0, 4);

    const leafA = await TrieNode.leaf(BitString.fromBytes(keyA).substr(5), enc('a-side'));
    const leafB = await TrieNode.leaf(BitString.fromBytes(keyB).substr(5), enc('b-side'));
    const root = await TrieNode.inner(sharedPrefix, leafA, leafB);

    const bytes = root.serializeForNetwork();
    const parsed = await TrieNode.fetchFromNetwork(bytes);
    expect(bytesToHex(parsed.hash)).toBe(bytesToHex(root.hash));

    expect(bytesToHex(getByKeyBytes(parsed, keyA)!)).toBe(bytesToHex(enc('a-side')));
    expect(bytesToHex(getByKeyBytes(parsed, keyB)!)).toBe(bytesToHex(enc('b-side')));

    const offBranch = new Uint8Array(32);
    offBranch[0] = 0b11000000;
    expect(getByKeyBytes(parsed, offBranch)).toBeUndefined();
  });
});
