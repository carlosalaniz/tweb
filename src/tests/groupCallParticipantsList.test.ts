// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/langPackKeys';
import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {setAppWindow} from '@helpers/appWindow';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {leaveWindows} from '@/tests/helpers/appWindowFrame';

vi.mock('@lib/rootScope', () => ({default: {addEventListener: vi.fn(), removeEventListener: vi.fn()}}));
vi.mock('@lib/apiManagerProxy', () => ({default: new Proxy({}, {get: () => () => {}})}));
vi.mock('@lib/calls/groupCallInstance', () => ({default: class {}}));

const mocks = vi.hoisted(() => ({
  frames: null as null | Array<() => void>,
  rows: [] as HTMLLIElement[],
  icons: [] as Array<{container: HTMLElement, destroy: ReturnType<typeof vi.fn>, setState: ReturnType<typeof vi.fn>}>,
  statuses: [] as Array<{setState: ReturnType<typeof vi.fn>}>,
  middlewareHelpers: [] as Array<{
    clean: ReturnType<typeof vi.fn>,
    destroy: ReturnType<typeof vi.fn>
  }>
}));

vi.mock('@helpers/schedulers', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/schedulers')>(),
  fastRaf: (callback: () => void) => mocks.frames ? mocks.frames.push(callback) : callback()
}));

vi.mock('@helpers/middleware', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@helpers/middleware')>();
  return {
    ...actual,
    getMiddleware: () => {
      const helper = actual.getMiddleware();
      const destroy = vi.spyOn(helper, 'destroy');
      const clean = vi.spyOn(helper, 'clean');
      mocks.middlewareHelpers.push({clean, destroy});
      return helper;
    }
  };
});

vi.mock('@components/dialogElement', () => ({
  DIALOG_AVATAR_SIZES: {bigger: 54, abitbigger: 42, small: 32}
}));

vi.mock('@lib/appDialogsManager', () => ({
  default: {
    createChatList: () => document.createElement('ul'),
    addDialogNew: ({peerId}: {peerId: PeerId}) => {
      const listEl = document.createElement('li');
      listEl.dataset.peerId = String(peerId);
      const lastMessageSpan = document.createElement('span');
      const avatar = document.createElement('div');
      listEl.append(avatar, lastMessageSpan);
      mocks.rows.push(listEl);
      return {dom: {listEl, lastMessageSpan, avatarEl: {node: avatar}}};
    }
  }
}));

vi.mock('@components/groupCall', () => ({
  GROUP_CALL_PARTICIPANT_MUTED_STATE: {UNMUTED: 0, MUTED: 1, MUTED_FOR_ME: 2, MUTED_BY_ADMIN: 3, HAND: 4, SPEAKING: 5},
  getGroupCallParticipantMutedState: () => 1,
  getColorByMutedState: () => '#000'
}));

vi.mock('@components/groupCall/participantMutedIcon', () => ({
  default: class GroupCallParticipantMutedIconMock {
    public container = document.createElement('span');
    public destroy = vi.fn();
    public setState = vi.fn();

    constructor() {
      this.container.classList.add('muted-icon');
      mocks.icons.push(this);
    }
  }
}));

vi.mock('@components/groupCall/participantStatus', () => ({
  default: class GroupCallParticipantStatusElementMock {
    public container = document.createElement('span');
    public setState = vi.fn();

    constructor() {
      mocks.statuses.push(this);
    }
  }
}));

import GroupCallParticipantsList from '@components/groupCall/participantsList';
import {getPendingInviteStatusLangKey} from '@components/groupCall/pendingInvites';
import * as mockedDialogs from '@lib/appDialogsManager';
import type {GroupCallPendingInvite} from '@lib/calls/pendingInvites';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

// the code under test reads the top level from the registry, not from the modules mocked above
registerHotReloadGuard({
  appDialogsManager: (mockedDialogs as any).default
});

afterEach(() => {
  mocks.frames = null;
  mocks.icons.length = 0;
  mocks.statuses.length = 0;
  mocks.middlewareHelpers.length = 0;
  mocks.rows.length = 0;
  vi.restoreAllMocks();
});

