import {makeFullMid} from '@appManagers/utils/messages/fullMid';

export default function getBubbleFullMid(bubble: HTMLElement | null | undefined) {
  if(!bubble) return;
  const {mid, peerId} = bubble.dataset;
  if(mid === undefined || peerId === undefined) return;
  return makeFullMid(peerId.toPeerId(), +mid);
}
