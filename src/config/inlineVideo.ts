import {isFlagOn} from '@config/modes';
import {IS_MOBILE} from '@environment/userAgent';

// On phones the first tap would show controls instead of opening the viewer.
export const INLINE_VIDEO_DEFAULT = !IS_MOBILE;
export const INLINE_VIDEO_ENABLED = isFlagOn('toggleInlineVideo') ? !INLINE_VIDEO_DEFAULT : INLINE_VIDEO_DEFAULT;
