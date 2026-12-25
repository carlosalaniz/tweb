export type BotUsernameError = 'taken' | 'invalid' | 'premiumRequired' | 'suffixMissing' | 'ownerLimit' | 'botLimit';

export default function getBotUsernameError(error: ApiError): BotUsernameError | undefined {
  switch(error?.type) {
    case 'USERNAME_OCCUPIED':
    case 'USERNAME_PURCHASE_AVAILABLE':
      return 'taken';
    case 'USERNAME_INVALID':
      return 'invalid';
    case 'PREMIUM_ACCOUNT_REQUIRED':
      return 'premiumRequired';
    // the creation check answers USERNAME_SUFFIX_MISSING (Telegram for iOS), the additional one its own
    case 'USERNAME_SUFFIX_MISSING':
    case 'ADDITIONAL_USERNAME_SUFFIX_MISSING':
      return 'suffixMissing';
    case 'OWNER_USERNAMES_LIMIT_EXCEEDED':
      return 'ownerLimit';
    case 'BOT_USERNAMES_LIMIT_EXCEEDED':
      return 'botLimit';
  }
}
