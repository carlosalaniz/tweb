import deepEqual from '@helpers/object/deepEqual';
import {DraftMessage} from '@layer';
import repliesAreEqual from '@appManagers/utils/messages/repliesAreEqual';

// * the chat's AI style rides on its drafts but is not what they hold: another device changing it changes no draft
export default function draftsAreEqual(draft1?: DraftMessage, draft2?: DraftMessage) {
  if(!draft1 || !draft2) {
    return draft1 === draft2;
  }

  const replyTo1 = (draft1 as DraftMessage.draftMessage).reply_to;
  const replyTo2 = (draft2 as DraftMessage.draftMessage).reply_to;
  return deepEqual(draft1 as DraftMessage.draftMessage, draft2 as DraftMessage.draftMessage, ['date', 'reply_to', 'ai_style']) &&
    (replyTo1 && replyTo2 ? repliesAreEqual(replyTo1, replyTo2) : replyTo1 === replyTo2);
}
