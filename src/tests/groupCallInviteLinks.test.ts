// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {LISTENER_LINK, SPEAKER_LINK} from '@/tests/helpers/groupCallInviteLinks';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  exportGroupCallInvite: vi.fn(),
  hasRights: vi.fn(),
  showGroupCallInviteLinkBox: vi.fn(),
  getChatInviteLink: vi.fn(),
  showCallLinkPopup: vi.fn(),
  toast: vi.fn(),
  toastNew: vi.fn(),
  switchAccount: vi.fn(async() => true),
  inviteConferenceParticipant: vi.fn()
}));

vi.mock('@components/call/inviteLinkBox', () => ({default: mocks.showGroupCallInviteLinkBox}));
vi.mock('@components/call/callLinkPopup', () => ({default: mocks.showCallLinkPopup}));
vi.mock('@components/toast', () => ({
  toast: mocks.toast,
  toastNew: mocks.toastNew
}));
vi.mock('@components/wrappers/peerTitle', () => ({
  default: ({peerId}: {peerId: PeerId}) => Promise.resolve(document.createTextNode('peer' + peerId))
}));
vi.mock('@lib/calls/groupCallsController', () => ({
  default: {inviteConferenceParticipant: mocks.inviteConferenceParticipant}
}));

import type {Chat, ChatFull} from '@layer';
import hasRights from '@appManagers/utils/chats/hasRights';
import {decideGroupCallShareInvite} from '@components/call/shareInviteAction';
import shareGroupCallInviteLink from '@components/call/shareInviteLink';
import {
  classifyConferenceInviteError,
  composeConferenceInviteToast,
  createConferenceInviteResult,
  inviteConferenceParticipants,
  inviteVideoChatParticipants,
  showConferenceInviteResultToast
} from '@components/groupCall/inviteParticipants';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import getConferenceInviteErrorLangKey, {
  isConferenceInviteInvalidError
} from '@lib/calls/conferenceInviteError';
import {CONFERENCE_CALL_SLUG_REGEXP} from '@lib/calls/constants';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

// the code under test reads the switch from the registry
registerHotReloadGuard({switchAccount: mocks.switchAccount});

describe('CONFERENCE_CALL_SLUG_REGEXP', () => {
  it('accepts the slugs the server mints', () => {
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('AbC123_-xyz')).toBe(true);
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('a')).toBe(true);
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('x'.repeat(64))).toBe(true);
  });

  it('rejects everything else', () => {
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('')).toBe(false);
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('x'.repeat(65))).toBe(false);
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('../call')).toBe(false);
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('slug?x=1')).toBe(false);
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('slug#1')).toBe(false);
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('a b')).toBe(false);
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('a\nb')).toBe(false);
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('слаг')).toBe(false);
    expect(CONFERENCE_CALL_SLUG_REGEXP.test('a/b')).toBe(false);
  });
});

describe('conference invite error UX', () => {
  it.each([
    'GROUPCALL_INVALID',
    'GROUPCALL_FORBIDDEN',
    'INVITE_HASH_EXPIRED',
    'INVITE_SLUG_EXPIRED',
    'INVITE_SLUG_INVALID'
  ])('maps %s to the expired-invite message', (type) => {
    const error = {type};

    expect(isConferenceInviteInvalidError(error)).toBe(true);
    expect(getConferenceInviteErrorLangKey(error)).toBe('InviteExpired');
  });

  it('keeps transport and unknown errors generic', () => {
    expect(isConferenceInviteInvalidError({type: 'NETWORK_ERROR'})).toBe(false);
    expect(getConferenceInviteErrorLangKey(new Error('offline'))).toBe('Error.AnError');
  });
});

