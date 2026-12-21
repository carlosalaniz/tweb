import {Chat, User} from '@layer';

export default function getPeerActiveUsernames(peer: User | Chat) {
  if(!peer) {
    return [];
  }

  const usernames = (peer as Chat.channel).usernames;
  if(usernames) {
    return usernames
    .filter((username) => username.pFlags.active)
    .map((username) => username.username);
  }

  const username = (peer as Chat.channel).username;
  return username ? [username] : [];
}
