import {afterEach, beforeEach, describe, expect, it, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {Chat, CommunityPeer, User} from '@layer';
import type {Dialog} from '@appManagers/appMessagesManager';

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  getPeerTitle: vi.fn(),
  leaveCommunity: vi.fn(),
  toastNew: vi.fn()
}));

vi.mock('@components/confirmationPopup', () => ({
  default: mocks.confirm
}));

vi.mock('@components/toast', () => ({
  toastNew: mocks.toastNew
}));

vi.mock('@components/wrappers/getPeerTitle', () => ({
  default: mocks.getPeerTitle
}));

vi.mock('@lib/langPack', () => ({
  i18n: (key: string, args?: unknown[]) => ({
    key,
    args
  })
}));

import {
  CommunityLinkedChat,
  getCommunityChatSections,
  getCommunityLinkedChatKind,
  getCommunityLinkedChatOpenAction,
  shouldCloseCommunityForum
} from '@components/forumTab/communityChatsModel';
import canRemoveCommunityPeer from '@appManagers/utils/communities/canRemovePeer';
import getCommunityLinkedPeerKind from '@appManagers/utils/communities/getCommunityLinkedPeerKind';
import isCollapsedCommunity from '@appManagers/utils/communities/isCollapsedCommunity';
import getLinkedCommunityId from '@appManagers/utils/communities/getLinkedCommunityId';
import isCommunityChat from '@appManagers/utils/communities/isCommunity';
import {shouldCloseCommunityTab} from '@components/communities/useCommunityTabGuard';
import shouldOpenForumAsNavigationTab, {USE_COMMUNITY_NAVIGATION_TAB} from '@components/forumTab/communityOpenMode';
import {
  getCommunityPeerParticipantsCount,
  getCommunityPeerSubtitle
} from '@components/communities/communityPeerStatus';
import handleCommunityChatJoinError from '@components/communities/handleCommunityChatJoinError';
import leaveCommunityWithConfirmation, {canLeaveCommunity} from '@components/communities/leaveCommunity';

const linkedPeer = (options: {
  canViewHistory?: boolean,
  visible?: boolean
} = {}) => ({
  _: 'communityPeer',
  pFlags: options.canViewHistory ? {can_view_history: true} : {},
  peer: {_: 'peerChannel', channel_id: 1},
  visible: options.visible
}) as CommunityPeer;

const dialog = (
  peerId: PeerId,
  index: number,
  topMessage = 1
) => ({
  _: 'dialog',
  peerId,
  pFlags: {},
  top_message: topMessage,
  index_0: index
}) as Dialog;

