// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const viewerMocks = vi.hoisted(() => ({
  activeInstance: undefined as any,
  closeWithoutLeaving: vi.fn(),
  getShareUrl: vi.fn(),
  isAttachedToCall: vi.fn(),
  openMedia: vi.fn()
}));

vi.mock('@components/mediaViewer/rtmp', () => ({
  AppMediaViewerRtmp: class AppMediaViewerRtmp {
    public static get activeInstance() { return viewerMocks.activeInstance; }
    public static getShareUrl = viewerMocks.getShareUrl;
    public closeWithoutLeaving = viewerMocks.closeWithoutLeaving;
    public isAttachedToCall = viewerMocks.isAttachedToCall;
    public openMedia = viewerMocks.openMedia;
  }
}));
vi.mock('@config/debug', () => ({default: false, MOUNT_CLASS_TO: undefined}));
vi.mock('@lib/apiManagerProxy', () => ({
  default: {serviceMessagePort: {addEventListener: vi.fn(), invokeVoid: vi.fn()}}
}));
vi.mock('@lib/calls/callTransitionCoordinator', () => ({
  default: {run: <T>(callback: () => Promise<T>) => callback()}
}));
vi.mock('@lib/rootScope', () => ({default: {addEventListener: vi.fn()}}));

import {createRoot} from 'solid-js';
import type {DataJSON, Update} from '@layer';
import {NULL_PEER_ID} from '@appManagers/constants';
import {useCurrentRtmpCall} from '@components/rtmp/hooks';
import openRtmpCallViewer from '@lib/calls/openRtmpCallViewer';
import rtmpCallsController, {RtmpCallsController} from '@lib/calls/rtmpCallsController';
import {RTMP_MAX_ABS_SCALE, scaleToChunkTime} from '@lib/rtmp/utils';
import deferred from '@/tests/helpers/deferred';

describe('scaleToChunkTime', () => {
  it('maps the scale exponent to a chunk duration', () => {
    expect(scaleToChunkTime(0)).toBe(1000);
    expect(scaleToChunkTime(1)).toBe(500);
    expect(scaleToChunkTime(RTMP_MAX_ABS_SCALE)).toBe(125);
    expect(scaleToChunkTime(-1)).toBe(2000);
    expect(scaleToChunkTime(-RTMP_MAX_ABS_SCALE)).toBe(8000);
  });

  it('rejects a scale the chunk arithmetic cannot represent', () => {
    const invalid = [10, -22, RTMP_MAX_ABS_SCALE + 1, -RTMP_MAX_ABS_SCALE - 1, 1.5, NaN, undefined as unknown as number];
    for(const scale of invalid) {
      expect(() => scaleToChunkTime(scale)).toThrow('Invalid stream channel scale');
    }
  });
});

// One controller for pagehide tests: every `construct` subscribes to pagehide anew.
const pagehideHangUp = vi.fn(async() => {});
const pagehideManagers = {appGroupCallsManager: {hangUp: pagehideHangUp}};
const pagehideController = new RtmpCallsController();
pagehideController.construct(pagehideManagers as any);