describe('group call participant row lifecycle', () => {
  const participant = {
    _: 'groupCallParticipant',
    date: 1,
    peer: {_: 'peerUser', user_id: 1},
    pFlags: {},
    source: 1
  } as any;

  const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('destroys a row deleted while its fastRaf cleanup is still pending', async() => {
    mocks.frames = [];
    const instance = {
      getParticipantRow: vi.fn().mockResolvedValue(participant),
      isMemberWithAccess: vi.fn().mockReturnValue(false),
      isSpeaking: vi.fn(() => false)
    };
    const list = new GroupCallParticipantsList(instance as any);
    await list.add(1 as PeerId);
    const icon = mocks.icons[0];
    const rowMiddleware = mocks.middlewareHelpers[mocks.middlewareHelpers.length - 1];

    expect(list.delete(1 as PeerId)).toBe(true);
    expect(mocks.frames).toHaveLength(1);
    list.destroy();
    mocks.frames[0]();
    list.destroy();

    expect(icon.destroy).toHaveBeenCalledTimes(1);
    expect(rowMiddleware.destroy).toHaveBeenCalledTimes(1);
  });

  it('does not mutate a destroyed row after its async update resolves', async() => {
    mocks.frames = [];
    let resolveUpdate!: (value: typeof participant) => void;
    const pendingUpdate = new Promise<typeof participant>((resolve) => {
      resolveUpdate = resolve;
    });
    const instance = {
      getParticipantRow: vi.fn()
      .mockResolvedValueOnce(participant)
      .mockReturnValueOnce(pendingUpdate),
      isMemberWithAccess: vi.fn().mockReturnValue(false),
      isSpeaking: vi.fn(() => false)
    };
    const list = new GroupCallParticipantsList(instance as any);
    await list.add(1 as PeerId);
    const icon = mocks.icons[0];
    const status = mocks.statuses[0];

    list.destroy();
    resolveUpdate(participant);
    await flushPromises();

    expect(icon.setState).not.toHaveBeenCalled();
    expect(status.setState).not.toHaveBeenCalled();
  });

  it('handles an async update rejection without an unhandled promise', async() => {
    mocks.frames = [];
    const error = new Error('participant lookup failed');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const instance = {
      getParticipantRow: vi.fn()
      .mockResolvedValueOnce(participant)
      .mockRejectedValueOnce(error),
      isMemberWithAccess: vi.fn().mockReturnValue(false),
      isSpeaking: vi.fn(() => false)
    };
    const list = new GroupCallParticipantsList(instance as any);

    await list.add(1 as PeerId);
    await flushPromises();

    expect(consoleError).toHaveBeenCalledWith('group call participant row update failed', error);
    list.destroy();
  });
});

