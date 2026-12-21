import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const TITLE = vi.hoisted(() => ({}));
const mocks = vi.hoisted(() => ({
  confirmationPopup: vi.fn(),
  toastNew: vi.fn(),
  pickUser: vi.fn(),
  wrapPeerTitle: vi.fn(async(_options: object) => TITLE),
  showCallAccount: vi.fn(async(_accountNumber: number) => true),
  pickConferenceInvitees: vi.fn(),
  upgradeToConference: vi.fn(),
  inviteIntoGroupCall: vi.fn(async() => {}),
  showCallLinkPopup: vi.fn(),
  isCurrentGroupCall: vi.fn((_conference: unknown) => true)
}));

vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/popups/pickUser', () => ({default: mocks.pickUser}));
vi.mock('@components/wrappers/peerTitle', () => ({default: mocks.wrapPeerTitle}));
vi.mock('@components/peerTitle', () => ({default: class {}}));
vi.mock('@components/groupCall/pickConferenceInvitees', () => ({default: mocks.pickConferenceInvitees}));
vi.mock('@components/groupCall/inviteParticipants', () => ({
  inviteIntoGroupCall: mocks.inviteIntoGroupCall
}));
vi.mock('@components/call/callLinkPopup', () => ({default: mocks.showCallLinkPopup}));
vi.mock('@lib/calls/callsController', () => ({default: {upgradeToConference: mocks.upgradeToConference}}));
vi.mock('@lib/calls/callAccount', () => ({showCallAccount: mocks.showCallAccount}));
vi.mock('@lib/calls/groupCallsController', () => ({default: {isCurrentGroupCall: mocks.isCurrentGroupCall}}));

import requestGroupCallLeave from '@components/groupCall/requestLeave';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import {
  canSwitchGroupCallJoinAs,
  chooseGroupCallJoinAs,
  shouldAskGroupCallJoinAs
} from '@components/groupCall/joinAs';
import CALL_STATE from '@lib/calls/callState';
import addPeopleToCall from '@components/call/addPeopleToCall';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('group call leave UI semantics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function createInstance() {
    return {
      hangUp: vi.fn().mockResolvedValue(undefined)
    } as unknown as GroupCallInstance;
  }

  it('leaves directly without discard-for-all for a regular participant', async() => {
    const instance = createInstance();

    await expect(requestGroupCallLeave(instance, false)).resolves.toBe(true);

    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(instance.hangUp).toHaveBeenCalledWith(false);
  });

  it('keeps Leave as the admin default and only discards when explicitly selected', async() => {
    const instance = createInstance();
    mocks.confirmationPopup.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    await expect(requestGroupCallLeave(instance, true)).resolves.toBe(true);
    await expect(requestGroupCallLeave(instance, true)).resolves.toBe(true);

    expect(mocks.confirmationPopup).toHaveBeenCalledWith({
      titleLangKey: 'VoiceChat.End.Title',
      descriptionLangKey: 'VoiceChat.End.Text',
      className: 'popup-end-video-chat',
      checkbox: {text: 'VoiceChat.End.Third'},
      button: {
        langKey: 'VoiceChat.End.OK',
        isDanger: true
      }
    });
    expect(instance.hangUp).toHaveBeenNthCalledWith(1, false);
    expect(instance.hangUp).toHaveBeenNthCalledWith(2, true);
  });

  it('does not leave when the admin cancels the confirmation', async() => {
    const instance = createInstance();
    mocks.confirmationPopup.mockRejectedValueOnce(new Error('canceled'));

    await expect(requestGroupCallLeave(instance, true)).resolves.toBe(false);

    expect(instance.hangUp).not.toHaveBeenCalled();
  });

  it('reports a failed leave without throwing into the click handler', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const instance = createInstance();
    vi.mocked(instance.hangUp).mockRejectedValueOnce(new Error('leave failed'));

    await expect(requestGroupCallLeave(instance, false)).resolves.toBe(false);

    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });
});

