import anchorCallback from '@helpers/dom/anchorCallback';
import type {BotUsernameError} from '@appManagers/utils/users/getBotUsernameError';
import {i18n, I18n, LangPackKey} from '@lib/langPack';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export const FREE_BOT_USERNAME_ENDING = 'bot';
export const BOT_USERNAME_MIN_LENGTH = 5;
export const BOT_USERNAME_MAX_LENGTH = 32;
export const BOT_ADDITIONAL_USERNAMES_LIMIT = 2;

// the endings other than 'bot' a bot's username may have with Premium (app config `bot_allowed_suffixes`)
export function getPremiumBotUsernameEndings(appConfig: MTAppConfig | undefined) {
  const endings = new Set<string>();
  for(const ending of appConfig?.bot_allowed_suffixes || []) {
    const lowerCased = ('' + ending).toLowerCase();
    if(lowerCased && lowerCased !== FREE_BOT_USERNAME_ENDING) {
      endings.add(lowerCased);
    }
  }

  return [...endings];
}

// the longest ending the username has after at least one character of its own (Telegram for iOS)
export function findBotUsernameEnding(username: string, endings: string[]): string | undefined {
  const lowerCased = username.toLowerCase();
  let found: string | undefined;
  for(const ending of endings) {
    if(
      lowerCased.length > ending.length &&
      lowerCased.endsWith(ending) &&
      (!found || ending.length > found.length)
    ) {
      found = ending;
    }
  }

  return found;
}

// "'agent', 'ai', 'app' or 'game'"; the ending that only names a bot's status is accepted but never advertised
// (Telegram for Android)
export function formatBotUsernameEndings(endings: string[]) {
  const quoted = endings
  .filter((ending) => ending !== 'gay')
  .sort()
  .map((ending) => `'${ending}'`);

  return quoted.reduce((result, ending, index) => {
    if(!index) return ending;
    const key: LangPackKey = index === quoted.length - 1 ? 'BotUsername.EndingsOr' : 'BotUsername.EndingsComma';
    return I18n.format(key, true, [result, ending]);
  }, '');
}

function premiumAnchor() {
  return anchorCallback(() => hotReloadGuard.showPremiumPopup());
}

export function wrapBotUsernameHint(premiumEndings: string[]) {
  return premiumEndings.length ?
    i18n('BotUsername.Endings', [formatBotUsernameEndings(premiumEndings), premiumAnchor()]) :
    i18n('CreateBot.Username.Caption');
}

// `endings`: what the username may end in here — a new bot's 'bot' and the Premium ones, an added username the Premium ones
export function wrapBotUsernameError(error: BotUsernameError, options: {
  username: string,
  endings: string[],
  premiumEndings: string[],
  additionalUsernamesLimit?: number
}): HTMLElement {
  switch(error) {
    case 'taken':
      return i18n('CreateBot.Username.Taken');
    case 'invalid':
      return i18n('CreateBot.Username.Invalid');
    case 'premiumRequired': {
      const ending = findBotUsernameEnding(options.username, options.premiumEndings);
      return ending ?
        i18n('BotUsername.PremiumRequired', [ending, premiumAnchor()]) :
        i18n('BotUsername.PremiumRequiredGeneric', [premiumAnchor()]);
    }
    case 'suffixMissing':
      return options.endings.length ?
        i18n('BotUsername.SuffixMissing', [formatBotUsernameEndings(options.endings)]) :
        i18n('CreateBot.Username.Invalid');
    case 'ownerLimit': {
      const limit = options.additionalUsernamesLimit ?? BOT_ADDITIONAL_USERNAMES_LIMIT;
      return i18n('BotUsername.OwnerLimit', [limit, formatBotUsernameEndings(options.premiumEndings)]);
    }
    case 'botLimit':
      return i18n('BotUsername.BotLimit');
  }
}