describe('RtmpCallsController on pagehide', () => {
  beforeEach(() => {
    pagehideHangUp.mockClear();
    (pagehideController as any)._currentCall = undefined;
  });

  it('leaves the stream this tab is watching', () => {
    (pagehideController as any)._currentCall = {call: {id: '42'}, ssrc: 7, managers: pagehideManagers};

    window.dispatchEvent(new Event('pagehide'));

    expect(pagehideHangUp).toHaveBeenCalledWith('42', 7);
  });

  it('does nothing when no stream is being watched', () => {
    window.dispatchEvent(new Event('pagehide'));

    expect(pagehideHangUp).not.toHaveBeenCalled();
  });

  it('swallows a manager that is already gone', async() => {
    pagehideHangUp.mockRejectedValueOnce(new Error('port closed'));
    (pagehideController as any)._currentCall = {call: {id: '42'}, ssrc: 7, managers: pagehideManagers};

    window.dispatchEvent(new Event('pagehide'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(pagehideHangUp).toHaveBeenCalledTimes(1);
  });
});

describe('RtmpCallsController recovery and lifecycle', () => {
  const CHAT_ID = 7 as ChatId;

  const INPUT_CALL = {
    _: 'inputGroupCall',
    id: 'rtmp-call',
    access_hash: 'rtmp-hash'
  } as const;

  function joinUpdate(data = '{"rtmp":true}'): Update.updateGroupCallConnection & {acceptedCallInput: typeof INPUT_CALL} {
    return {
      _: 'updateGroupCallConnection',
      pFlags: {},
      params: {_: 'dataJSON', data},
      acceptedCallInput: INPUT_CALL
    };
  }

  function makeController(
    joinGroupCall: (...args: any[]) => Promise<ReturnType<typeof joinUpdate>>,
    canManageCalls = false
  ) {
    const hangUp = vi.fn(async() => {});
    const leaveGroupCall = vi.fn(async() => {});
    const controller = new RtmpCallsController();
    Object.assign(controller as any, {
      managers: {
        appChatsManager: {
          hasRights: vi.fn(async(_chatId: ChatId, action: string) => action === 'manage_call' && canManageCalls)
        },
        appProfileManager: {
          getChatFull: vi.fn(async() => ({
            _: 'channelFull',
            pFlags: {},
            id: CHAT_ID,
            about: '',
            read_inbox_max_id: 0,
            read_outbox_max_id: 0,
            unread_count: 0,
            chat_photo: {_: 'photoEmpty', id: '0'},
            notify_settings: {_: 'peerNotifySettings', pFlags: {}},
            bot_info: [],
            pinned_msg_id: 0,
            common_chats_count: 0,
            call: INPUT_CALL
          }))
        },
        appGroupCallsManager: {
          getGroupCallFull: vi.fn(async() => ({
            _: 'groupCall',
            pFlags: {rtmp_stream: true},
            id: INPUT_CALL.id,
            access_hash: INPUT_CALL.access_hash,
            participants_count: 0,
            unmuted_video_limit: 0,
            version: 1
          })),
          hangUp,
          joinGroupCall,
          leaveGroupCall
        }
      }
    });
    return {controller, hangUp, leaveGroupCall};
  }

  describe('recovery serialization', () => {
    it('leaves only the viewer-owned call when a close completes after replacement', async() => {
      const joinGroupCall = vi.fn().mockResolvedValue(joinUpdate());
      const {controller, hangUp} = makeController(joinGroupCall);
      await controller.joinCall(CHAT_ID);
      const viewerCall = controller.currentCall;

      const replacement = {...viewerCall, cleanup: vi.fn()} as any;
      Object.assign(controller as any, {_currentCall: replacement});

      await expect(controller.leaveCall(true, viewerCall)).resolves.toBe(false);
      expect(controller.currentCall).toBe(replacement);
      expect(hangUp).not.toHaveBeenCalled();

      await expect(controller.leaveCall(false, replacement)).resolves.toBe(true);
      expect(hangUp).toHaveBeenCalledWith(INPUT_CALL.id, replacement.ssrc);
    });

    it('single-flights rejoin and compensates a response accepted after direct leave', async() => {
      const rejoinRpc = deferred<ReturnType<typeof joinUpdate>>();
      const joinGroupCall = vi.fn()
      .mockResolvedValueOnce(joinUpdate())
      .mockReturnValueOnce(rejoinRpc.promise);
      const {controller, hangUp, leaveGroupCall} = makeController(joinGroupCall);

      await controller.joinCall(CHAT_ID);
      const oldSsrc = controller.currentCall!.ssrc;
      const firstRejoin = controller.rejoinCall();
      const secondRejoin = controller.rejoinCall();
      expect(secondRejoin).toBe(firstRejoin);
      await vi.waitFor(() => expect(joinGroupCall).toHaveBeenCalledTimes(2));
      const rejoinData = JSON.parse(joinGroupCall.mock.calls[1][1].data);

      await controller.leaveCall();
      expect(hangUp).toHaveBeenCalledWith(INPUT_CALL.id, oldSsrc);
      expect(controller.currentCall).toBeUndefined();

      rejoinRpc.resolve(joinUpdate());
      await firstRejoin;

      expect(leaveGroupCall).toHaveBeenCalledTimes(1);
      expect(leaveGroupCall).toHaveBeenCalledWith(INPUT_CALL, rejoinData.ssrc);
      expect(controller.currentCall).toBeUndefined();
    });

    it.each([
      ['malformed answer', '{'],
      ['non-RTMP answer', '{"rtmp":false}']
    ])('compensates an accepted initial join with a %s', async(_label, responseData) => {
      const joinGroupCall = vi.fn(async(_callId: unknown, _data: DataJSON) => joinUpdate(responseData));
      const {controller, leaveGroupCall} = makeController(joinGroupCall);

      await expect(controller.joinCall(CHAT_ID)).rejects.toBeInstanceOf(Error);

      const requestData = JSON.parse(joinGroupCall.mock.calls[0][1].data);
      expect(leaveGroupCall).toHaveBeenCalledTimes(1);
      expect(leaveGroupCall).toHaveBeenCalledWith(INPUT_CALL, requestData.ssrc);
      expect(controller.currentCall).toBeUndefined();
    });
  });

  describe('joining the stream asked for', () => {
    it('joins it while it is the chat\'s', async() => {
      const joinGroupCall = vi.fn().mockResolvedValue(joinUpdate());
      const {controller} = makeController(joinGroupCall);

      await controller.joinCall(CHAT_ID, undefined, INPUT_CALL.id);

      expect(joinGroupCall).toHaveBeenCalledTimes(1);
      expect(joinGroupCall.mock.calls[0][0]).toBe(INPUT_CALL.id);
    });

    it('joins nothing once the chat has another', async() => {
      const joinGroupCall = vi.fn().mockResolvedValue(joinUpdate());
      const {controller} = makeController(joinGroupCall);

      await expect(controller.joinCall(CHAT_ID, undefined, 'an-ended-call')).rejects.toBeInstanceOf(Error);

      expect(joinGroupCall).not.toHaveBeenCalled();
      expect(controller.currentCall).toBeUndefined();
    });
  });

  describe('stream management', () => {
    it.each([
      ['lets an admin with the right to manage calls run the stream', true],
      ['keeps a viewer without that right a viewer', false]
    ])('%s', async(_title, canManageCalls) => {
      const {controller} = makeController(vi.fn().mockResolvedValue(joinUpdate()), canManageCalls);
      await controller.joinCall(CHAT_ID);
      expect(controller.currentCall!.admin).toBe(canManageCalls);
    });
  });

  describe('joining a channel\'s stream', () => {
    function startJoin(getChatFull: () => Promise<any>) {
      const managers: any = {appProfileManager: {getChatFull}};
      Object.assign(rtmpCallsController as any, {managers});
      return createRoot((dispose) => ({
        current: useCurrentRtmpCall(),
        joining: rtmpCallsController.joinCall(CHAT_ID, {accountNumber: 1, managers, myId: 1 as PeerId}),
        dispose
      }));
    }

    it('gives the channel its plate and profile action back when the join does not get in', async() => {
      const chatFull = deferred<any>();
      const {current, joining, dispose} = startJoin(() => chatFull.promise);
      expect(current.peerId()).toBe(CHAT_ID.toPeerId(true));

      chatFull.reject(new Error('network'));
      await expect(joining).rejects.toThrow('network');
      expect(current.peerId()).toBe(NULL_PEER_ID);
      dispose();
    });

    it('leaves another channel being joined meanwhile as it is', async() => {
      const {current, joining, dispose} = startJoin(() => Promise.reject(new Error('over')));
      const nextPeerId = (8 as ChatId).toPeerId(true);
      (rtmpCallsController as any).dispatchEvent('startedJoining', nextPeerId);
      await expect(joining).rejects.toThrow('over');
      expect(current.peerId()).toBe(nextPeerId);
      dispose();
    });
  });
});

describe('RTMP viewer open transaction', () => {
  let leaveCall: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    viewerMocks.activeInstance = undefined;
    viewerMocks.getShareUrl.mockReset().mockResolvedValue('https://t.me/live');
    viewerMocks.openMedia.mockReset().mockResolvedValue(undefined);
    viewerMocks.closeWithoutLeaving.mockReset().mockResolvedValue(undefined);
    viewerMocks.isAttachedToCall.mockReset().mockReturnValue(false);
    (rtmpCallsController as any)._currentCall = {admin: true, call: {id: 'rtmp-call'}};
    leaveCall = vi.spyOn(rtmpCallsController, 'leaveCall').mockImplementation(async(_discard, expectedCall) => {
      if(!expectedCall || rtmpCallsController.currentCall === expectedCall) {
        (rtmpCallsController as any)._currentCall = undefined;
        return true;
      }
      return false;
    });
  });

  afterEach(() => {
    (rtmpCallsController as any)._currentCall = undefined;
    leaveCall.mockRestore();
  });

  it('leaves the exact accepted call and closes a viewer whose open rejects', async() => {
    const openError = new Error('viewer media bootstrap failed');
    const joinedCall = rtmpCallsController.currentCall;
    viewerMocks.openMedia.mockRejectedValue(openError);

    await expect(openRtmpCallViewer((-10042).toPeerId())).rejects.toBe(openError);

    expect(leaveCall).toHaveBeenCalledTimes(1);
    expect(leaveCall).toHaveBeenCalledWith(false, joinedCall);
    expect(joinedCall!.call.id).toBe('rtmp-call');
    expect(viewerMocks.closeWithoutLeaving).toHaveBeenCalledTimes(1);
  });

  it('closes a viewer from the previous call before opening the accepted replacement', async() => {
    const oldViewer = {
      closeWithoutLeaving: viewerMocks.closeWithoutLeaving,
      isAttachedToCall: viewerMocks.isAttachedToCall
    };
    viewerMocks.activeInstance = oldViewer;

    await openRtmpCallViewer((-10042).toPeerId());

    expect(viewerMocks.isAttachedToCall).toHaveBeenCalledWith(rtmpCallsController.currentCall);
    expect(viewerMocks.closeWithoutLeaving).toHaveBeenCalledTimes(1);
    expect(viewerMocks.getShareUrl).toHaveBeenCalledTimes(1);
    expect(viewerMocks.openMedia).toHaveBeenCalledTimes(1);
  });

  it('does not leave a newer call when an old viewer fails late', async() => {
    let rejectOpen!: (reason: unknown) => void;
    viewerMocks.openMedia.mockReturnValue(new Promise<void>((_resolve, reject) => {
      rejectOpen = reject;
    }));
    const joinedCall = rtmpCallsController.currentCall;
    const opening = openRtmpCallViewer((-10042).toPeerId());
    await vi.waitFor(() => expect(viewerMocks.openMedia).toHaveBeenCalledTimes(1));
    (rtmpCallsController as any)._currentCall = {admin: false, call: {id: 'newer-call'}};
    const openError = new Error('old viewer failed late');
    rejectOpen(openError);

    await expect(opening).rejects.toBe(openError);
    expect(leaveCall).toHaveBeenCalledWith(false, joinedCall);
    expect(rtmpCallsController.currentCall!.call.id).toBe('newer-call');
    expect(viewerMocks.closeWithoutLeaving).toHaveBeenCalledTimes(1);
  });
});