describe('a group call\'s invitations in its list', () => {
  const participant = (userId: number, date: number) => ({
    _: 'groupCallParticipant',
    date,
    peer: {_: 'peerUser', user_id: userId},
    pFlags: {},
    source: userId
  }) as any;

  const invite = (peerId: number, calling: boolean): GroupCallPendingInvite => ({
    peerId: peerId as PeerId,
    calling,
    canStopCalling: calling,
    canDiscard: true
  });

  function makeList() {
    const instance = {
      accountNumber: 1,
      getParticipantRow: vi.fn(async(_peerId: PeerId): Promise<any> => undefined),
      isMemberWithAccess: vi.fn((peerId: PeerId) => peerId === (30 as PeerId)),
      isSpeaking: vi.fn(() => true),
      getAudioLevel: vi.fn(() => 1)
    };
    const list = new GroupCallParticipantsList(instance as any);
    return {list, instance};
  }

  async function addParticipant(list: GroupCallParticipantsList, userId: number, date: number) {
    list.setParticipant(userId as PeerId, participant(userId, date));
    await list.add(userId as PeerId);
  }

  const rowOrder = (list: GroupCallParticipantsList) => Array.from(list.list.children, (row) => +(row as HTMLElement).dataset.peerId!);
  const row = (list: GroupCallParticipantsList, peerId: number) => list.list.querySelector<HTMLElement>(`[data-peer-id="${peerId}"]`);
  const statusKey = (list: GroupCallParticipantsList, peerId: number) => row(list, peerId)?.querySelector<HTMLElement>('[data-key]')?.dataset.key;

  it('says calling... while ringing and invited otherwise', () => {
    expect(getPendingInviteStatusLangKey({calling: true})).toBe('VoiceChat.Status.Calling');
    expect(getPendingInviteStatusLangKey({calling: false})).toBe('VoiceChat.Status.Invited');
  });

  it('lists them after the participants and the chain-only members, in the order they were made', async() => {
    const {list} = makeList();
    await addParticipant(list, 10, 5);
    await addParticipant(list, 20, 9);
    await addParticipant(list, 30, 0);
    await list.setPendingInvites([invite(41, false), invite(40, true)]);

    expect(rowOrder(list)).toEqual([20, 10, 30, 41, 40]);
    expect(statusKey(list, 41)).toBe('VoiceChat.Status.Invited');
    expect(statusKey(list, 40)).toBe('VoiceChat.Status.Calling');
    list.destroy();
  });

  it('gives an invitation a still icon instead of the microphone, and no waves', async() => {
    const {list, instance} = makeList();
    await list.setPendingInvites([invite(40, true)]);
    list.refreshState(40 as PeerId);

    const pendingRow = row(list, 40)!;
    expect(mocks.icons).toHaveLength(0);
    expect(pendingRow.querySelector('.muted-icon')).toBeNull();
    expect(pendingRow.querySelector('.group-call-participant-pending-icon')).not.toBeNull();
    expect(pendingRow.querySelector('canvas')).toBeNull();
    expect(pendingRow.classList.contains('is-pending')).toBe(true);
    expect(instance.getParticipantRow).not.toHaveBeenCalled();
    expect(list.isPendingRow(40 as PeerId)).toBe(true);
    list.destroy();
  });

  it('gives nobody in the call an invitation\'s row', async() => {
    const {list} = makeList();
    await addParticipant(list, 10, 5);
    await list.setPendingInvites([invite(10, true), invite(40, false)]);

    expect(rowOrder(list)).toEqual([10, 40]);
    expect(list.isPendingRow(10 as PeerId)).toBe(false);
    expect(mocks.icons).toHaveLength(1);
    list.destroy();
  });

  it('follows the invitations as they stop ringing and go', async() => {
    const {list} = makeList();
    await list.setPendingInvites([invite(40, true), invite(41, true)]);
    await list.setPendingInvites([invite(40, false), invite(41, true)]);
    expect(statusKey(list, 40)).toBe('VoiceChat.Status.Invited');
    expect(statusKey(list, 41)).toBe('VoiceChat.Status.Calling');

    await list.setPendingInvites([invite(41, true)]);
    expect(rowOrder(list)).toEqual([41]);
    expect(list.has(40 as PeerId)).toBe(false);
    list.destroy();
  });

  it('lets a participant\'s row take an invitation\'s place', async() => {
    const {list} = makeList();
    await list.setPendingInvites([invite(40, true)]);
    list.delete(40 as PeerId, true);
    await addParticipant(list, 40, 7);

    expect(list.isPendingRow(40 as PeerId)).toBe(false);
    expect(row(list, 40)!.querySelector('.muted-icon')).not.toBeNull();
    await list.setPendingInvites([invite(40, true)]);
    expect(list.isPendingRow(40 as PeerId)).toBe(false);
    list.destroy();
  });

  it('shows an invitation made for someone who left before their row was taken down', async() => {
    const {list} = makeList();
    await addParticipant(list, 10, 5);
    mocks.frames = [];
    list.delete(10 as PeerId);
    await list.setPendingInvites([invite(10, true)]);
    await Promise.resolve();
    mocks.frames.splice(0).forEach((callback) => callback());
    mocks.frames = null;

    expect(list.isPendingRow(10 as PeerId)).toBe(true);
    list.destroy();
  });

  it('shows the invitation it held back when the participant leaves', async() => {
    const {list} = makeList();
    await addParticipant(list, 10, 5);
    await list.setPendingInvites([invite(10, true)]);
    expect(list.isPendingRow(10 as PeerId)).toBe(false);
    list.delete(10 as PeerId);
    await Promise.resolve();

    expect(list.isPendingRow(10 as PeerId)).toBe(true);
    list.destroy();
  });
});

describe('group call video grid in Document PiP', () => {
  let GroupCallVideoGrid: typeof import('@components/groupCall/videoGrid').default;

  beforeAll(async() => {
    stubBrowserGlobals();
    GroupCallVideoGrid = (await import('@components/groupCall/videoGrid')).default;
  });

  afterEach(leaveWindows);

  function makeGrid() {
    const instance: any = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      watchSpeaking: () => () => {},
      participants: new Promise(() => {}),
      pinnedSource: undefined
    };
    return new GroupCallVideoGrid({instance, listenerSetter: new ListenerSetter(), onCountChange: vi.fn()});
  }

  it('schedules its layout on the frame of the PiP window', () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const pipWindow = frame.contentWindow!;
    const pipFrame = vi.fn(() => 1);
    pipWindow.requestAnimationFrame = pipFrame as any;
    pipWindow.cancelAnimationFrame = vi.fn();
    const tabFrame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);

    const grid = makeGrid();

    setAppWindow(pipWindow);
    grid.relayout();
    expect(pipFrame).toHaveBeenCalledTimes(1);
    expect(tabFrame).not.toHaveBeenCalled();

    grid.destroy();
    expect(pipWindow.cancelAnimationFrame).toHaveBeenCalledWith(1);
  });

  it('asks the tab for the frame again when the PiP window closes before the one asked of it came', () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const pipWindow = frame.contentWindow!;
    pipWindow.requestAnimationFrame = vi.fn(() => 1) as any;
    pipWindow.cancelAnimationFrame = vi.fn();
    const tabFrame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 2);

    const grid = makeGrid();

    setAppWindow(pipWindow);
    grid.relayout();
    setAppWindow(window);
    expect(pipWindow.cancelAnimationFrame).toHaveBeenCalledWith(1);
    expect(tabFrame).toHaveBeenCalledTimes(1);

    grid.destroy();
  });
});