describe('decideGroupCallShareInvite', () => {
  const CALL_ID = '777';
  const INVITE = 'https://t.me/+existing';

  function channel(kind: 'broadcast' | 'megagroup', username?: string) {
    return {
      _: 'channel',
      id: 5,
      title: 'Chat',
      pFlags: kind === 'broadcast' ? {broadcast: true} : {megagroup: true},
      username,
      usernames: undefined
    } as unknown as Chat;
  }

  const basicGroup = {_: 'chat', id: 6, title: 'Group', pFlags: {}} as unknown as Chat;

  function full(options: {callId?: string, invite?: boolean} = {}) {
    return {
      _: 'channelFull',
      call: options.callId ? {_: 'inputGroupCall', id: options.callId, access_hash: '1'} : undefined,
      exported_invite: options.invite ? {_: 'chatInviteExported', link: INVITE, pFlags: {}} : undefined
    } as unknown as ChatFull;
  }

  const decide = (chat: Chat, chatFull: ChatFull, canCreateInvite = false) =>
    decideGroupCallShareInvite({chat, chatFull, callId: CALL_ID, canCreateInvite});

  it('shares the call\'s own links in a public channel whose current call is this one', () => {
    expect(decide(channel('broadcast', 'news'), full({callId: CALL_ID}))).toEqual({kind: 'call'});
  });

  it('shares the call\'s own links in a public supergroup whose current call is this one', () => {
    expect(decide(channel('megagroup', 'talk'), full({callId: CALL_ID, invite: true}), true)).toEqual({kind: 'call'});
  });

  it('copies a public supergroup\'s t.me link when its current call is another one', () => {
    expect(decide(channel('megagroup', 'talk'), full({callId: '888'}))).toEqual({kind: 'copy', link: 'https://t.me/talk'});
  });

  it('copies a public supergroup\'s t.me link when it has no current call', () => {
    expect(decide(channel('megagroup', 'talk'), full())).toEqual({kind: 'copy', link: 'https://t.me/talk'});
  });

  it('reads the active username of a chat with several', () => {
    const chat = {
      ...channel('megagroup'),
      usernames: [
        {_: 'username', username: 'old', pFlags: {}},
        {_: 'username', username: 'talk', pFlags: {active: true}}
      ]
    } as unknown as Chat;
    expect(decide(chat, full())).toEqual({kind: 'copy', link: 'https://t.me/talk'});
  });

  it('shows nothing in a public channel whose current call is another one', () => {
    expect(decide(channel('broadcast', 'news'), full({callId: '888'}), true)).toBeUndefined();
  });

  it('shows nothing in a private channel, even with its own invite link', () => {
    expect(decide(channel('broadcast'), full({callId: CALL_ID, invite: true}), true)).toBeUndefined();
  });

  it('copies a private supergroup\'s existing invite link, with or without the right to make one', () => {
    expect(decide(channel('megagroup'), full({callId: CALL_ID, invite: true}))).toEqual({kind: 'copy', link: INVITE});
    expect(decide(channel('megagroup'), full({callId: CALL_ID, invite: true}), true)).toEqual({kind: 'copy', link: INVITE});
  });

  it('makes a private supergroup\'s invite link on the click for someone with invite_links', () => {
    expect(decide(channel('megagroup'), full({callId: CALL_ID}), true)).toEqual({kind: 'createInvite'});
  });

  it('shows nothing in a private supergroup without a link to someone who may only add members', () => {
    expect(decide(channel('megagroup'), full({callId: CALL_ID}), false)).toBeUndefined();
  });

  it('copies a basic group\'s invite link, or makes it for someone who may', () => {
    expect(decide(basicGroup, full({callId: CALL_ID, invite: true}))).toEqual({kind: 'copy', link: INVITE});
    expect(decide(basicGroup, full({callId: CALL_ID}), true)).toEqual({kind: 'createInvite'});
    expect(decide(basicGroup, full({callId: CALL_ID}), false)).toBeUndefined();
  });

  it('waits for the full chat', () => {
    expect(decide(channel('broadcast', 'news'), undefined as any, true)).toBeUndefined();
  });

  it('lets the creator and an admin who invites make the link, not a member who may add people', () => {
    const group = (extra: object) => ({...channel('megagroup'), ...extra}) as Chat.channel;
    expect(hasRights(group({pFlags: {megagroup: true, creator: true}}), 'invite_links')).toBe(true);
    expect(hasRights(group({admin_rights: {_: 'chatAdminRights', pFlags: {invite_users: true}}}), 'invite_links')).toBe(true);
    const member = group({default_banned_rights: {_: 'chatBannedRights', until_date: 0, pFlags: {}}});
    expect(hasRights(member, 'invite_users')).toBe(true);
    expect(hasRights(member, 'invite_links')).toBe(false);
  });
});

