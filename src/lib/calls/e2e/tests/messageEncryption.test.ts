// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

// Every vector is under AES_CBC_SUBTLE_MIN_BYTES, so shipped code runs them on aes-js;
// `aesMode.subtle` lets the second suite force them onto Web Crypto in the same file.
const aesMode = vi.hoisted(() => ({
  subtle: false,
  subtleEncryptCalls: 0,
  subtleDecryptCalls: 0
}));

vi.mock('../crypto', async(importOriginal) => {
  const actual = await importOriginal<typeof import('../crypto')>();
  return {
    ...actual,
    aesCbcEncrypt: (key: Uint8Array, iv: Uint8Array, data: Uint8Array) => {
      if(aesMode.subtle) {
        ++aesMode.subtleEncryptCalls;
        return actual.aesCbcEncryptSubtle(key, iv, data);
      }
      return actual.aesCbcEncrypt(key, iv, data);
    },
    aesCbcDecrypt: (key: Uint8Array, iv: Uint8Array, data: Uint8Array) => {
      if(aesMode.subtle) {
        ++aesMode.subtleDecryptCalls;
        return actual.aesCbcDecryptSubtle(key, iv, data);
      }
      return actual.aesCbcDecrypt(key, iv, data);
    }
  };
});

import {bytesToHex, hexToBytes} from '../crypto';
import {
  decryptData,
  decryptHeader,
  decryptHeaderWithKey,
  encryptDataDeterministic,
  encryptHeader,
  encryptHeaderWithKey,
  importHeaderKey
} from '../messageEncryption';
import {MESSAGE_ENCRYPTION_VECTORS} from './vectors';

// 32-byte plaintext header shared across all C++ TestVector entries
// TODO: extracted vectors.ts dropped this field per-entry; add it back when
// extending vectors to non-uniform headers.
const SHARED_TEST_HEADER_HEX = 'bd29703cf44551710ca14d091a6c98ee347931b2b8140faaaef2dbb40719df12';

function describeMessageEncryptionVectors(title: string, useSubtle: boolean): void {
  describe(title, () => {
    beforeEach(() => {
      aesMode.subtle = useSubtle;
      aesMode.subtleEncryptCalls = 0;
      aesMode.subtleDecryptCalls = 0;
    });

    afterEach(() => {
      aesMode.subtle = false;
    });

    for(const vector of MESSAGE_ENCRYPTION_VECTORS) {
      describe(vector.name, () => {
        const payload = hexToBytes(vector.inputs.payload);
        const secret = hexToBytes(vector.inputs.secret);
        const extra = hexToBytes(vector.inputs.extra);
        const expectedPayload = hexToBytes(vector.expected.encrypted_payload);
        const expectedHeader = hexToBytes(vector.expected.encrypted_header);
        const sharedHeader = hexToBytes(SHARED_TEST_HEADER_HEX);

        it('encryptDataDeterministic matches expected ciphertext', async() => {
          const {output} = await encryptDataDeterministic(payload, secret, extra);
          expect(bytesToHex(output)).toBe(bytesToHex(expectedPayload));
          if(useSubtle) expect(aesMode.subtleEncryptCalls).toBeGreaterThan(0);
        });

        it('encryptHeader matches expected ciphertext', async() => {
          const {output} = await encryptDataDeterministic(payload, secret, extra);
          const encryptedHeader = await encryptHeader(sharedHeader, output, secret);
          expect(bytesToHex(encryptedHeader)).toBe(bytesToHex(expectedHeader));
          if(useSubtle) expect(aesMode.subtleEncryptCalls).toBeGreaterThan(0);
        });

        it('encryptHeaderWithKey (header key derived once) matches expected ciphertext', async() => {
          const headerKey = await importHeaderKey(secret);
          const encryptedHeader = await encryptHeaderWithKey(sharedHeader, expectedPayload, headerKey);
          expect(bytesToHex(encryptedHeader)).toBe(bytesToHex(expectedHeader));
          if(useSubtle) expect(aesMode.subtleEncryptCalls).toBeGreaterThan(0);
        });

        it('decryptData opens the expected ciphertext', async() => {
          const {output} = await decryptData(expectedPayload, secret, extra);
          expect(bytesToHex(output)).toBe(bytesToHex(payload));
          if(useSubtle) expect(aesMode.subtleDecryptCalls).toBeGreaterThan(0);
        });

        it('decryptHeader and decryptHeaderWithKey open the expected header', async() => {
          expect(bytesToHex(await decryptHeader(expectedHeader, expectedPayload, secret))).toBe(bytesToHex(sharedHeader));
          const headerKey = await importHeaderKey(secret);
          expect(bytesToHex(await decryptHeaderWithKey(expectedHeader, expectedPayload, headerKey))).toBe(bytesToHex(sharedHeader));
          if(useSubtle) expect(aesMode.subtleDecryptCalls).toBeGreaterThan(0);
        });
      });
    }
  });
}

describeMessageEncryptionVectors('MessageEncryption known-answer vectors', false);
describeMessageEncryptionVectors('MessageEncryption known-answer vectors — Web Crypto AES', true);

describe('MessageEncryption negative paths', () => {
  it('decryptData rejects MAC tampering', async() => {
    const secret = hexToBytes(
      'f9fb473b9887e50ea38eef7380c82361432cd4b22c5f9b3700809990d8ed344c'
    );
    const {output} = await encryptDataDeterministic(
      hexToBytes('48656c6c6f'),
      secret,
      new Uint8Array(0)
    );
    const tampered = new Uint8Array(output);
    tampered[20] ^= 0x01;
    await expect(decryptData(tampered, secret, new Uint8Array(0))).rejects.toThrow();
  });

  it('decryptData rejects mismatched extra data', async() => {
    const secret = hexToBytes(
      'f9fb473b9887e50ea38eef7380c82361432cd4b22c5f9b3700809990d8ed344c'
    );
    const {output} = await encryptDataDeterministic(
      hexToBytes('48656c6c6f'),
      secret,
      hexToBytes('aa')
    );
    await expect(decryptData(output, secret, hexToBytes('bb'))).rejects.toThrow();
  });

  it('encryptHeader rejects wrong-length header', async() => {
    const secret = hexToBytes(
      'f9fb473b9887e50ea38eef7380c82361432cd4b22c5f9b3700809990d8ed344c'
    );
    const {output} = await encryptDataDeterministic(
      new Uint8Array(0),
      secret,
      new Uint8Array(0)
    );
    await expect(encryptHeader(new Uint8Array(31), output, secret)).rejects.toThrow();
    await expect(encryptHeader(new Uint8Array(33), output, secret)).rejects.toThrow();
  });
});
