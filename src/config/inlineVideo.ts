import {isFlagOn} from '@config/modes';
import {IS_MOBILE} from '@environment/userAgent';

const CHAT_INLINE_VIDEO_ENABLED = isFlagOn('inlineVideo');
// On phones the first tap would show controls instead of opening the viewer.
const NEWS_INLINE_VIDEO_ENABLED = !IS_MOBILE || CHAT_INLINE_VIDEO_ENABLED;

export function isInlineVideoEnabled(news: boolean) {
  return news ? NEWS_INLINE_VIDEO_ENABLED : CHAT_INLINE_VIDEO_ENABLED;
}
