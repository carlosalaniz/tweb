import {Chat, User} from '@layer';

// bought on Fragment: none of the peer's own (its editable one, a bot's Premium ones)
export default function isCollectibleUsername(peer: User.user | Chat.channel, username: string) {
  return !!peer?.usernames?.some((item) => item.username === username && !item.pFlags.editable);
}
