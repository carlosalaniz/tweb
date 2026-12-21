import {describe, expect, it, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {AppProfileManager} from '@appManagers/appProfileManager';
import {AppMessagesManager, HistoryType} from '@appManagers/appMessagesManager';
import getHistoryStorageKey from '@appManagers/utils/messages/getHistoryStorageKey';
import type {MessagesMessages} from '@layer';

describe('Community profile routing', () => {
  it('reads Community full data from the shared Profile cache', () => {
    const communityId = 123 as ChatId;
    const full = {
      _: 'communityFull',
      pFlags: {},
      id: communityId,
      about: 'Community'
    } as any;
    const invokeApiSingleProcess = vi.fn(() => {
      throw new Error('A fresh request must not be used for a valid cached Full');
    });
    const manager = new AppProfileManager();
    Object.assign(manager as any, {
      chatsFull: {[communityId]: full},
      fullExpiration: {
        [communityId.toPeerId(true)]: Date.now() + 60_000
      },
      appChatsManager: {
        isCommunity: (chatId: ChatId) => chatId === communityId,
        isChannel: vi.fn(() => false)
      },
      apiManager: {invokeApiSingleProcess}
    });

    expect(manager.getChatFull(communityId)).toBe(full);
    expect(manager.getCachedFullChat(communityId)).toBe(full);
    expect(invokeApiSingleProcess).not.toHaveBeenCalled();
  });

  it('asks a basic group\'s full chat anew, not by joining the request already in flight, when told to override', async() => {
    const chatId = 321 as ChatId;
    const invokeApiSingleProcess = vi.fn(async() => ({_: 'chatFull'}));
    const manager = new AppProfileManager();
    Object.assign(manager as any, {
      chatsFull: {},
      fullExpiration: {},
      appChatsManager: {
        isCommunity: () => false,
        isChannel: () => false
      },
      appNotificationsManager: {getSettingsClock: () => 0},
      apiManager: {invokeApiSingleProcess}
    });

    await manager.getChatFull(chatId, true);

    expect(invokeApiSingleProcess).toHaveBeenCalledWith(expect.objectContaining({
      method: 'messages.getFullChat',
      options: {overwrite: true}
    }));
  });
});

describe('Community conversation previews', () => {
  function createPreviewManager() {
    const manager = Object.create(AppMessagesManager.prototype) as any;
    manager.conversationPreviewPromises = new Map();
    manager.conversationPreviewLoadQueue = {
      push: ({load}: {load: () => Promise<unknown>}): void => {
        void load();
      }
    };
    manager.getDialogOnly = vi.fn();
    manager.getMessageByPeer = vi.fn();
    manager.getHistory = vi.fn();
    return manager;
  }

  it('deduplicates preview loads and uses preview-only history', async() => {
    const manager = createPreviewManager();
    const peerId = 1 as PeerId;
    const message = {mid: 7};
    let resolveHistory!: (result: {history: number[]}) => void;
    manager.getHistory.mockReturnValue(new Promise((resolve) => {
      resolveHistory = resolve;
    }));
    manager.getMessageByPeer.mockReturnValue(message);

    const first = manager.loadConversationPreviews([peerId]);
    const second = manager.loadConversationPreviews([peerId, peerId]);
    expect(manager.getHistory).toHaveBeenCalledOnce();
    expect(manager.getHistory).toHaveBeenCalledWith({
      peerId,
      limit: 1,
      previewOnly: true
    });

    resolveHistory({history: [message.mid]});
    await expect(first).resolves.toEqual([{
      peerId,
      dialog: undefined,
      lastMessage: message
    }]);
    await expect(second).resolves.toEqual([{
      peerId,
      dialog: undefined,
      lastMessage: message
    }]);
  });

  it('does not turn a peer forbidden when a preview is inaccessible', async() => {
    const manager = Object.create(AppMessagesManager.prototype) as any;
    const error = {type: 'CHANNEL_PRIVATE'};
    manager.apiManager = {
      invokeApiSingleProcess: vi.fn(({processError}) => {
        return Promise.reject(error).catch(processError);
      })
    };
    manager.appPeersManager = {
      getInputPeerById: vi.fn(() => ({_: 'inputPeerEmpty'}))
    };
    manager.appChatsManager = {
      getChat: vi.fn()
    };
    manager.getChannelAvailableMinIdGeneration = () => 0;
    manager.saveApiResult = vi.fn();

    await expect(manager.requestHistory({
      peerId: 1 as PeerId,
      historyType: HistoryType.Chat,
      limit: 1,
      previewOnly: true
    })).rejects.toMatchObject({type: 'CHANNEL_PRIVATE'});
    expect(manager.appChatsManager.getChat).not.toHaveBeenCalled();
  });
});

describe('community message search', () => {
  test('routes through searchGlobal with a community and no folder', async() => {
    const response: MessagesMessages.messagesMessages = {
      _: 'messages.messages',
      messages: [],
      topics: [],
      chats: [],
      users: []
    };
    const invokeApiSingleProcess = vi.fn(({processResult}) => {
      return Promise.resolve(response).then(processResult);
    });
    const manager = new AppMessagesManager();
    Object.assign(manager as any, {
      apiManager: {invokeApiSingleProcess},
      appChatsManager: {
        getChannelInput: (communityId: ChatId) => ({
          _: 'inputChannel',
          channel_id: communityId,
          access_hash: `community-${communityId}`
        })
      },
      appPeersManager: {
        getInputPeerById: () => ({_: 'inputPeerEmpty'})
      },
      log: vi.fn(),
      saveApiResult: vi.fn()
    });

    await manager.requestHistory({
      communityId: 200 as ChatId,
      folderId: 0,
      historyType: HistoryType.Chat,
      inputFilter: {_: 'inputMessagesFilterEmpty'},
      limit: 20,
      query: 'needle'
    });

    expect(invokeApiSingleProcess).toHaveBeenCalledWith({
      method: 'messages.searchGlobal',
      params: expect.objectContaining({
        q: 'needle',
        folder_id: undefined,
        community: {
          _: 'inputChannel',
          channel_id: 200,
          access_hash: 'community-200'
        }
      }),
      options: {
        noErrorBox: true,
        overwrite: false
      },
      processResult: expect.any(Function),
      processError: expect.any(Function)
    });
  });

  test('skips peer restriction lookup only for peerless searches', async() => {
    const isPeerRestricted = vi.fn((peerId: PeerId) => {
      if(!peerId) {
        throw new Error('peerId is required');
      }

      return false;
    });
    const fillHistoryStorage = vi.fn().mockResolvedValue({
      _: 'messages.messages',
      messages: [],
      chats: [],
      users: []
    });
    const manager = new AppMessagesManager();
    Object.assign(manager as any, {
      appPeersManager: {isPeerRestricted},
      fillHistoryStorage
    });

    const search = (peerId?: PeerId, communityId?: ChatId) => manager.getHistory({
      peerId,
      communityId,
      historyStorage: {
        _maxId: 0,
        count: 0,
        key: 'search_0_empty_0',
        type: 'search',
        history: {
          slice: {
            getEnds: vi.fn().mockReturnValue(0)
          }
        },
        searchHistory: {
          sliceMe: vi.fn().mockReturnValue(undefined)
        }
      } as any,
      inputFilter: {_: 'inputMessagesFilterEmpty'},
      limit: 20,
      query: 'needle'
    });

    await search();
    await search(undefined, 200 as ChatId);

    expect(isPeerRestricted).not.toHaveBeenCalled();

    const peerId = 100 as PeerId;
    await search(peerId);

    expect(isPeerRestricted).toHaveBeenCalledOnce();
    expect(isPeerRestricted).toHaveBeenCalledWith(peerId);
    expect(fillHistoryStorage).toHaveBeenCalledTimes(3);
  });

  test('does not resolve chat migration for peerless community search', async() => {
    const getPeerMigratedTo = vi.fn((peerId: PeerId) => {
      if(!peerId) {
        throw new Error('peerId is required');
      }

      return peerId;
    });
    const requestHistory = vi.fn().mockResolvedValue({
      _: 'messages.messages',
      messages: [],
      chats: [],
      users: []
    });
    const manager = new AppMessagesManager();
    Object.assign(manager as any, {
      appPeersManager: {
        getPeerMigratedTo,
        isPeerRestricted: vi.fn()
      },
      middleware: {
        get: () => () => true
      },
      mergeHistoryResult: vi.fn().mockReturnValue({
        count: 0,
        isBottomEnd: true,
        isTopEnd: true,
        slice: [],
        messages: [],
        topWasMeantToLoad: 20,
        bottomWasMeantToLoad: 0,
        topLoaded: 0,
        bottomLoaded: 0
      }),
      requestHistory
    });

    const makeHistoryStorage = () => ({
      _maxId: 0,
      count: 0,
      key: 'search_inputMessagesFilterEmpty_needle_community-200',
      type: 'search',
      history: {
        slice: {
          getEnds: vi.fn().mockReturnValue(0)
        }
      },
      searchHistory: {
        sliceMe: vi.fn().mockReturnValue(undefined)
      }
    }) as any;

    const result = await manager.getHistory({
      communityId: 200 as ChatId,
      historyStorage: makeHistoryStorage(),
      inputFilter: {_: 'inputMessagesFilterEmpty'},
      limit: 20,
      query: 'needle'
    });

    expect(getPeerMigratedTo).not.toHaveBeenCalled();
    expect(requestHistory).toHaveBeenCalledWith(expect.objectContaining({
      peerId: undefined,
      communityId: 200
    }));
    expect(result).toMatchObject({
      count: 0,
      history: [],
      messages: []
    });

    const peerId = 100 as PeerId;
    await manager.getHistory({
      peerId,
      historyStorage: makeHistoryStorage(),
      inputFilter: {_: 'inputMessagesFilterEmpty'},
      limit: 20,
      query: 'needle'
    });

    expect(getPeerMigratedTo).toHaveBeenCalledOnce();
    expect(getPeerMigratedTo).toHaveBeenCalledWith(peerId);
  });

  test('separates community searches in the history storage key', () => {
    const common = {
      type: 'search' as const,
      inputFilter: {_: 'inputMessagesFilterEmpty' as const},
      query: 'needle'
    };

    expect(getHistoryStorageKey({...common, communityId: 200 as ChatId}))
    .not.toBe(getHistoryStorageKey({...common, communityId: 201 as ChatId}));
  });
});
