import type {Message} from '@layer';

export type FullMid = `${PeerId}_${number}`;

export function makeFullMid(peerId: PeerId | Message.message | Message.messageService, mid?: number): FullMid {
  if(typeof(peerId) === 'object') {
    mid = peerId.mid;
    peerId = peerId.peerId;
  }

  return `${peerId}_${mid}`;
}

export type MessageIdentity = {peerId?: PeerId, mid?: number};

export function isSameMessage(a: MessageIdentity | undefined, b: MessageIdentity | undefined) {
  return !!a && !!b && a.peerId === b.peerId && a.mid === b.mid;
}

export function splitFullMid(fullMid: FullMid) {
  const [peerId, mid] = fullMid.split('_');
  return {peerId: peerId.toPeerId(), mid: +mid};
}
