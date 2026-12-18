import {AppNotificationsManager} from '@appManagers/appNotificationsManager';
import AppStoriesManager from '@appManagers/appStoriesManager';
import pause from '@helpers/schedulers/pause';
import {PeerNotifySettings} from '@layer';
import '@helpers/peerIdPolyfill';
import {makeTopPeersManager} from '@/tests/helpers/contactsManager';
import deferred from '@/tests/helpers/deferred';

const userPeerId = (100 as UserId).toPeerId(false);
const channelPeerId = (300 as ChatId).toPeerId(true);

function createManager(options: {
  peer?: {[peerId: PeerId]: Partial<PeerNotifySettings>},
  users?: Partial<PeerNotifySettings>,
  community?: Partial<PeerNotifySettings>,
  topPeerIds?: PeerId[],
  topPeersError?: boolean
}) {
  const manager = new AppNotificationsManager();
  const getTopPeers = vi.fn(() => options.topPeersError ?
    Promise.reject(new Error('FLOOD')) :
    Promise.resolve((options.topPeerIds || []).map((id, index) => ({id, rating: 100 - index}))));
  const updateNotifySettings = vi.fn();
  const generateLocalNotifySettingsUpdate = vi.fn();
  Object.assign(manager as any, {
    appPeersManager: {
      getInputPeerById: (peerId: PeerId) => ({_: 'inputPeerMock', peerId}),
      getPeerId: (inputPeer: any) => inputPeer.peerId
    },
    appChatsManager: {
      getChat: () => ({_: 'channel', linked_community_id: options.community ? 200 : undefined}),
      getChannelInput: (channel_id: ChatId) => ({_: 'inputChannel', channel_id, access_hash: '1'})
    },
    appUsersManager: {getTopPeers},
    appMessagesIdsManager: {generateMessageId: (serverId: number) => serverId},
    updateNotifySettings,
    generateLocalNotifySettingsUpdate
  });

  const notifyPeer: {[peerId: PeerId]: PeerNotifySettings} = {};
  for(const peerId of [userPeerId, channelPeerId]) {
    notifyPeer[peerId] = {_: 'peerNotifySettings', ...options.peer?.[peerId]};
  }

  Object.assign((manager as any).peerSettings, {
    notifyPeer,
    notifyForumTopic: {[channelPeerId + '_' + 7]: {_: 'peerNotifySettings', silent: true, mute_until: 0}},
    notifyCommunity: options.community ? {200: {_: 'peerNotifySettings', ...options.community}} : {},
    notifyUsers: {_: 'peerNotifySettings', mute_until: 0, show_previews: true, ...options.users},
    notifyBroadcasts: {_: 'peerNotifySettings', stories_muted: false}
  });

  return {manager, getTopPeers, updateNotifySettings, generateLocalNotifySettingsUpdate};
}

function pendingCommunity(manager: AppNotificationsManager) {
  const communitySettings = deferred<PeerNotifySettings>();
  (manager as any).peerSettings.notifyCommunity[200] = communitySettings.promise;
  return communitySettings;
}

function failedCommunity(manager: AppNotificationsManager) {
  const failed = Promise.reject(new Error('FLOOD'));
  failed.catch(() => {});
  (manager as any).peerSettings.notifyCommunity[200] = failed;
}

function createStories(lookups: {isPeerStoriesMuted: () => Promise<boolean>, isPeerStoriesSenderHidden: () => Promise<boolean>}) {
  const routeNotification = vi.fn();
  const cache = {maxReadId: 0};
  const manager = new AppStoriesManager();
  Object.assign(manager as any, {
    appPeersManager: {peerId: 1},
    apiUpdatesManager: {waitForSync: async() => {}},
    appNotificationsManager: {...lookups, routeNotification},
    getPeerStoriesCache: () => cache
  });
  const notify = (id: number) => (manager as any).notifyAboutStory(channelPeerId, {_: 'storyItem', id, pFlags: {}}, 0);
  return {cache, routeNotification, notify};
}

