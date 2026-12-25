import CTR from '@lib/crypto/utils/aesCTR';
import subtle from '@lib/crypto/subtle';

const aesCTRs: Map<number, K> = new Map();
// * not from zero: the ids outlive the worker in whoever asked for them (a transport's cipher), and one of a worker
// * that is gone has to be unknown to the worker that came in its place, not another connection's there
let lastCTRId = Math.random() * 0x7FFFFFFF | 0;

type K = {
  enc: CTR,
  dec: CTR,
};

export async function aesCtrPrepare({encKey, encIv, decKey, decIv}: {[k in 'encKey' | 'encIv' | 'decKey' | 'decIv']: Uint8Array}) {
  const id = ++lastCTRId;

  const a = [['encrypt', encKey], ['decrypt', decKey]] as ['encrypt' | 'decrypt', Uint8Array][];
  const promises = a.map(([mode, key]) => {
    return subtle.importKey(
      'raw',
      key as BufferSource,
      {name: 'AES-CTR'},
      false,
      [mode]
    )
  });

  const [encCryptoKey, decCryptoKey] = await Promise.all(promises);
  const enc = new CTR('encrypt', encCryptoKey, encIv.slice());
  const dec = new CTR('decrypt', decCryptoKey, decIv.slice());

  const k: K = {
    enc,
    dec
  };

  aesCTRs.set(id, k);

  return id;
}

export async function aesCtrProcess({id, data, operation}: {id: number, data: Uint8Array, operation: 'encrypt' | 'decrypt'}) {
  const ctrs = aesCTRs.get(id);
  if(!ctrs) {
    throw new Error(`Unknown AES-CTR id: ${id}`);
  }

  const result = await (operation === 'encrypt' ? ctrs.enc : ctrs.dec).update(data);
  return result;
}

export function aesCtrDestroy(id: number) {
  aesCTRs.delete(id);
}