describe('group call join-as selection', () => {
  const ME = (1000).toPeerId();
  const CHANNEL = (5000).toPeerId(true);
  const OTHER_CHANNEL = (5001).toPeerId(true);
  const CHAT = (6000).toPeerId(true);
  const ACCOUNT_NUMBER = 2;

  function makeManagers(joinAs: {peerIds: PeerId[], savedPeerId?: PeerId, defaultPeerId: PeerId} | Error) {
    return {
      appGroupCallsManager: {
        getGroupCallJoinAs: vi.fn(() => joinAs instanceof Error ? Promise.reject(joinAs) : Promise.resolve(joinAs)),
        saveDefaultGroupCallJoinAs: vi.fn(() => Promise.resolve())
      },
      appChatsManager: {isBroadcast: vi.fn(() => Promise.resolve(false))}
    } as any;
  }

  function makeAccount(managers: ReturnType<typeof makeManagers>) {
    return {accountNumber: ACCOUNT_NUMBER, managers, myId: ME} as any;
  }

  function pickOnOpen(peerId: PeerId, onOpen?: () => void) {
    mocks.pickUser.mockImplementation((options) => {
      onOpen?.();
      queueMicrotask(() => {
        options.onSelect([{peerId, key: '' + peerId}]);
        options.onClose();
      });
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.showCallAccount.mockResolvedValue(true);
  });

  describe('choosing who to join a video chat as', () => {
    it('asks only when there is a choice that was not made before for this call', () => {
      expect(shouldAskGroupCallJoinAs({peerIds: [ME], defaultPeerId: ME}, ME, true)).toBe(false);
      expect(shouldAskGroupCallJoinAs({peerIds: [], defaultPeerId: undefined as any}, ME, true)).toBe(false);
      expect(shouldAskGroupCallJoinAs({peerIds: [ME, CHANNEL], defaultPeerId: ME}, ME, true)).toBe(true);
      expect(shouldAskGroupCallJoinAs({peerIds: [ME, CHANNEL], savedPeerId: CHANNEL, defaultPeerId: CHANNEL}, ME, true)).toBe(false);
      expect(shouldAskGroupCallJoinAs({peerIds: [ME, CHANNEL], savedPeerId: CHANNEL, defaultPeerId: CHANNEL}, ME, false)).toBe(true);
      expect(shouldAskGroupCallJoinAs({peerIds: [CHANNEL], defaultPeerId: CHANNEL}, ME, true)).toBe(true);
    });

    it('offers "Display me as..." when anyone but the account is on the list', () => {
      expect(canSwitchGroupCallJoinAs({peerIds: [ME], defaultPeerId: ME}, ME)).toBe(false);
      expect(canSwitchGroupCallJoinAs({peerIds: [], defaultPeerId: undefined as any}, ME)).toBe(false);
      expect(canSwitchGroupCallJoinAs({peerIds: [CHANNEL], defaultPeerId: CHANNEL}, ME)).toBe(true);
      expect(canSwitchGroupCallJoinAs({peerIds: [ME, CHANNEL], defaultPeerId: ME}, ME)).toBe(true);
    });

    it('joins as the account without asking when it is all we can be', async() => {
      const managers = makeManagers({peerIds: [ME], defaultPeerId: ME});

      expect(await chooseGroupCallJoinAs({account: makeAccount(managers), peerId: CHAT, hasCall: true})).toBe(ME);
      expect(mocks.pickUser).not.toHaveBeenCalled();
      expect(mocks.showCallAccount).not.toHaveBeenCalled();
    });

    it('joins as the account when the list cannot be had', async() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const managers = makeManagers(new Error('offline'));

      expect(await chooseGroupCallJoinAs({account: makeAccount(managers), peerId: CHAT, hasCall: true})).toBe(ME);
      expect(mocks.pickUser).not.toHaveBeenCalled();
    });

    it('asks with the preselected peer on top and keeps the pick as the chat\'s default', async() => {
      const managers = makeManagers({peerIds: [ME, CHANNEL, OTHER_CHANNEL], savedPeerId: OTHER_CHANNEL, defaultPeerId: OTHER_CHANNEL});
      pickOnOpen(CHANNEL, () => {
        expect(mocks.showCallAccount).toHaveBeenCalledWith(ACCOUNT_NUMBER);
      });

      const chosen = await chooseGroupCallJoinAs({account: makeAccount(managers), peerId: CHAT, hasCall: false});

      expect(chosen).toBe(CHANNEL);
      expect(mocks.pickUser).toHaveBeenCalledTimes(1);
      const options = mocks.pickUser.mock.calls[0][0];
      expect(options.titleLangKey).toBe('VoiceChat.StartAs');
      expect((await options.getMoreCustom('')).result).toEqual([OTHER_CHANNEL, ME, CHANNEL]);
      expect(options.meAsSaved).toBe(false);
      expect(managers.appGroupCallsManager.saveDefaultGroupCallJoinAs).toHaveBeenCalledWith(CHAT, CHANNEL);
    });

    it('leaves the call alone when the question is dismissed', async() => {
      const managers = makeManagers({peerIds: [ME, CHANNEL], defaultPeerId: ME});
      mocks.pickUser.mockImplementation((options) => {
        queueMicrotask(() => options.onClose());
      });

      expect(await chooseGroupCallJoinAs({account: makeAccount(managers), peerId: CHAT, hasCall: true})).toBeUndefined();
      expect(mocks.pickUser.mock.calls[0][0].titleLangKey).toBe('VoipGroupJoinAs');
      expect(managers.appGroupCallsManager.saveDefaultGroupCallJoinAs).not.toHaveBeenCalled();
    });
  });

  describe('joining a video chat a link points at', () => {
    it('asks whether to join, naming the chat, when there is no one else to be', async() => {
      const managers = makeManagers({peerIds: [ME], defaultPeerId: ME});
      mocks.confirmationPopup.mockImplementation(() => {
        expect(mocks.showCallAccount).toHaveBeenCalledWith(ACCOUNT_NUMBER);
        return Promise.resolve();
      });

      expect(await chooseGroupCallJoinAs({account: makeAccount(managers), peerId: CHAT, hasCall: true, confirm: true})).toBe(ME);
      expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);
      expect(mocks.confirmationPopup.mock.calls[0][0]).toMatchObject({
        descriptionLangKey: 'VoiceChat.JoinConfirm',
        descriptionLangArgs: [TITLE],
        button: {langKey: 'VoiceChat.Topbar.Join'}
      });
      expect(mocks.pickUser).not.toHaveBeenCalled();
    });

    it('names the call by its title, when it has one', async() => {
      const managers = makeManagers({peerIds: [ME], defaultPeerId: ME});
      mocks.confirmationPopup.mockResolvedValue(undefined);

      expect(await chooseGroupCallJoinAs({
        account: makeAccount(managers),
        peerId: CHAT,
        hasCall: true,
        confirm: true,
        callTitle: 'Weekly sync'
      })).toBe(ME);
      expect(mocks.wrapPeerTitle).toHaveBeenCalledWith({peerId: CHAT, accountNumber: ACCOUNT_NUMBER, fromName: 'Weekly sync'});
      expect(mocks.confirmationPopup.mock.calls[0][0].descriptionLangArgs).toEqual([TITLE]);
    });

    it('calls a channel\'s a live stream', async() => {
      const managers = makeManagers({peerIds: [ME], defaultPeerId: ME});
      managers.appChatsManager.isBroadcast.mockResolvedValue(true);
      mocks.confirmationPopup.mockResolvedValue(undefined);

      expect(await chooseGroupCallJoinAs({account: makeAccount(managers), peerId: CHANNEL, hasCall: true, confirm: true})).toBe(ME);
      expect(mocks.confirmationPopup.mock.calls[0][0].descriptionLangKey).toBe('VoiceChat.JoinConfirm.Channel');
    });

    it('joins no one when the question is declined', async() => {
      const managers = makeManagers({peerIds: [ME, CHANNEL], savedPeerId: CHANNEL, defaultPeerId: CHANNEL});
      mocks.confirmationPopup.mockRejectedValue(undefined);

      expect(await chooseGroupCallJoinAs({account: makeAccount(managers), peerId: CHAT, hasCall: true, confirm: true})).toBeUndefined();
      expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);
    });

    it('asks whether to join when the list cannot be had', async() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const managers = makeManagers(new Error('offline'));
      mocks.confirmationPopup.mockRejectedValue(undefined);

      expect(await chooseGroupCallJoinAs({account: makeAccount(managers), peerId: CHAT, hasCall: true, confirm: true})).toBeUndefined();
      expect(mocks.confirmationPopup).toHaveBeenCalledTimes(1);
    });

    it('takes the pick of who to be for the answer', async() => {
      const managers = makeManagers({peerIds: [ME, CHANNEL], defaultPeerId: ME});
      pickOnOpen(CHANNEL);

      expect(await chooseGroupCallJoinAs({account: makeAccount(managers), peerId: CHAT, hasCall: true, confirm: true})).toBe(CHANNEL);
      expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    });

    it('asks nothing more of the chat\'s own Join button', async() => {
      const managers = makeManagers({peerIds: [ME], defaultPeerId: ME});

      expect(await chooseGroupCallJoinAs({account: makeAccount(managers), peerId: CHAT, hasCall: true})).toBe(ME);
      expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    });
  });
});

