import type {User} from '@layer';
import type {LangPackKey} from '@lib/langPack';

const BOT_STATUS_BY_SUFFIX: [suffix: string, key: LangPackKey][] = [
  ['app', 'BotStatus.App'],
  ['agent', 'BotStatus.Agent'],
  ['ai', 'BotStatus.Ai'],
  ['game', 'BotStatus.Game'],
  ['gay', 'BotStatus.Gay']
];

// A bot is labelled by the ending of its first active editable username, so one with a Premium username
// ("…ai") listed first reads "ai" instead of "bot" (tdesktop's BotStatusText).
export default function getBotStatusLangKey(user: User.user): LangPackKey {
  const username = user.usernames ?
    user.usernames.find((username) => username.pFlags.active && username.pFlags.editable)?.username :
    user.username;
  const lowerCased = username?.toLowerCase();
  if(lowerCased) {
    for(const [suffix, key] of BOT_STATUS_BY_SUFFIX) {
      if(lowerCased.endsWith(suffix)) {
        return key;
      }
    }
  }

  return 'Bot';
}
