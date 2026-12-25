/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyPhoto} from '@appManagers/appPhotosManager';

export type FeedMediaKind = 'photo' | 'video' | 'gif' | 'voice' | 'round' | 'document';

/** The kind `open_media` names a media by, as iOS's `EngineFeedMediaKind`: a sticker is none. */
export default function getFeedMediaKind(media: MyPhoto | MyDocument): FeedMediaKind | undefined {
  if(media?._ === 'photo') return 'photo';
  if(media?._ !== 'document' || media.sticker) return;
  switch(media.type) {
    case 'voice':
    case 'round':
    case 'gif':
    case 'video':
      return media.type;
    default:
      return 'document';
  }
}
