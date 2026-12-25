import type {User} from '@layer';

// the bot's owner may start its chats with users (tdesktop's CanInviteToBot)
export default function canInviteToBot(user: User) {
  return user?._ === 'user' && !!user.pFlags.bot && !!user.pFlags.bot_can_edit;
}