const item = (
  peerId: PeerId,
  kind: CommunityLinkedChat['kind'],
  order: number,
  index = 0,
  visible = true
): CommunityLinkedChat => ({
  linked: linkedPeer({visible}),
  peerId,
  dialog: index ? dialog(peerId, index) : undefined,
  kind,
  order,
  activityDate: index
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('community chat sections', () => {
  it('allows removing peers for Community managers or peer creators', () => {
    const regularCommunity = {
      _: 'community',
      pFlags: {}
    } as any;
    const managedCommunity = {
      _: 'community',
      pFlags: {},
      admin_rights: {
        _: 'chatAdminRights',
        pFlags: {manage_linked_peers: true}
      }
    } as any;
    const regularChannel = {
      _: 'channel',
      pFlags: {}
    } as any;
    const createdChannel = {
      _: 'channel',
      pFlags: {creator: true}
    } as any;

    expect(canRemoveCommunityPeer(managedCommunity, regularChannel)).toBe(true);
    expect(canRemoveCommunityPeer(regularCommunity, createdChannel)).toBe(true);
    expect(canRemoveCommunityPeer(regularCommunity, regularChannel)).toBe(false);
    expect(canRemoveCommunityPeer(
      regularCommunity,
      {_: 'user', pFlags: {bot: true, bot_can_edit: true}} as any
    )).toBe(false);
    expect(canRemoveCommunityPeer(
      regularCommunity,
      {_: 'user', pFlags: {bot: true}} as any
    )).toBe(false);
  });

  it('uses dialog rows only for joined and viewable peers', () => {
    expect(getCommunityLinkedChatKind(
      {_: 'channel', pFlags: {}} as any,
      linkedPeer()
    )).toBe('joined');
    expect(getCommunityLinkedChatKind(
      {_: 'channel', pFlags: {}} as any,
      linkedPeer({visible: false})
    )).toBe('joined');
    expect(getCommunityLinkedChatKind(
      {_: 'channel', pFlags: {left: true}} as any,
      linkedPeer({canViewHistory: true})
    )).toBe('viewable');
    expect(getCommunityLinkedChatKind(
      {_: 'channel', pFlags: {left: true}} as any,
      linkedPeer({canViewHistory: true, visible: false})
    )).toBe('viewable');
    expect(getCommunityLinkedChatKind(
      {_: 'user', pFlags: {bot: true}} as any,
      linkedPeer(),
      dialog(1 as PeerId, 10, 0)
    )).toBe('joined');
    expect(getCommunityLinkedChatKind(
      {_: 'user', pFlags: {bot: true}} as any,
      linkedPeer(),
      dialog(1 as PeerId, 10)
    )).toBe('joined');
    expect(getCommunityLinkedChatKind(
      {_: 'user', pFlags: {bot: true}} as any,
      linkedPeer()
    )).toBe('viewable');
    expect(getCommunityLinkedChatKind(
      {_: 'user', pFlags: {bot: true}} as any,
      linkedPeer({visible: false})
    )).toBe('viewable');
    expect(getCommunityLinkedChatKind(
      {_: 'chat', pFlags: {}} as any,
      linkedPeer(),
      dialog(-1 as PeerId, 10)
    )).toBe('requestable');
    expect(getCommunityLinkedChatKind(
      {_: 'channelForbidden'} as any,
      linkedPeer({canViewHistory: true}),
      dialog(-1 as PeerId, 10)
    )).toBe('viewable');
    expect(getCommunityLinkedChatKind(
      {_: 'channel', pFlags: {left: true}, username: 'public'} as any,
      linkedPeer({visible: false})
    )).toBe('excluded');
    expect(getCommunityLinkedChatKind(
      {_: 'channel', pFlags: {left: true}, username: 'public'} as any,
      linkedPeer({visible: true})
    )).toBe('requestable');
  });

  test('classifies a hidden private left chat as hidden and a hidden public left chat as excluded', () => {
    const makeLeftChannel = (username?: string): Chat.channel => ({
      _: 'channel',
      pFlags: {left: true, megagroup: true},
      id: 100,
      access_hash: 1,
      title: 'Group',
      username,
      photo: {_: 'chatPhotoEmpty'},
      date: 1
    });
    const hiddenLink: CommunityPeer = {
      _: 'communityPeer',
      pFlags: {},
      visible: false,
      peer: {_: 'peerChannel', channel_id: 100}
    };

    expect(getCommunityLinkedPeerKind(makeLeftChannel(), hiddenLink)).toBe('hidden');
    expect(getCommunityLinkedPeerKind(makeLeftChannel('public_group'), hiddenLink)).toBe('excluded');
  });

  it('keeps private hidden peers in their own fourth section and omits excluded peers', () => {
    const hidden = item(3 as PeerId, 'hidden', 0, 0, false);
    const excluded = item(4 as PeerId, 'excluded', 1, 0, false);
    const sections = getCommunityChatSections([hidden, excluded]);

    expect(Object.keys(sections)).toEqual([
      'joined',
      'viewable',
      'requestable',
      'hidden'
    ]);
    expect(sections.hidden).toEqual([hidden]);
    expect(Object.values(sections).flat()).not.toContain(excluded);
  });

  it('never opens hidden peers and confirms joining requestable chats', () => {
    expect(getCommunityLinkedChatOpenAction({
      kind: 'hidden',
      peerType: 'channel',
      visible: false
    })).toBe('hidden');
    expect(getCommunityLinkedChatOpenAction({
      kind: 'excluded',
      peerType: 'channel',
      visible: false
    })).toBe('hidden');
    expect(getCommunityLinkedChatOpenAction({
      kind: 'requestable',
      peerType: 'user',
      visible: true
    })).toBe('open');
    expect(getCommunityLinkedChatOpenAction({
      kind: 'requestable',
      peerType: 'channel',
      visible: true
    })).toBe('join');
    expect(getCommunityLinkedChatOpenAction({
      kind: 'requestable',
      peerType: 'channelForbidden',
      visible: true
    })).toBe('join');
  });

  it('sorts every section by activity with stable server-order ties', () => {
    const joinedOlder = item(1 as PeerId, 'joined', 0, 100);
    const joinedNewer = item(2 as PeerId, 'joined', 1, 300);
    const viewableFirst = item(3 as PeerId, 'viewable', 2, 100);
    const viewableSecond = item(4 as PeerId, 'viewable', 3, 900);
    const requestableFirst = item(5 as PeerId, 'requestable', 4);
    const requestableSecond = item(6 as PeerId, 'requestable', 5);
    const hiddenOlder = item(7 as PeerId, 'hidden', 6, 100);
    const hiddenNewer = item(8 as PeerId, 'hidden', 7, 400);

    const sections = getCommunityChatSections([
      joinedOlder,
      joinedNewer,
      viewableFirst,
      viewableSecond,
      requestableFirst,
      requestableSecond,
      hiddenOlder,
      hiddenNewer
    ]);

    expect(sections.joined).toEqual([joinedNewer, joinedOlder]);
    expect(sections.viewable).toEqual([viewableSecond, viewableFirst]);
    expect(sections.requestable).toEqual([requestableFirst, requestableSecond]);
    expect(sections.hidden).toEqual([hiddenNewer, hiddenOlder]);
  });

  it('closes an open Community after authoritative membership teardown', () => {
    const community = {
      _: 'community',
      id: 123 as ChatId,
      pFlags: {},
      title: 'Community'
    } as any;
    const communityDialog = {
      _: 'communityDialog',
      communityId: 123 as ChatId
    } as any;

    expect(shouldCloseCommunityForum({
      communityId: 123 as ChatId,
      community,
      communityDialog,
      joinedCommunities: null,
      hadCommunityDialog: true
    })).toBe(false);
    expect(shouldCloseCommunityForum({
      communityId: 123 as ChatId,
      community,
      communityDialog: undefined,
      joinedCommunities: [],
      hadCommunityDialog: true
    })).toBe(true);
    expect(shouldCloseCommunityTab({
      communityId: 123 as ChatId,
      community,
      joinedCommunities: null
    })).toBe(false);
    expect(shouldCloseCommunityTab({
      communityId: 123 as ChatId,
      community,
      joinedCommunities: []
    })).toBe(true);
  });
});

describe('isCollapsedCommunity', () => {
  const COMMUNITY_ID = 101 as ChatId;
  const makeCommunity = (pFlags: Chat.community['pFlags'] = {}): Chat.community => ({
    _: 'community',
    id: COMMUNITY_ID,
    title: 'C',
    pFlags
  } as Chat.community);

  it('accepts a joined Community folded into the chat list', () => {
    expect(isCollapsedCommunity(makeCommunity({collapsed_in_dialogs: true}))).toBe(true);
  });

  it('rejects a Community that is not folded', () => {
    expect(isCollapsedCommunity(makeCommunity({}))).toBe(false);
  });

  it('rejects a folded Community the user has left', () => {
    expect(isCollapsedCommunity(makeCommunity({
      collapsed_in_dialogs: true,
      left: true
    }))).toBe(false);
  });

  it('rejects communityForbidden, channels, chats, users and nothing at all', () => {
    expect(isCollapsedCommunity({_: 'communityForbidden', id: COMMUNITY_ID} as Chat)).toBe(false);
    expect(isCollapsedCommunity({_: 'channel', id: 1, pFlags: {}} as Chat)).toBe(false);
    expect(isCollapsedCommunity({_: 'chat', id: 1, pFlags: {}} as Chat)).toBe(false);
    expect(isCollapsedCommunity({_: 'user', id: 1, pFlags: {}} as User)).toBe(false);
    expect(isCollapsedCommunity(undefined as any)).toBe(false);
  });

  it('always answers with a boolean, never the raw flag', () => {
    expect(isCollapsedCommunity(makeCommunity({collapsed_in_dialogs: true}))).toBe(true);
    expect(isCollapsedCommunity(makeCommunity({}))).toBe(false);
  });
});

describe('getLinkedCommunityId', () => {
  const COMMUNITY_ID = 101 as ChatId;

  it('reads the link off a channel', () => {
    expect(getLinkedCommunityId({
      _: 'channel',
      id: 1,
      pFlags: {},
      linked_community_id: COMMUNITY_ID
    } as any)).toBe(COMMUNITY_ID);
  });

  it('reads the link off a user', () => {
    expect(getLinkedCommunityId({
      _: 'user',
      id: 1,
      pFlags: {},
      linked_community_id: COMMUNITY_ID
    } as any)).toBe(COMMUNITY_ID);
  });

  it('returns undefined when a channel or user carries no link', () => {
    expect(getLinkedCommunityId({_: 'channel', id: 1, pFlags: {}} as Chat)).toBeUndefined();
    expect(getLinkedCommunityId({_: 'user', id: 1, pFlags: {}} as User)).toBeUndefined();
  });

  it('returns undefined for kinds that cannot carry the link', () => {
    expect(getLinkedCommunityId({_: 'chat', id: 1, pFlags: {}} as Chat)).toBeUndefined();
    expect(getLinkedCommunityId({_: 'community', id: 1, pFlags: {}} as Chat)).toBeUndefined();
    expect(getLinkedCommunityId(undefined as any)).toBeUndefined();
  });
});

describe('Community open mode', () => {
  it('enables the Community navigation tab by default', () => {
    expect(USE_COMMUNITY_NAVIGATION_TAB).toBe(true);
  });

  it('opens a Community as a navigation tab when the flag is enabled', () => {
    expect(shouldOpenForumAsNavigationTab({
      hasNavigationHistory: false,
      isCommunity: true,
      isNarrowScreen: false
    })).toBe(true);
  });

  it('keeps the floating fallback when the flag is disabled on desktop', () => {
    expect(shouldOpenForumAsNavigationTab({
      hasNavigationHistory: false,
      isCommunity: true,
      isNarrowScreen: false,
      useCommunityNavigationTab: false
    })).toBe(false);
  });

  it('uses a navigation tab on narrow screens even with the flag disabled', () => {
    expect(shouldOpenForumAsNavigationTab({
      hasNavigationHistory: false,
      isCommunity: true,
      isNarrowScreen: true,
      useCommunityNavigationTab: false
    })).toBe(true);
  });

  it('does not change an ordinary forum without navigation history', () => {
    expect(shouldOpenForumAsNavigationTab({
      hasNavigationHistory: false,
      isCommunity: false,
      isNarrowScreen: true
    })).toBe(false);
  });

  it('preserves the existing navigation stack behavior for any forum', () => {
    expect(shouldOpenForumAsNavigationTab({
      hasNavigationHistory: true,
      isCommunity: false,
      isNarrowScreen: false
    })).toBe(true);
  });

  it('keeps a forum channel floating', () => {
    const forum: Chat.channel = {
      _: 'channel',
      id: 1,
      title: 'Forum',
      pFlags: {broadcast: undefined, megagroup: true, forum: true},
      photo: undefined,
      date: 0
    } as unknown as Chat.channel;

    expect(isCommunityChat(forum)).toBe(false);
    expect(shouldOpenForumAsNavigationTab({
      hasNavigationHistory: false,
      isCommunity: isCommunityChat(forum),
      isNarrowScreen: false
    })).toBe(false);
  });
});

describe('Community peer status', () => {
  it('uses cached member and subscriber counts when present', () => {
    const group = {
      _: 'channel',
      pFlags: {megagroup: true},
      participants_count: 42
    } as any;
    const channel = {
      _: 'channel',
      pFlags: {},
      participants_count: 17
    } as any;

    expect(getCommunityPeerParticipantsCount(group)).toBe(42);
    expect(getCommunityPeerSubtitle(group)).toEqual({
      key: 'Members',
      args: [42]
    });
    expect(getCommunityPeerSubtitle(channel)).toEqual({
      key: 'Subscribers',
      args: [17]
    });
  });

  it('uses bot status without requesting extra data', () => {
    const bot = {
      _: 'user',
      pFlags: {bot: true}
    } as any;

    expect(getCommunityPeerParticipantsCount(bot)).toBeUndefined();
    expect(getCommunityPeerSubtitle(bot)).toEqual({
      key: 'Bot',
      args: undefined
    });
  });
});

describe('handleCommunityChatJoinError', () => {
  function createOptions(errorType: string, isBroadcast = false) {
    const getChatFull = vi.fn().mockResolvedValue(undefined);
    const options = {
      error: {type: errorType} as ApiError,
      isBroadcast,
      communityId: 10 as ChatId,
      managers: {
        appProfileManager: {getChatFull}
      } as any
    };
    return {getChatFull, options};
  }

  it.each([
    [false, 'Community.GroupRequestSent'],
    [true, 'Community.ChannelRequestSent']
  ])('handles a sent join request for broadcast=%s', (
    isBroadcast,
    langPackKey
  ) => {
    const {getChatFull, options} = createOptions(
      'INVITE_REQUEST_SENT',
      isBroadcast
    );

    expect(handleCommunityChatJoinError(options)).toBe(true);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey});
    expect(getChatFull).not.toHaveBeenCalled();
  });

  it.each(['USERS_TOO_MUCH', 'GROUP_FULL'])(
    'handles %s as a full group',
    (errorType) => {
      const {options} = createOptions(errorType);

      expect(handleCommunityChatJoinError(options)).toBe(true);
      expect(mocks.toastNew).toHaveBeenCalledWith({
        langPackKey: 'Community.GroupFull'
      });
    }
  );

  it.each([
    'CHANNEL_PRIVATE',
    'CHANNEL_PUBLIC_GROUP_NA',
    'USER_BANNED_IN_CHANNEL',
    'ACCESS_DENIED'
  ])('handles %s as an inaccessible peer', (errorType) => {
    const {getChatFull, options} = createOptions(errorType, true);

    expect(handleCommunityChatJoinError(options)).toBe(true);
    expect(mocks.toastNew).toHaveBeenCalledWith({
      langPackKey: 'Community.ChannelNotAccessible'
    });
    expect(getChatFull).toHaveBeenCalledWith(10, true);
  });

  it('leaves an unknown error to the caller', () => {
    const {getChatFull, options} = createOptions('UNKNOWN');

    expect(handleCommunityChatJoinError(options)).toBe(false);
    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(getChatFull).not.toHaveBeenCalled();
  });
});

