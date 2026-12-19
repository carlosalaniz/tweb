import type {Chat} from '@layer';
import isPeerRestricted from '@appManagers/utils/peers/isPeerRestricted';
import {isAccountSensitiveBlocked} from '@stores/contentSettings';

export const isNewsSensitiveBlocked = isAccountSensitiveBlocked;

export default function isNewsChannelRestricted(chat: Chat) {
  if(chat?._ === 'channelForbidden') return true;
  return isPeerRestricted(chat, !isNewsSensitiveBlocked());
}
