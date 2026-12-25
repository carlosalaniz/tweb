import type {ActiveAccountNumber} from '@lib/accounts/types';

export const NOTIFICATION_ICON_PATH = 'assets/img/logo_filled_rounded.png';
export const NOTIFICATION_BADGE_PATH = 'assets/img/logo_plain.svg'; // masked

/** A tag without an account's number is of no account in particular */
export function getNotificationTag(accountNumber: ActiveAccountNumber, tag: string) {
  return accountNumber ? accountNumber + '_' + tag : tag;
}

export function getNotificationTagAccount(tag: string) {
  return +tag.split('_')[0] || undefined;
}

export function getPushMessageKey(accountNumber: ActiveAccountNumber, peerId: PeerId | string, serverId: number | string) {
  return `${accountNumber}_${peerId}_${serverId}`;
}