describe('shareGroupCallInviteLink', () => {
  const LISTENER = LISTENER_LINK;
  const SPEAKER = SPEAKER_LINK;

  const managers = {
    appGroupCallsManager: {exportGroupCallInvite: mocks.exportGroupCallInvite},
    appChatsManager: {hasRights: mocks.hasRights},
    appProfileManager: {getChatInviteLink: mocks.getChatInviteLink}
  };

  function makeInstance(rtmp = false, accountNumber = getCurrentAccount()) {
    return {
      id: 'call-1',
      chatId: 5,
      accountNumber,
      managers,
      groupCall: {_: 'groupCall', id: 'call-1', pFlags: rtmp ? {rtmp_stream: true} : {}}
    } as unknown as GroupCallInstance;
  }

  function makeConference(creator?: boolean) {
    return {
      id: 'call-1',
      e2e: {},
      accountNumber: getCurrentAccount(),
      managers,
      groupCall: {_: 'groupCall', id: 'call-1', pFlags: {conference: true, creator: creator || undefined}}
    } as unknown as GroupCallInstance;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.exportGroupCallInvite.mockImplementation(async(id: string, canSelfUnmute?: boolean) => canSelfUnmute ? SPEAKER : LISTENER);
    mocks.hasRights.mockResolvedValue(false);
    mocks.getChatInviteLink.mockResolvedValue('https://t.me/+chat');
  });

  it('shares the listener link alone for a participant who cannot manage the call', async() => {
    await shareGroupCallInviteLink(makeInstance());

    expect(mocks.hasRights).toHaveBeenCalledWith(5, 'manage_call');
    expect(mocks.exportGroupCallInvite).toHaveBeenCalledTimes(1);
    expect(mocks.exportGroupCallInvite.mock.calls[0][1]).toBeFalsy();
    expect(mocks.showGroupCallInviteLinkBox).toHaveBeenCalledWith({listener: LISTENER, speaker: undefined});
  });

  it('adds the speaker link for someone who can manage the call', async() => {
    mocks.hasRights.mockResolvedValue(true);
    await shareGroupCallInviteLink(makeInstance());

    expect(mocks.exportGroupCallInvite).toHaveBeenCalledWith('call-1', true);
    expect(mocks.showGroupCallInviteLinkBox).toHaveBeenCalledWith({listener: LISTENER, speaker: SPEAKER});
  });

  it('never mints a speaker link for an RTMP stream', async() => {
    mocks.hasRights.mockResolvedValue(true);
    await shareGroupCallInviteLink(makeInstance(true));

    expect(mocks.exportGroupCallInvite).not.toHaveBeenCalledWith('call-1', true);
    expect(mocks.showGroupCallInviteLinkBox).toHaveBeenCalledWith({listener: LISTENER, speaker: undefined});
  });

  it('keeps the listener link when the speaker link fails', async() => {
    mocks.hasRights.mockResolvedValue(true);
    mocks.exportGroupCallInvite.mockImplementation(async(id: string, canSelfUnmute?: boolean) => {
      if(canSelfUnmute) throw new Error('EXPORT_FAILED');
      return LISTENER;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await shareGroupCallInviteLink(makeInstance());

    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.showGroupCallInviteLinkBox).toHaveBeenCalledWith({listener: LISTENER, speaker: undefined});
  });

  it('reports a failed listener export instead of handing out the chat invite link', async() => {
    mocks.hasRights.mockResolvedValue(true);
    mocks.exportGroupCallInvite.mockImplementation(async(id: string, canSelfUnmute?: boolean) => {
      if(!canSelfUnmute) throw new Error('EXPORT_FAILED');
      return SPEAKER;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await shareGroupCallInviteLink(makeInstance());

    expect(mocks.getChatInviteLink).not.toHaveBeenCalled();
    expect(mocks.showGroupCallInviteLinkBox).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  it('hands a conference link to the Call Link box instead of the sharing picker', async() => {
    await shareGroupCallInviteLink(makeConference(true));

    expect(mocks.showGroupCallInviteLinkBox).not.toHaveBeenCalled();
    expect(mocks.exportGroupCallInvite).toHaveBeenCalledTimes(1);
    expect(mocks.showCallLinkPopup).toHaveBeenCalledWith({
      link: LISTENER,
      callId: 'call-1',
      canManage: true
    });
  });

  it('only lets the creator of a conference revoke its link', async() => {
    await shareGroupCallInviteLink(makeConference());

    expect(mocks.showCallLinkPopup).toHaveBeenCalledWith(expect.objectContaining({canManage: false}));
  });

  it('shares a call of another account to that account\'s chats: the tab switches back to it first', async() => {
    const otherAccount = getCurrentAccount() === 1 ? 2 : 1;
    const order: string[] = [];
    mocks.showGroupCallInviteLinkBox.mockImplementationOnce(() => void order.push('share'));

    let alive = true;
    mocks.switchAccount.mockImplementationOnce(async() => {
      order.push('switch');
      alive = false;
      return true;
    });
    await shareGroupCallInviteLink(makeInstance(false, otherAccount), {isAlive: () => alive});

    expect(mocks.switchAccount).toHaveBeenCalledWith(otherAccount);
    expect(order).toEqual(['switch', 'share']);
  });

  it('does not switch for a call of the account the tab shows', async() => {
    await shareGroupCallInviteLink(makeInstance());

    expect(mocks.switchAccount).not.toHaveBeenCalled();
    expect(mocks.showGroupCallInviteLinkBox).toHaveBeenCalledTimes(1);
  });

  it('stays silent when the sharing surface is gone by the time the export fails', async() => {
    mocks.exportGroupCallInvite.mockRejectedValue(new Error('EXPORT_FAILED'));

    await shareGroupCallInviteLink(makeInstance(), {isAlive: () => false});

    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.showGroupCallInviteLinkBox).not.toHaveBeenCalled();
  });
});

describe('conference and video chat invite outcomes', () => {
  const ALICE = (101).toPeerId();
  const BOB = (102).toPeerId();
  const CAROL = (103).toPeerId();
  const DAVE = (104).toPeerId();

  function lines(fragment: DocumentFragment | undefined) {
    return [...(fragment?.children || [])].map((element) => element.textContent);
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('conference invite outcomes', () => {
    it('tells a refusal apart from a real failure', () => {
      expect(classifyConferenceInviteError({type: 'USER_PRIVACY_RESTRICTED'})).toBe('privacyRestricted');
      expect(classifyConferenceInviteError({type: 'USER_ALREADY_PARTICIPANT'})).toBe('alreadyIn');
      expect(classifyConferenceInviteError({type: 'USER_WAS_KICKED'})).toBe('kicked');
      expect(classifyConferenceInviteError({type: 'FLOOD_WAIT_20'})).toBe('failed');
      expect(classifyConferenceInviteError({type: 'GROUPCALL_FORBIDDEN'})).toBe('failed');
      expect(classifyConferenceInviteError(new Error('offline'))).toBe('failed');
      expect(classifyConferenceInviteError(undefined)).toBe('failed');
    });

    it('keeps one person’s verdict from hiding another’s', async() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      mocks.inviteConferenceParticipant.mockImplementation((userId: UserId) => {
        switch(userId.toPeerId()) {
          case BOB: return Promise.reject({type: 'USER_ALREADY_PARTICIPANT'});
          case CAROL: return Promise.reject({type: 'USER_PRIVACY_RESTRICTED'});
          case DAVE: return Promise.reject(new Error('offline'));
          default: return Promise.resolve({});
        }
      });

      const result = await inviteConferenceParticipants([ALICE, BOB, CAROL, DAVE]);

      expect(mocks.inviteConferenceParticipant).toHaveBeenCalledTimes(4);
      expect(result.invited).toEqual([ALICE]);
      expect(result.alreadyIn).toEqual([BOB]);
      expect(result.privacyRestricted).toEqual([CAROL]);
      expect(result.failed).toEqual([DAVE]);
      expect(result.kicked).toEqual([]);
    });

    it('drops the verdicts when the call they belong to is gone', async() => {
      mocks.inviteConferenceParticipant.mockResolvedValue({});

      const result = await inviteConferenceParticipants([ALICE], {isAlive: () => false});

      expect(result).toEqual(createConferenceInviteResult());
    });

    it('reports the whole batch in one toast, naming a lone person', async() => {
      const result = createConferenceInviteResult();
      result.invited.push(ALICE);
      result.alreadyIn.push(BOB, CAROL);
      result.kicked.push(DAVE);

      expect(lines(await composeConferenceInviteToast(result))).toEqual([
        'ConferenceCall.Invite.Done',
        'ConferenceCall.Invite.AlreadyMany',
        'ConferenceCall.Invite.Kicked'
      ]);
    });

    it('says nothing when there is nothing to report', async() => {
      expect(await composeConferenceInviteToast(createConferenceInviteResult())).toBeUndefined();

      await showConferenceInviteResultToast(createConferenceInviteResult());
      expect(mocks.toast).not.toHaveBeenCalled();
    });

    it('shows the composed lines as a single toast', async() => {
      const result = createConferenceInviteResult();
      result.invited.push(ALICE, BOB);

      await showConferenceInviteResultToast(result);

      expect(mocks.toast).toHaveBeenCalledTimes(1);
      expect(lines(mocks.toast.mock.calls[0][0])).toEqual(['ConferenceCall.Invite.DoneMany']);
    });
  });

  describe('video chat invite outcomes', () => {
    const makeInstance = (inviteToGroupCall: (id: string, userIds: UserId[]) => Promise<UserId[]>) => ({
      id: '42',
      managers: {appGroupCallsManager: {inviteToGroupCall: vi.fn(inviteToGroupCall)}}
    }) as any;

    it('invites everyone in one go and tells who the server took', async() => {
      const instance = makeInstance(async(_id, userIds) => userIds.filter((userId) => userId !== BOB.toUserId()));

      const result = await inviteVideoChatParticipants(instance, [ALICE, BOB, CAROL]);

      expect(instance.managers.appGroupCallsManager.inviteToGroupCall).toHaveBeenCalledWith('42', [101, 102, 103]);
      expect(result.invited).toEqual([ALICE, CAROL]);
      expect(result.failed).toEqual([BOB]);
    });

    it('counts a request that failed outright as nobody invited', async() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const instance = makeInstance(() => Promise.reject(new Error('offline')));

      const result = await inviteVideoChatParticipants(instance, [ALICE]);

      expect(result.invited).toEqual([]);
      expect(result.failed).toEqual([ALICE]);
    });

    it('drops the verdicts when the call is gone', async() => {
      const instance = makeInstance(async(_id, userIds) => userIds);

      expect(await inviteVideoChatParticipants(instance, [ALICE], {isAlive: () => false})).toEqual(createConferenceInviteResult());
    });

    it('names only who was invited, as tdesktop does for a video chat', async() => {
      const result = createConferenceInviteResult();
      result.invited.push(ALICE);
      result.failed.push(BOB);

      expect(lines(await composeConferenceInviteToast(result, 'videoChat'))).toEqual(['VoipGroupInvitedUser']);

      result.invited.push(CAROL);
      expect(lines(await composeConferenceInviteToast(result, 'videoChat'))).toEqual(['VoiceChat.Invite.DoneMany']);
    });

    it('still answers the press when nobody got in', async() => {
      const result = createConferenceInviteResult();
      result.failed.push(ALICE);

      await showConferenceInviteResultToast(result, 'videoChat');

      expect(mocks.toast).not.toHaveBeenCalled();
      expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
    });
  });
});
