import {StoryItem, MediaArea} from '@layer';

export default function getStoryRepostInfo(story: StoryItem.storyItem) {
  const fwdFrom = story.fwd_from;
  if(fwdFrom) {
    return {fwdFrom, mediaAreaChannelPost: undefined};
  }

  const mediaAreaChannelPost = (story.media_areas || []).find((mediaArea): mediaArea is MediaArea.mediaAreaChannelPost => mediaArea._ === 'mediaAreaChannelPost');
  if(!mediaAreaChannelPost) {
    return;
  }

  return {fwdFrom: undefined, mediaAreaChannelPost};
}
