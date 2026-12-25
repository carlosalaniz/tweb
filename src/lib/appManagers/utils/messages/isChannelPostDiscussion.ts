import type {Message} from '@layer';

/** A thread whose root is a channel's post in its discussion group: the post's comments, not a thread of the group's. */
export default function isChannelPostDiscussion(root: Message.message | undefined) {
  return !!(root?.fwd_from?.channel_post && root.fwd_from.saved_from_msg_id);
}
