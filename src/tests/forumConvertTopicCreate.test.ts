// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from './api/harness';

describe('forum conversion: a topic-create update applies the new topic locally', () => {
  const getClient = useOfflineTestClient();

  function makeMegagroup(channelId: number, title: string, forum: boolean) {
    getClient().managers.appChatsManager.saveApiChats([{
      _: 'channel',
      id: channelId,
      access_hash: '0',
      title,
      date: 0,
      version: 0,
      photo: {_: 'chatPhotoEmpty'},
      pFlags: forum ? {megagroup: true, forum: true} : {megagroup: true}
    } as any]);
  }

  function injectRootDialog(peerId: number, channelId: number) {
    const idsManager: any = getClient().managers.appMessagesIdsManager;
    const apiUpdates: any = getClient().managers.apiUpdatesManager;
    apiUpdates.channelStates ??= {};
    apiUpdates.channelStates[channelId] ??= {pts: 1, pendingPtsUpdates: [], syncPending: null, syncLoading: null};

    const topMid = idsManager.generateMessageId(2, channelId);
    (getClient().managers.dialogsStorage as any).dialogs[peerId] = {
      _: 'dialog',
      peer: {_: 'peerChannel', channel_id: channelId},
      peerId,
      top_message: topMid,
      read_inbox_max_id: topMid,
      read_outbox_max_id: topMid,
      unread_count: 0,
      unread_mentions_count: 0,
      unread_reactions_count: 0,
      notify_settings: {_: 'peerNotifySettings'},
      pts: 1,
      index_0: 0,
      folder_id: 0,
      pFlags: {}
    };
  }

  function fireTopicCreate(channelId: number, topicServerId: number, title: string) {
    const idsManager: any = getClient().managers.appMessagesIdsManager;
    getClient().managers.apiUpdatesManager.processLocalUpdate({
      _: 'updateNewChannelMessage',
      message: {
        _: 'messageService',
        id: topicServerId,
        peer_id: {_: 'peerChannel', channel_id: channelId},
        date: 1700000000,
        action: {
          _: 'messageActionTopicCreate',
          title,
          icon_color: 0x6FB9F0
        },
        pFlags: {}
      }
    } as any);
    return idsManager.generateMessageId(topicServerId, channelId);
  }

  test('control: chat already known as a forum -> topic is applied locally', () => {
    const channelId = 990000101;
    const peerId = -channelId;
    makeMegagroup(channelId, 'Forum control', true);
    injectRootDialog(peerId, channelId);

    const encodedTopicId = fireTopicCreate(channelId, 41, 'Control Topic');

    const topic = getClient().managers.dialogsStorage.getForumTopic(peerId as PeerId, encodedTopicId);
    expect(topic).toBeDefined();
    expect((topic as any)?.title).toBe('Control Topic');
  });

  test('bug: topic-create arriving while the forum flag is still stale-false is still applied', () => {
    const channelId = 990000102;
    const peerId = -channelId;
    makeMegagroup(channelId, 'Just converted', false);
    injectRootDialog(peerId, channelId);

    expect(getClient().managers.appChatsManager.isForum(channelId as ChatId)).toBe(false);

    const encodedTopicId = fireTopicCreate(channelId, 42, 'Converted Topic');

    const topic = getClient().managers.dialogsStorage.getForumTopic(peerId as PeerId, encodedTopicId);
    expect(topic).toBeDefined();
    expect((topic as any)?.title).toBe('Converted Topic');
  });
});
