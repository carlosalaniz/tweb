import type {Chat} from '@layer';

/** How a forum shows its topics to everyone, as its admins set it: the server keeps `forum_sidebar` with `forum_tabs` */
export type ForumLayout = 'tabs' | 'list' | 'sidebar';

export default function getForumLayout(chat: Chat): ForumLayout {
  const pFlags = chat?._ === 'channel' ? chat.pFlags : undefined;
  return pFlags?.forum_sidebar ? 'sidebar' : (pFlags?.forum_tabs ? 'tabs' : 'list');
}
