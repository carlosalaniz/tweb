import {Message, MessageAction, MessageMedia, MessageReplyHeader, Peer, WebPage, WebPageAttribute} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';

export default function getPeerIdsFromMessage(message: Message.message | Message.messageService) {
  // * a business bot that wrote the message for its owner is named with it
  const businessBotId = (message as Message.message).via_business_bot_id as UserId | undefined;
  const peerIds: (PeerId | undefined)[] = [
    message.fromId,
    message.viaBotId,
    (message as Message.message).fwdFromId,
    businessBotId ? businessBotId.toPeerId(false) : undefined
  ];

  const media = (message as Message.message).media;
  if(media) {
    const userIds: (UserId | undefined)[] = [
      (media as MessageMedia.messageMediaContact).user_id,
      ...((media as MessageMedia.messageMediaGiveawayResults).winners || [])
    ];
    peerIds.push(...userIds.filter((userId): userId is UserId => !!userId).map((userId) => userId.toPeerId()));

    const chatIds: (ChatId | undefined)[] = [
      ...((media as MessageMedia.messageMediaGiveaway).channels || []),
      (media as MessageMedia.messageMediaGiveawayResults).channel_id
    ];
    peerIds.push(...chatIds.filter((chatId): chatId is ChatId => !!chatId).map((chatId) => chatId.toPeerId(true)));

    const peers: (Peer | undefined)[] = [
      ...((media as MessageMedia.messageMediaPoll).results?.recent_voters || []),
      (media as MessageMedia.messageMediaStory).peer
    ];
    const webPage = (media as MessageMedia.messageMediaWebPage)?.webpage as WebPage.webPage;
    if(webPage) {
      const storyAttribute = webPage.attributes?.find((attribute) => attribute._ === 'webPageAttributeStory') as WebPageAttribute.webPageAttributeStory | undefined;
      peers.push(storyAttribute?.peer);
    }
    peerIds.push(...peers.filter((peer): peer is Peer => !!peer).map((peer) => getPeerId(peer)));
  }

  const recentReactions = ((message as Message.message).reactions)?.recent_reactions;
  if(recentReactions?.length) {
    peerIds.push(...recentReactions.map((reaction) => getPeerId(reaction.peer_id)));
  }

  const topReactors = ((message as Message.message).reactions)?.top_reactors;
  if(topReactors?.length) {
    peerIds.push(...topReactors.map((reactor) => reactor.peer_id ? getPeerId(reactor.peer_id) : undefined));
  }

  const action = (message as Message.messageService).action;
  if(action) {
    const userIds: (UserId | undefined)[] = [
      ...((action as MessageAction.messageActionChatAddUser).users || []),
      (action as MessageAction.messageActionChatDeleteUser).user_id,
      (action as MessageAction.messageActionChatJoinedByLink).inviter_id,
      (action as (MessageAction.messageActionNewCreatorPending | MessageAction.messageActionChangeCreator)).new_creator_id
    ];
    peerIds.push(...userIds.filter((userId): userId is UserId => !!userId).map((userId) => userId.toPeerId()));

    const chatIds: (ChatId | undefined)[] = [
      (action as MessageAction.messageActionChatMigrateTo).channel_id,
      (action as MessageAction.messageActionChannelMigrateFrom).chat_id,
      (action as MessageAction.messageActionChangeCommunity | MessageAction.messageActionChatJoinedViaCommunity).community_id
    ];
    peerIds.push(...chatIds.filter((chatId): chatId is ChatId => !!chatId).map((chatId) => chatId.toPeerId(true)));

    const peers: (Peer | undefined)[] = [
      (action as MessageAction.messageActionGiftCode | MessageAction.messageActionPrizeStars).boost_peer,
      ...(action as MessageAction.messageActionRequestedPeer).peers || [],
      (action as MessageAction.messageActionGeoProximityReached).from_id,
      (action as MessageAction.messageActionGeoProximityReached).to_id
    ];
    peerIds.push(...peers.filter((peer): peer is Peer => !!peer).map((peer) => getPeerId(peer)));
  }

  const recentRepliers = ((message as Message.message).replies)?.recent_repliers;
  if(recentRepliers?.length) {
    peerIds.push(...recentRepliers.map((reply) => getPeerId(reply)));
  }

  const savedPeerId = (message as Message.message).saved_peer_id;
  if(savedPeerId) {
    peerIds.push(getPeerId(savedPeerId));
  }

  const replyHeader = (message as Message.message).reply_to;
  if(replyHeader) {
    const replyToPeerId = (replyHeader as MessageReplyHeader.messageReplyHeader).reply_to_peer_id;
    if(replyToPeerId) {
      peerIds.push(getPeerId(replyToPeerId));
    }
  }

  for(const fwdHeader of [
    (message as Message.message).fwd_from,
    (replyHeader as MessageReplyHeader.messageReplyHeader)?.reply_from
  ]) {
    if(!fwdHeader) {
      continue;
    }

    peerIds.push(...[
      fwdHeader.from_id,
      fwdHeader.saved_from_id,
      fwdHeader.saved_from_peer
    ].filter((peer): peer is Peer => !!peer).map((peer) => getPeerId(peer)));
  }

  return new Set(peerIds.filter((peerId): peerId is PeerId => !!peerId));
}
