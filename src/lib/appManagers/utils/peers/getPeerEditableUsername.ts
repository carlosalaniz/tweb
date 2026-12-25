import {Chat, User, Username} from '@layer';

// a bot's Premium usernames are editable too, and come first: its own is the one that cannot be deleted
export const isOwnUsername = (username: Username) => !!username.pFlags.editable && !username.pFlags.deletable;

export default function getPeerEditableUsername(peer: User.user | Chat.channel) {
  if(peer.username) {
    return peer.username;
  }

  return peer.usernames?.find(isOwnUsername)?.username;
}