describe('addPeopleToCall', () => {
  const PEER_ID = 123 as PeerId;
  const managers = {} as any;

  function createCall(connectionState = CALL_STATE.CONNECTED) {
    return {
      connectionState,
      isClosing: false,
      interlocutorUserId: 123 as UserId,
      accountNumber: 2,
      managers
    } as any;
  }

  const conference = {
    id: 'conference-id',
    isClosing: false,
    accountNumber: getCurrentAccount(),
    groupCall: {_: 'groupCall', pFlags: {creator: true}}
  };
  const LINK = 'https://t.me/call/new-slug';

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.showCallAccount.mockResolvedValue(true);
    mocks.upgradeToConference.mockResolvedValue({conference, link: LINK});
    mocks.isCurrentGroupCall.mockReturnValue(true);
  });

  it('asks for people besides the other side, two places taken, on the call\'s account', async() => {
    mocks.pickConferenceInvitees.mockResolvedValue(undefined);
    const call = createCall();

    await addPeopleToCall(call);

    expect(mocks.showCallAccount).toHaveBeenCalledWith(2);
    expect(mocks.pickConferenceInvitees).toHaveBeenCalledWith({
      managers,
      accountNumber: 2,
      excludePeerIds: [PEER_ID],
      occupiedSlots: 2,
      onInviteViaLink: expect.any(Function)
    });
    expect(mocks.upgradeToConference).not.toHaveBeenCalled();
  });

  it('asks for nobody when the tab has not gone to the call\'s account', async() => {
    mocks.showCallAccount.mockResolvedValueOnce(false);

    await addPeopleToCall(createCall());

    expect(mocks.pickConferenceInvitees).not.toHaveBeenCalled();
    expect(mocks.upgradeToConference).not.toHaveBeenCalled();
  });

  it('calls in the people picked, never the other side of the 1-on-1', async() => {
    mocks.pickConferenceInvitees.mockResolvedValue([456 as PeerId, 789 as PeerId]);
    const call = createCall();

    await addPeopleToCall(call);

    expect(mocks.upgradeToConference).toHaveBeenCalledWith(call);
    expect(mocks.inviteIntoGroupCall).toHaveBeenCalledTimes(1);
    const [into, kind, invited, isAlive] = mocks.inviteIntoGroupCall.mock.calls[0] as unknown as [unknown, string, PeerId[], () => boolean];
    expect(invited).toEqual([456, 789]);
    expect(into).toBe(conference);
    expect(kind).toBe('conference');
    mocks.isCurrentGroupCall.mockReturnValue(false);
    expect(isAlive()).toBe(false);
    expect(invited).not.toContain(PEER_ID);
    expect(mocks.upgradeToConference.mock.invocationCallOrder[0])
    .toBeLessThan(mocks.inviteIntoGroupCall.mock.invocationCallOrder[0]);
  });

  it('shows the conference\'s link for Invite via Link, calling nobody', async() => {
    mocks.pickConferenceInvitees.mockImplementation(async(options: {onInviteViaLink: () => void}) => {
      options.onInviteViaLink();
      return undefined;
    });

    await addPeopleToCall(createCall());

    expect(mocks.upgradeToConference).toHaveBeenCalledTimes(1);
    expect(mocks.showCallLinkPopup).toHaveBeenCalledWith({link: LINK, callId: 'conference-id', canManage: true});
    expect(mocks.inviteIntoGroupCall).not.toHaveBeenCalled();
  });

  it('calls nobody in once another call has replaced the conference', async() => {
    mocks.pickConferenceInvitees.mockResolvedValue([456 as PeerId]);
    mocks.isCurrentGroupCall.mockImplementation((call: unknown) => call !== conference);

    await addPeopleToCall(createCall());

    expect(mocks.inviteIntoGroupCall).not.toHaveBeenCalled();
  });

  it('shows the link box on the conference\'s account, and not once the tab is on another', async() => {
    mocks.pickConferenceInvitees.mockImplementation(async(options: {onInviteViaLink: () => void}) => {
      options.onInviteViaLink();
      return undefined;
    });
    const elsewhere = {...conference, accountNumber: conference.accountNumber === 1 ? 2 : 1};
    mocks.upgradeToConference.mockResolvedValue({conference: elsewhere, link: LINK});

    await addPeopleToCall(createCall());

    expect(mocks.showCallAccount).toHaveBeenLastCalledWith(elsewhere.accountNumber);
    expect(mocks.showCallLinkPopup).not.toHaveBeenCalled();
  });

  it('shows no link box for a conference that is no longer the call in progress', async() => {
    mocks.pickConferenceInvitees.mockImplementation(async(options: {onInviteViaLink: () => void}) => {
      options.onInviteViaLink();
      return undefined;
    });
    mocks.isCurrentGroupCall.mockReturnValue(false);

    await addPeopleToCall(createCall());

    expect(mocks.showCallLinkPopup).not.toHaveBeenCalled();
  });

  it('calls nobody in when the call did not become a conference', async() => {
    mocks.pickConferenceInvitees.mockResolvedValue([456 as PeerId]);
    mocks.upgradeToConference.mockRejectedValue(new Error('start failed'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await addPeopleToCall(createCall());

    expect(mocks.inviteIntoGroupCall).not.toHaveBeenCalled();
    expect(mocks.showCallLinkPopup).not.toHaveBeenCalled();
  });

  it('explains itself before the call is up, opening nothing', async() => {
    await addPeopleToCall(createCall(CALL_STATE.EXCHANGING_KEYS));

    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'ConferenceCall.Invite.NotConnected'});
    expect(mocks.pickConferenceInvitees).not.toHaveBeenCalled();
    expect(mocks.upgradeToConference).not.toHaveBeenCalled();
  });
});