describe('Community leave flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.confirm.mockResolvedValue(undefined);
    mocks.getPeerTitle.mockResolvedValue('QA Community');
    mocks.leaveCommunity.mockResolvedValue(undefined);
  });

  it('allows joined non-creators, including admins, to leave', () => {
    expect(canLeaveCommunity({
      _: 'community',
      id: 1,
      access_hash: '1',
      title: 'Community',
      photo: {_: 'chatPhotoEmpty'},
      date: 1,
      pFlags: {}
    })).toBe(true);
    expect(canLeaveCommunity({
      _: 'community',
      id: 1,
      access_hash: '1',
      title: 'Community',
      photo: {_: 'chatPhotoEmpty'},
      date: 1,
      pFlags: {},
      admin_rights: {
        _: 'chatAdminRights',
        pFlags: {change_info: true}
      }
    })).toBe(true);
    expect(canLeaveCommunity({
      _: 'community',
      id: 1,
      access_hash: '1',
      title: 'Community',
      photo: {_: 'chatPhotoEmpty'},
      date: 1,
      pFlags: {creator: true}
    })).toBe(false);
    expect(canLeaveCommunity({
      _: 'community',
      id: 1,
      access_hash: '1',
      title: 'Community',
      photo: {_: 'chatPhotoEmpty'},
      date: 1,
      pFlags: {left: true}
    })).toBe(false);
  });

  it('confirms with a danger action and leaves only the Community', async() => {
    const managers = {
      appChatsManager: {
        leave: mocks.leaveCommunity
      }
    } as any;

    await expect(leaveCommunityWithConfirmation({
      communityId: 123 as ChatId,
      managers
    })).resolves.toBe(true);

    expect(mocks.confirm).toHaveBeenCalledWith({
      titleLangKey: 'Community.Leave',
      descriptionLangKey: 'Community.LeaveConfirm',
      descriptionLangArgs: ['QA Community'],
      button: {
        langKey: 'Community.Leave',
        isDanger: true
      }
    });
    expect(mocks.leaveCommunity).toHaveBeenCalledWith(123);
  });

  it('does not leave after canceling the confirmation', async() => {
    mocks.confirm.mockRejectedValue(undefined);

    await expect(leaveCommunityWithConfirmation({
      communityId: 123 as ChatId,
      managers: {
        appChatsManager: {
          leave: mocks.leaveCommunity
        }
      } as any
    })).resolves.toBe(false);

    expect(mocks.leaveCommunity).not.toHaveBeenCalled();
  });

  it('reports a failed leave without closing the surface', async() => {
    const error = new Error('LEAVE_FAILED');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.leaveCommunity.mockRejectedValue(error);

    await expect(leaveCommunityWithConfirmation({
      communityId: 123 as ChatId,
      managers: {
        appChatsManager: {
          leave: mocks.leaveCommunity
        }
      } as any
    })).resolves.toBe(false);

    expect(consoleError).toHaveBeenCalledWith('leave community error', error);
    expect(mocks.toastNew).toHaveBeenCalledWith({
      langPackKey: 'Error.AnError'
    });
    consoleError.mockRestore();
  });
});