describe('stories notifications mute', () => {
  test('the peer\'s own choice wins over the global one and the top peers', async() => {
    const {manager} = createManager({
      peer: {[userPeerId]: {stories_muted: false}, [channelPeerId]: {stories_muted: true}},
      users: {stories_muted: true},
      topPeerIds: [channelPeerId]
    });

    expect(await manager.isPeerStoriesMuted(userPeerId)).toBe(false);
    expect(await manager.isPeerStoriesMuted(channelPeerId)).toBe(true);
  });

  test('the private chats setting applies to every peer, channels included', async() => {
    const {manager, getTopPeers} = createManager({users: {stories_muted: false}});

    expect(await manager.isPeerStoriesMuted(userPeerId)).toBe(false);
    expect(await manager.isPeerStoriesMuted(channelPeerId)).toBe(false);
    expect(getTopPeers).not.toHaveBeenCalled();

    const {manager: allMuted} = createManager({users: {stories_muted: true}});
    expect(await allMuted.isPeerStoriesMuted(channelPeerId)).toBe(true);
  });

  test('with nothing set only the top 5 correspondents notify', async() => {
    const others = [1, 2, 3, 4].map((id) => (id as UserId).toPeerId(false));
    const {manager} = createManager({topPeerIds: [...others, userPeerId]});
    expect(await manager.isPeerStoriesMuted(userPeerId)).toBe(false);
    expect(await manager.isPeerStoriesMuted(channelPeerId)).toBe(true);

    const {manager: sixth} = createManager({topPeerIds: [...others, (5 as UserId).toPeerId(false), userPeerId]});
    expect(await sixth.isPeerStoriesMuted(userPeerId)).toBe(true);

    const {manager: failed} = createManager({topPeersError: true});
    expect(await failed.isPeerStoriesMuted(userPeerId)).toBe(true);
  });

  test('a channel in a Community inherits its choice before the global one', async() => {
    const {manager} = createManager({community: {stories_muted: true}, users: {stories_muted: false}});

    expect(await manager.isPeerStoriesMuted(channelPeerId)).toBe(true);
  });

  test('the sender is hidden by the peer\'s own choice, then its Community\'s, then the private chats one', async() => {
    const {manager} = createManager({
      peer: {[userPeerId]: {stories_hide_sender: false}},
      community: {stories_hide_sender: true},
      users: {stories_hide_sender: true}
    });
    expect(await manager.isPeerStoriesSenderHidden(userPeerId)).toBe(false);
    expect(await manager.isPeerStoriesSenderHidden(channelPeerId)).toBe(true);

    const {manager: shownInCommunity} = createManager({community: {stories_hide_sender: false}, users: {stories_hide_sender: true}});
    expect(await shownInCommunity.isPeerStoriesSenderHidden(channelPeerId)).toBe(false);
    expect(await shownInCommunity.isPeerStoriesSenderHidden(userPeerId)).toBe(true);

    const {manager: unset} = createManager({});
    expect(await unset.isPeerStoriesSenderHidden(userPeerId)).toBe(false);
  });

  test('a Community\'s settings still being asked for are waited for, not taken as unset', async() => {
    const {manager} = createManager({community: {}, users: {stories_muted: false, stories_hide_sender: false}});
    (manager as any).peerSettings.notifyCommunity[200] = Promise.resolve({
      _: 'peerNotifySettings',
      stories_muted: true,
      stories_hide_sender: true
    });

    expect(await manager.isPeerStoriesSenderHidden(channelPeerId)).toBe(true);
    expect(await manager.isPeerStoriesMuted(channelPeerId)).toBe(true);
  });

  test('a Community\'s settings never asked for are asked for, not taken as unset', async() => {
    const {manager} = createManager({community: {}, users: {stories_muted: false, stories_hide_sender: false}});
    delete (manager as any).peerSettings.notifyCommunity[200];
    const invokeApi = vi.fn(async() => ({_: 'peerNotifySettings', stories_hide_sender: true}));
    Object.assign(manager as any, {
      apiManager: {invokeApi},
      checkMuteUntilThrottled: () => {},
      invokeAfterReset: async(callback: () => Promise<any>) => ({result: await callback(), askedAt: Date.now()})
    });

    expect(await manager.isPeerStoriesSenderHidden(channelPeerId)).toBe(true);
    expect(invokeApi).toHaveBeenCalledWith('account.getNotifySettings', {
      peer: {_: 'inputNotifyCommunity', community: expect.objectContaining({channel_id: 200})}
    });
  });

  test('a Community that cannot be asked about still gives the settings kept for it', async() => {
    const {manager} = createManager({
      community: {stories_muted: true, stories_hide_sender: true},
      users: {stories_muted: false, stories_hide_sender: false}
    });
    (manager as any).appChatsManager.getChannelInput = () => ({_: 'inputChannelEmpty'});

    expect(await manager.isPeerStoriesMuted(channelPeerId)).toBe(true);
    expect(await manager.isPeerStoriesSenderHidden(channelPeerId)).toBe(true);
  });

  test('a Community that cannot be asked about, with nothing kept for it, hides the sender and leaves the mute as set', async() => {
    const {manager} = createManager({community: {}, users: {stories_muted: false, stories_hide_sender: false}});
    const {peerSettings: settings, appChatsManager} = manager as any;
    delete settings.notifyCommunity[200];
    appChatsManager.getChannelInput = () => ({_: 'inputChannelEmpty'});

    expect(await manager.isPeerStoriesMuted(channelPeerId)).toBe(false);
    expect(await manager.isPeerStoriesSenderHidden(channelPeerId)).toBe(true);
    settings.notifyPeer[channelPeerId] = {_: 'peerNotifySettings', stories_hide_sender: false};
    expect(await manager.isPeerStoriesSenderHidden(channelPeerId), 'the chat\'s own choice').toBe(false);
    expect(await manager.isPeerStoriesSenderHidden(userPeerId), 'a chat of no Community').toBe(false);
  });

  test('the private chats setting saved while a Community\'s are asked for counts', async() => {
    const {manager} = createManager({community: {}, users: {stories_hide_sender: false}});
    const communitySettings = pendingCommunity(manager);
    const {peerSettings: settings} = manager as any;

    const hidden = manager.isPeerStoriesSenderHidden(channelPeerId);
    await Promise.resolve();
    settings.notifyUsers = {_: 'peerNotifySettings', stories_hide_sender: true};
    communitySettings.resolve({_: 'peerNotifySettings'});

    expect(await hidden).toBe(true);
  });

  test('the chat\'s own choice saved while its Community\'s settings are asked for wins, even if those fail', async() => {
    for(const fail of [false, true]) {
      const {manager} = createManager({
        peer: {[channelPeerId]: {stories_muted: false}},
        community: {},
        users: {stories_hide_sender: false}
      });
      const communitySettings = pendingCommunity(manager);
      const {peerSettings: settings} = manager as any;

      const hidden = manager.isPeerStoriesSenderHidden(channelPeerId);
      await Promise.resolve();
      settings.notifyPeer[channelPeerId] = {_: 'peerNotifySettings', stories_muted: false, stories_hide_sender: true};
      if(fail) communitySettings.reject(new Error('FLOOD'));
      else communitySettings.resolve({_: 'peerNotifySettings', stories_hide_sender: false});

      expect(await hidden, fail ? 'the request failed' : 'the Community shows the sender').toBe(true);
    }
  });

  test('a Community\'s settings that fail leave a chat without its own choice unanswered', async() => {
    const {manager} = createManager({community: {}, users: {stories_hide_sender: false}});
    failedCommunity(manager);

    await expect(manager.isPeerStoriesSenderHidden(channelPeerId)).rejects.toThrow('FLOOD');
  });

  test('the chat\'s own choice cleared while the private chats settings are asked for leaves its Community\'s', async() => {
    const {manager} = createManager({
      peer: {[channelPeerId]: {stories_hide_sender: false}},
      community: {stories_hide_sender: true}
    });
    const usersSettings = deferred<PeerNotifySettings>();
    const {peerSettings: settings} = manager as any;
    settings.notifyUsers = usersSettings.promise;

    const hidden = manager.isPeerStoriesSenderHidden(channelPeerId);
    settings.notifyPeer[channelPeerId] = {_: 'peerNotifySettings'};
    settings.notifyUsers = {_: 'peerNotifySettings', stories_hide_sender: false};
    usersSettings.resolve(settings.notifyUsers);

    expect(await hidden).toBe(true);
  });

  test('the chat\'s own choice does not wait for its Community\'s settings', async() => {
    const {manager} = createManager({
      peer: {[channelPeerId]: {stories_muted: false, stories_hide_sender: true}},
      community: {}
    });
    failedCommunity(manager);

    expect(await manager.isPeerStoriesMuted(channelPeerId)).toBe(false);
    expect(await manager.isPeerStoriesSenderHidden(channelPeerId)).toBe(true);
  });

  test('a Community\'s settings saved while the chat\'s own are asked for count', async() => {
    const {manager} = createManager({community: {}, users: {stories_muted: false, stories_hide_sender: false}});
    const peerSettings = deferred<PeerNotifySettings>();
    const {peerSettings: settings} = manager as any;
    settings.notifyPeer[channelPeerId] = peerSettings.promise;

    const muted = manager.isPeerStoriesMuted(channelPeerId);
    const hidden = manager.isPeerStoriesSenderHidden(channelPeerId);
    settings.notifyCommunity[200] = {_: 'peerNotifySettings', stories_muted: true, stories_hide_sender: true};
    peerSettings.resolve({_: 'peerNotifySettings'});

    expect(await muted).toBe(true);
    expect(await hidden).toBe(true);
  });

  test('toggling sends the peer\'s own settings with an explicit choice', async() => {
    const {manager, updateNotifySettings, generateLocalNotifySettingsUpdate} = createManager({
      peer: {[userPeerId]: {mute_until: 0, show_previews: false}},
      users: {mute_until: 2147483647, silent: true}
    });

    await manager.toggleStoriesMute(userPeerId, false);
    expect(updateNotifySettings.mock.calls[0][1]).toEqual({
      _: 'inputPeerNotifySettings',
      mute_until: 0,
      show_previews: false,
      stories_muted: false
    });

    await manager.toggleStoriesMute(userPeerId, true);
    expect(updateNotifySettings.mock.calls[1][1].stories_muted).toBe(true);

    await manager.toggleStoriesMute(userPeerId, undefined, true);
    expect(generateLocalNotifySettingsUpdate.mock.calls[0][1]).not.toHaveProperty('stories_muted');
  });

  test('muting a chat, a topic or a Community keeps the rest of its own settings', async() => {
    const {manager, updateNotifySettings} = createManager({
      peer: {[userPeerId]: {mute_until: 0, show_previews: false, stories_muted: true}},
      community: {mute_until: 0, stories_hide_sender: true},
      users: {mute_until: 0, silent: true, stories_muted: false}
    });

    await manager.editNotifySettings({_: 'inputNotifyPeer', peer: {_: 'inputPeerMock', peerId: userPeerId} as any}, {mute_until: 2147483647});
    expect(updateNotifySettings.mock.calls[0][1]).toEqual({
      _: 'inputPeerNotifySettings',
      mute_until: 2147483647,
      show_previews: false,
      stories_muted: true
    });

    await manager.editNotifySettings({
      _: 'inputNotifyForumTopic',
      peer: {_: 'inputPeerMock', peerId: channelPeerId} as any,
      top_msg_id: 7
    }, {mute_until: 2147483647});
    expect(updateNotifySettings.mock.calls[1][1]).toEqual({
      _: 'inputPeerNotifySettings',
      silent: true,
      mute_until: 2147483647
    });

    await manager.editNotifySettings({_: 'inputNotifyCommunity', community: {_: 'inputChannel', channel_id: 200} as any}, {mute_until: 100});
    expect(updateNotifySettings.mock.calls[2][1]).toEqual({
      _: 'inputPeerNotifySettings',
      mute_until: 100,
      stories_hide_sender: true
    });
  });

  test('the chat\'s sounds travel along as this client\'s ones', async() => {
    const otherSound = {_: 'notificationSoundNone'} as const;
    const storiesOtherSound = {_: 'notificationSoundDefault'} as const;
    const {manager, updateNotifySettings} = createManager({
      peer: {[userPeerId]: {
        ios_sound: {_: 'notificationSoundDefault'},
        other_sound: otherSound,
        stories_other_sound: storiesOtherSound
      }}
    });

    await manager.editNotifySettings({_: 'inputNotifyPeer', peer: {_: 'inputPeerMock', peerId: userPeerId} as any}, {mute_until: 0});
    expect(updateNotifySettings.mock.calls[0][1]).toMatchObject({sound: otherSound, stories_sound: storiesOtherSound});
  });
});

