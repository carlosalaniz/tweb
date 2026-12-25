import {Peer} from '@layer';

export default function getPeerChannelId(peer?: Peer): ChatId | undefined {
  return peer?._ === 'peerChannel' ? peer.channel_id : undefined;
}
