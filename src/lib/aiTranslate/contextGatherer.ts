import type {AppManagers} from '@lib/managers';
import type {Message} from '@layer';

export async function gatherContext(
  managers: AppManagers,
  peerId: PeerId,
  threadId?: number,
  count: number = 10
): Promise<{sender: string, text: string}[]> {
  try {
    const history = await managers.appMessagesManager.getHistory({
      peerId,
      threadId,
      limit: count,
      offsetId: 0
    });

    const mids = history?.history;
    if(!mids?.length) {
      console.log('[gatherContext] no message IDs returned');
      return [];
    }

    console.log('[gatherContext] got message IDs:', mids.length);

    // Fetch all messages in parallel (mids are newest-first)
    const msgPromises = mids.map((mid): Promise<any> =>
      managers.appMessagesManager.reloadMessage(peerId, mid).catch(():null => null)
    );
    const rawMessages = (await Promise.all(msgPromises))
      .map((reloaded, i) => reloaded || managers.appMessagesManager.getMessageByPeer(peerId, mids[i]));

    // Filter to actual message type, reverse to chronological, resolve peer names in parallel
    const messages: Message.message[] = rawMessages
      .filter((m: any): m is Message.message => m && m._ !== 'messageService' && m.message)
      .reverse();

    console.log('[gatherContext] fetched', messages.length, 'text messages');

    // Resolve all sender names in parallel
    const senderPromises = messages.map(async(msg) => {
      let sender = 'Unknown';
      if(msg.fromId) {
        try {
          const peer = await managers.appPeersManager.getPeer(msg.fromId);
          if(peer) {
            sender = (peer as any).first_name || (peer as any).title || 'Unknown';
          }
        } catch{
          // ignore
        }
      }
      return {sender, text: msg.message};
    });

    const result = await Promise.all(senderPromises);

    console.log('[gatherContext] returning', result.length, 'context messages');
    if(result.length > 0) {
      console.log('[gatherContext] first context msg:', result[0].sender, ':', result[0].text.substring(0, 80));
      console.log('[gatherContext] last context msg:', result[result.length - 1].sender, ':', result[result.length - 1].text.substring(0, 80));
    }
    return result;
  } catch(e) {
    console.log('[gatherContext] error:', e);
    return [];
  }
}