describe('a new story\'s notification', () => {
  test('is not shown for a story seen while its settings were asked for', async() => {
    const hideSender = deferred<boolean>();
    const {cache, routeNotification, notify} = createStories({
      isPeerStoriesMuted: async() => false,
      isPeerStoriesSenderHidden: () => hideSender.promise
    });

    const seen = notify(5);
    await pause(0);
    cache.maxReadId = 5;
    const unseen = notify(6);
    hideSender.resolve(true);
    await Promise.all([seen, unseen]);

    expect(routeNotification).toHaveBeenCalledOnce();
    expect(routeNotification).toHaveBeenCalledWith(channelPeerId, {story: {peerId: channelPeerId, storyId: 6, hideSender: true}}, undefined);
  });
});

describe('a new story\'s notification, its lookups', () => {
  test('takes the sender\'s privacy after the mute answer, and asks nothing for a story seen during the sync', async() => {
    const muted = deferred<boolean>();
    const isPeerStoriesMuted = vi.fn(() => muted.promise);
    let hideSender = false;
    const {cache, routeNotification, notify} = createStories({isPeerStoriesMuted, isPeerStoriesSenderHidden: async() => hideSender});

    const notified = notify(6);
    await pause(0);
    hideSender = true;
    muted.resolve(false);
    await notified;
    expect(routeNotification).toHaveBeenCalledWith(channelPeerId, {story: {peerId: channelPeerId, storyId: 6, hideSender: true}}, undefined);

    cache.maxReadId = 7;
    await notify(7);
    expect(isPeerStoriesMuted).toHaveBeenCalledOnce();
    expect(routeNotification).toHaveBeenCalledOnce();
  });
});

