import {createDialogsStorage} from '@/tests/helpers/dialogsStorage';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {ForumTopic as MTForumTopic, Message} from '@layer';

describe('the topics of a dialogs answer or a difference', () => {
  const {channelId, peerId, idsManager, mid} = makeChannelIds();
  const peer = {_: 'peerChannel', channel_id: channelId} as const;
  const deleted = (id = 3): MTForumTopic.forumTopicDeleted => ({_: 'forumTopicDeleted', id});
  // a message of the answer, saved: its ids are the client's
  const inTopic = (id: number) => ({
    _: 'message',
    id: mid(id),
    peerId,
    reply_to: {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_top_id: mid(3)},
    pFlags: {}
  }) as any as Message.message;

  function setup(options: {isForum?: boolean, loaded?: boolean} = {}) {
    const applyForumTopicEdit = vi.fn();
    const deleteKeptOfMessages = vi.fn();
    const storage = createDialogsStorage({
      appPeersManager: {isForum: (_peerId: PeerId) => options.isForum ?? true},
      // the stubs are merged by spreading, which a class's methods do not survive
      appMessagesIdsManager: {generateMessageId: idsManager.generateMessageId.bind(idsManager)},
      appMessagesManager: {
        applyForumTopicEdit,
        deleteKeptOfMessages
      }
    });
    const dropDialogWithEvent = vi.spyOn(storage, 'dropDialogWithEvent').mockImplementation((_peerId, topicId) => {
      if(topicId !== undefined) storage.getForumTopicsCache(_peerId).topics.delete(topicId);
      return [];
    });
    const topic: any = {_: 'forumTopic', id: mid(3), peerId, title: 'Plans', icon_emoji_id: '11', pFlags: {}};
    if(options.loaded ?? true) {
      storage.getForumTopicsCache(peerId).topics.set(topic.id, topic);
    }

    const cache = () => storage.getForumTopicsCacheIfExists(peerId);
    return {storage, cache, topic, applyForumTopicEdit, deleteKeptOfMessages, dropDialogWithEvent};
  }

  const short = (fields: Partial<MTForumTopic.forumTopic>) => ({
    _: 'forumTopic',
    id: 3,
    peer,
    title: 'Plans',
    icon_emoji_id: '11',
    icon_color: 0,
    date: 1,
    top_message: 0,
    pFlags: {short: true},
    ...fields
  }) as MTForumTopic.forumTopic;

  test('a short topic renames, re-icons, closes and hides a topic loaded here, as its edit would', () => {
    const {storage, applyForumTopicEdit} = setup();
    storage.applyResponseTopics([short({title: 'Trips', pFlags: {short: true, closed: true}})], []);
    expect(applyForumTopicEdit).toHaveBeenCalledWith(peerId, mid(3), {title: 'Trips', closed: true});

    applyForumTopicEdit.mockClear();
    storage.applyResponseTopics([short({icon_emoji_id: undefined, pFlags: {short: true, hidden: true}})], []);
    expect(applyForumTopicEdit).toHaveBeenCalledWith(peerId, mid(3), {icon_emoji_id: 0, hidden: true});
  });

  test('a short topic as the client has it already, or one not loaded here, changes nothing', () => {
    const {storage, applyForumTopicEdit} = setup();
    storage.applyResponseTopics([short({}), short({id: 4, title: 'Elsewhere'})], []);
    expect(applyForumTopicEdit).not.toHaveBeenCalled();
  });

  test('a deleted topic of a channel difference leaves the list and is not asked for again', () => {
    const {storage, cache, deleteKeptOfMessages, dropDialogWithEvent} = setup();
    storage.applyResponseTopics([deleted()], [], channelId);

    expect(dropDialogWithEvent).toHaveBeenCalledWith(peerId, mid(3));
    expect(cache()!.deletedTopics.has(mid(3))).toBe(true);
    expect(deleteKeptOfMessages).toHaveBeenCalledWith(peerId, {topics: [mid(3)]});

    storage.applyResponseTopics([deleted()], [], channelId);
    expect(dropDialogWithEvent).toHaveBeenCalledTimes(1);
  });

  test('a deleted topic of a forum not opened yet is recorded, and what it kept goes', () => {
    const {storage, cache, deleteKeptOfMessages, dropDialogWithEvent} = setup({loaded: false});
    expect(cache()).toBeUndefined();
    storage.applyResponseTopics([deleted()], [], channelId);

    expect(dropDialogWithEvent).not.toHaveBeenCalled();
    expect(cache()!.deletedTopics.has(mid(3))).toBe(true);
    expect(deleteKeptOfMessages).toHaveBeenCalledWith(peerId, {topics: [mid(3)]});
  });

  test('a deleted topic of a dialogs answer that also holds an empty message is still found', () => {
    const {storage, dropDialogWithEvent} = setup();
    storage.applyResponseTopics([deleted()], [undefined, inTopic(10)]);
    expect(dropDialogWithEvent).toHaveBeenCalledWith(peerId, mid(3));
  });

  test('a deleted topic of a dialogs answer is found by the one forum whose messages are in it', () => {
    const {storage, cache, dropDialogWithEvent} = setup();
    storage.applyResponseTopics([deleted()], [inTopic(10), inTopic(11)]);
    expect(dropDialogWithEvent).toHaveBeenCalledWith(peerId, mid(3));
    expect(cache()!.deletedTopics.has(mid(3))).toBe(true);
  });

  test('a topic\'s edit names its topic without the forum_topic flag, so a second forum referring to it leaves it unknown', () => {
    const otherPeerId = (78 as ChatId).toPeerId(true);
    const {storage, dropDialogWithEvent, deleteKeptOfMessages} = setup();
    const edit = {
      _: 'messageService',
      mid: mid(12),
      peerId,
      action: {_: 'messageActionTopicEdit', title: 'Trips'},
      reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: mid(3)},
      pFlags: {}
    } as any as Message.messageService;
    // * a channel's local ids do not depend on the channel: the same topic id in another forum
    const otherForum = {...inTopic(10), peerId: otherPeerId} as Message.message;

    storage.applyResponseTopics([deleted()], [edit, otherForum]);
    expect(dropDialogWithEvent).not.toHaveBeenCalled();
    expect(deleteKeptOfMessages).not.toHaveBeenCalled();

    storage.applyResponseTopics([deleted()], [edit]);
    expect(dropDialogWithEvent).toHaveBeenCalledWith(peerId, mid(3));
  });

  test('several deleted topics of one forum go in one pass', () => {
    const {storage, deleteKeptOfMessages} = setup();
    storage.applyResponseTopics([deleted(3), deleted(4)], [], channelId);
    expect(deleteKeptOfMessages).toHaveBeenCalledTimes(1);
    expect(deleteKeptOfMessages).toHaveBeenCalledWith(peerId, {topics: [mid(3), mid(4)]});
  });

  test('a deleted topic no message of the answer is in, or the General one, is left alone', () => {
    const {storage, dropDialogWithEvent, deleteKeptOfMessages} = setup();
    storage.applyResponseTopics([deleted()], []);
    storage.applyResponseTopics([deleted(1)], [], channelId);
    expect(dropDialogWithEvent).not.toHaveBeenCalled();
    expect(deleteKeptOfMessages).not.toHaveBeenCalled();
  });
});