describe('top peers', () => {
  test('a failed request answers an empty list and is asked again instead of staying cached', async() => {
    const {manager, invokeApi} = makeTopPeersManager();
    invokeApi
    .mockRejectedValueOnce(new Error('FLOOD_WAIT_X'))
    .mockResolvedValueOnce({_: 'contacts.topPeersDisabled'});

    await expect(manager.getTopPeers('correspondents')).resolves.toEqual([]);
    await expect(manager.getTopPeers('correspondents')).resolves.toEqual([]);
    expect(invokeApi).toHaveBeenCalledTimes(2);
  });

  const createFloodedManager = (topPeersCache: any) => {
    const {manager, invokeApi} = makeTopPeersManager(topPeersCache);
    invokeApi
    .mockRejectedValueOnce({code: 420, type: 'FLOOD_WAIT_60'})
    .mockResolvedValueOnce({_: 'contacts.topPeersDisabled'});

    return {manager, invokeApi};
  };

  test('told to wait, it asks nothing again until the wait is over', async() => {
    const now = Date.now();
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const {manager, invokeApi} = createFloodedManager({});

      await expect(manager.getTopPeers('correspondents')).resolves.toEqual([]);
      await expect(manager.getTopPeers('correspondents')).resolves.toEqual([]);
      expect(invokeApi).toHaveBeenCalledTimes(1);
      expect(invokeApi.mock.calls[0][2]).toMatchObject({floodMaxTimeout: 0});

      dateNow.mockReturnValue(now + 61e3);
      await expect(manager.getTopPeers('correspondents')).resolves.toEqual([]);
      expect(invokeApi).toHaveBeenCalledTimes(2);
    } finally {
      dateNow.mockRestore();
    }
  });

  test('while it waits, the list from before is served and not kept', async() => {
    const now = Date.now();
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const stale = [{id: userPeerId, rating: 1}];
      const {manager, invokeApi} = createFloodedManager({
        correspondents: {peers: stale, cachedTime: now - 2 * 86400e3}
      });

      await expect(manager.getTopPeers('correspondents')).resolves.toEqual(stale);
      await expect(manager.getTopPeers('correspondents')).resolves.toEqual(stale);
      expect(invokeApi).toHaveBeenCalledTimes(1);

      dateNow.mockReturnValue(now + 61e3);
      await expect(manager.getTopPeers('correspondents')).resolves.toEqual([]);
      expect(invokeApi).toHaveBeenCalledTimes(2);
    } finally {
      dateNow.mockRestore();
    }
  });
});
