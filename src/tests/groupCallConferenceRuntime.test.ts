// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

// Stub the e2e worker host so importing GroupCallInstance (→ groupCallsController
// → encryptWorkerHost → `?worker`) doesn't try to spawn a real Web Worker.
vi.mock('@lib/calls/e2e/encryptWorkerHost', () => {
  class EncryptWorkerHost {
    public async terminate(): Promise<void> {}
  }
  return {EncryptWorkerHost};
});

import {AppGroupCallsManager} from '@lib/appManagers/appGroupCallsManager';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';

describe('GroupCallInstance ICE completed state', () => {
  function stateOf(connectionState: RTCIceConnectionState) {
    const getter = Object.getOwnPropertyDescriptor(GroupCallInstance.prototype, 'state')!.get!;
    const host = {
      connectionState,
      participant: {pFlags: {can_self_unmute: true}},
      isMuted: true
    };
    return getter.call(host) as GROUP_CALL_STATE;
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is connecting until ICE has connected', () => {
    expect(stateOf('checking')).toBe(GROUP_CALL_STATE.CONNECTING);
  });

  it.each(['connected', 'completed'] as const)('is connected at ICE %s', (iceState) => {
    expect(stateOf(iceState)).toBe(GROUP_CALL_STATE.MUTED);
  });

  it.each(['connected', 'completed'] as const)('runs the first-connect setup when ICE goes straight to %s', async(iceState) => {
    const {default: controller} = await import('@lib/calls/groupCallsController');
    const connection: any = new EventTarget();
    connection.iceConnectionState = 'checking';
    const instance: any = {joined: false, state: 0, dispatchEvent: vi.fn()};
    const onFirstConnected = vi.fn();
    vi.spyOn(controller, 'startConnectingSound').mockImplementation(() => {});
    vi.spyOn(controller, 'stopConnectingSound').mockImplementation(() => {});
    (controller as any).watchMainConnectionIce(instance, connection, {onFirstConnected});

    connection.iceConnectionState = iceState;
    connection.dispatchEvent(new Event('iceconnectionstatechange'));

    expect(instance.joined).toBe(true);
    expect(onFirstConnected).toHaveBeenCalledTimes(1);
  });
});

describe('late conference receive transform', () => {
  function makeInstance() {
    const managers: any = {
      appGroupCallsManager: {},
      appCallsManager: {},
      apiUpdatesManager: {processUpdateMessage: () => {}}
    };
    const instance = new GroupCallInstance({id: 'late-transform-test' as any, chatId: 0 as any, managers});
    const hangUp = vi.fn();
    (instance as any).hangUp = hangUp;
    (instance as any).e2e = {};
    return {instance, hangUp};
  }

  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stops the unauthenticated track and leaves through the instance failure path', async() => {
    const {instance, hangUp} = makeInstance();
    const logError = vi.spyOn((instance as any).log, 'error');
    const stop = vi.fn();
    const receiver = {track: {stop}} as unknown as RTCRtpReceiver;

    instance.attachE2eRecvTransformLate(receiver, 'audio');

    expect(stop).toHaveBeenCalledTimes(1);
    expect((receiver as any).transform).toBeUndefined();
    await Promise.resolve();
    expect(hangUp).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledWith(
      'CONFERENCE BUG —',
      expect.stringMatching(/encryption could not be attached/i),
      expect.objectContaining({reason: expect.stringMatching(/encryption could not be attached/i)})
    );
  });

  it('does nothing when the receiver was secured before decoder binding', async() => {
    const {instance, hangUp} = makeInstance();
    const stop = vi.fn();
    const receiver = {track: {stop}, transform: {}} as unknown as RTCRtpReceiver;

    instance.attachE2eRecvTransformLate(receiver, 'video');
    await Promise.resolve();

    expect(stop).not.toHaveBeenCalled();
    expect(hangUp).not.toHaveBeenCalled();
  });
});

describe('conference outbound broadcast retry', () => {
  const CALL_ID = 'outbound-retry-test' as any;
  const outbound = (bytes: Uint8Array, height = 1) => ({bytes, height});

  function makeInstance(messages: Uint8Array[], sendConferenceCallBroadcast: ReturnType<typeof vi.fn>) {
    const pullOutbound = vi.fn()
    .mockResolvedValueOnce(messages.map((bytes) => outbound(bytes)))
    .mockResolvedValue([]);
    const managers: any = {
      appGroupCallsManager: {},
      appCallsManager: {sendConferenceCallBroadcast},
      apiUpdatesManager: {processUpdateMessage: () => {}}
    };
    const instance = new GroupCallInstance({id: CALL_ID, chatId: 0 as any, managers});
    instance.groupCall = {
      _: 'groupCall',
      pFlags: {},
      id: CALL_ID,
      access_hash: '1',
      participants_count: 1,
      unmuted_video_count: 0,
      version: 1
    } as any;
    (instance as any).e2e = {pullOutbound};
    (instance as any).e2eActive = true;

    return {instance, pullOutbound};
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps a pulled broadcast queued until a transient failure recovers', async() => {
    const send = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('still offline'))
    .mockResolvedValue(undefined);
    const {instance} = makeInstance([new Uint8Array([7])], send);

    const flushed = (instance as any).flushE2eOutbound() as Promise<void>;
    await vi.runAllTimersAsync();
    await flushed;

    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls.map(([, bytes]) => bytes[0])).toEqual([7, 7, 7]);
    expect((instance as any).e2eOutboundQueue).toEqual([]);
  });

  it('bounds retries and continues with the next queued broadcast', async() => {
    const send = vi.fn(async(_call, bytes: Uint8Array) => {
      if(bytes[0] === 1) throw new Error('permanent');
    });
    const {instance} = makeInstance([new Uint8Array([1]), new Uint8Array([2])], send);

    const flushed = (instance as any).flushE2eOutbound() as Promise<void>;
    await vi.runAllTimersAsync();
    await flushed;

    expect(send.mock.calls.map(([, bytes]) => bytes[0])).toEqual([1, 1, 1, 1, 1, 2]);
    expect((instance as any).e2eOutboundQueue).toEqual([]);
  });

  it('coalesces concurrent pending notifications without losing a later pull', async() => {
    const send = vi.fn().mockResolvedValue(undefined);
    const {instance, pullOutbound} = makeInstance([new Uint8Array([3])], send);
    pullOutbound.mockReset()
    .mockResolvedValueOnce([outbound(new Uint8Array([3]))])
    .mockResolvedValueOnce([outbound(new Uint8Array([4]))])
    .mockResolvedValue([]);

    const first = (instance as any).flushE2eOutbound() as Promise<void>;
    const second = (instance as any).flushE2eOutbound() as Promise<void>;
    await Promise.all([first, second]);

    expect(send.mock.calls.map(([, bytes]) => bytes[0])).toEqual([3, 4]);
    expect(pullOutbound).toHaveBeenCalledTimes(2);
  });

  it('does not pull a pre-join broadcast and flushes only after activation', async() => {
    const send = vi.fn().mockResolvedValue(undefined);
    const {instance, pullOutbound} = makeInstance([new Uint8Array([9])], send);
    (instance as any).e2eActive = false;
    vi.spyOn(instance as any, 'startE2eChainPolling').mockImplementation(() => {});

    await (instance as any).flushE2eOutbound();
    expect(pullOutbound).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();

    await instance.activateE2e();
    await (instance as any).e2eOutboundFlushPromise;

    expect(pullOutbound).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]).toEqual(new Uint8Array([9]));
  });
});

describe('GroupCallInstance — conference-sync watchdog', () => {
  const FAKE_CALL = {_: 'groupCall', id: '777', access_hash: '888'} as any;

  function makeInstance() {
    const getGroupCallFull = vi.fn(async() => FAKE_CALL);
    const saveGroupCall = vi.fn(async() => {});
    const managers: any = {
      appGroupCallsManager: {getGroupCallFull, saveGroupCall, refreshConferenceParticipants: vi.fn(async() => false)},
      appCallsManager: {},
      apiUpdatesManager: {processUpdateMessage: () => {}}
    };
    const instance = new GroupCallInstance({id: '777' as any, chatId: 0 as any, managers});
    (instance as any).connections = {main: {connection: {iceConnectionState: 'connected'}}};
    const terminate = vi.fn(async() => {});
    (instance as any).e2e = {terminate};
    (instance as any).groupCall = FAKE_CALL;
    const pollSpy = vi.spyOn(instance as any, 'pollE2eChain').mockResolvedValue(undefined);
    const refreshSpy = vi.spyOn(instance as any, 'refreshConferenceParticipants').mockResolvedValue(undefined);
    return {instance, getGroupCallFull, saveGroupCall, pollSpy, refreshSpy, terminate};
  }

  beforeEach(() => {
    // jsdom has no real <audio>.play(); the constructor's fixSafariAudio calls it.
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('forces recovery + reports a bug when a poller has not reached the server', async() => {
    const {instance, getGroupCallFull, saveGroupCall, pollSpy, refreshSpy} = makeInstance();
    const logError = vi.spyOn((instance as any).log, 'error');
    (instance as any).lastChainPollAt = performance.now() - 16000;
    (instance as any).lastParticipantsRefreshAt = performance.now() - 16000;

    (instance as any).e2eWatchdogTick();

    await vi.waitFor(() => expect(getGroupCallFull).toHaveBeenCalledWith('777', true));
    expect(saveGroupCall).toHaveBeenCalledTimes(1);
    expect(pollSpy).toHaveBeenCalled();
    expect(refreshSpy).toHaveBeenCalled();

    expect(logError).toHaveBeenCalledWith(
      'CONFERENCE BUG —',
      expect.stringMatching(/stalled/i),
      expect.objectContaining({reason: expect.stringMatching(/stalled/i)})
    );
  });

  it('escalates to a full rejoin after repeated unproductive recoveries', async() => {
    const {instance} = makeInstance();
    const recoverySpy = vi.spyOn(instance as any, 'requestConferenceRecovery');

    for(let round = 0; round < 3; ++round) {
      (instance as any).lastChainPollAt = performance.now() - 16000;
      (instance as any).lastParticipantsRefreshAt = performance.now() - 16000;
      (instance as any).e2eWatchdogTick();
      await vi.waitFor(() => expect((instance as any).recoveringConferenceSync).toBe(false));
    }

    expect(recoverySpy).toHaveBeenCalledWith('sync-unrecoverable-locally');
    expect((instance as any).conferenceRecoveryDispatched).toBe(true);
  });

  it('resets the unproductive-recovery streak when a recovery unsticks the clocks', async() => {
    const {instance} = makeInstance();
    const recoverySpy = vi.spyOn(instance as any, 'requestConferenceRecovery');

    for(let round = 0; round < 2; ++round) {
      (instance as any).lastChainPollAt = performance.now() - 16000;
      (instance as any).lastParticipantsRefreshAt = performance.now() - 16000;
      (instance as any).e2eWatchdogTick();
      await vi.waitFor(() => expect((instance as any).recoveringConferenceSync).toBe(false));
    }
    expect((instance as any).unproductiveSyncRecoveries).toBe(2);

    (instance as any).lastChainPollAt = performance.now() - 16000;
    (instance as any).lastParticipantsRefreshAt = performance.now() - 16000;
    (instance as any).pollE2eChain.mockImplementation(async() => {
      (instance as any).lastChainPollAt = performance.now();
    });
    (instance as any).refreshConferenceParticipants.mockImplementation(async() => {
      (instance as any).lastParticipantsRefreshAt = performance.now();
    });
    (instance as any).e2eWatchdogTick();
    await vi.waitFor(() => expect((instance as any).recoveringConferenceSync).toBe(false));

    expect((instance as any).unproductiveSyncRecoveries).toBe(0);
    expect(recoverySpy).not.toHaveBeenCalled();
  });

  async function startUnansweredRecovery() {
    const fixture = makeInstance();
    fixture.getGroupCallFull.mockReturnValue(new Promise(() => {}));
    const recovery = vi.fn();
    fixture.instance.addEventListener('conferenceRecoveryRequired', recovery);
    const now = vi.spyOn(performance, 'now').mockReturnValue(100_000);
    (fixture.instance as any).lastChainPollAt = (fixture.instance as any).lastParticipantsRefreshAt = 100_000 - 16_000;
    (fixture.instance as any).e2eWatchdogTick();
    await vi.waitFor(() => expect(fixture.getGroupCallFull).toHaveBeenCalledTimes(1));
    return {...fixture, recovery, now};
  }

  it('rejoins when a recovery has not come back for a whole stall window', async() => {
    const {instance, getGroupCallFull, terminate, recovery, now} = await startUnansweredRecovery();
    try {
      now.mockReturnValue(100_000 + 10_000);
      (instance as any).e2eWatchdogTick();
      expect(recovery).not.toHaveBeenCalled();

      now.mockReturnValue(100_000 + 15_000);
      (instance as any).e2eWatchdogTick();
      expect(recovery).toHaveBeenCalledWith('sync-recovery-stalled');
      expect(terminate).toHaveBeenCalledTimes(1);
      expect(getGroupCallFull).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
    }
  });

  it('does not rejoin over a slow recovery once the pollers reach the server again', async() => {
    const {instance, recovery, now} = await startUnansweredRecovery();
    try {
      now.mockReturnValue(100_000 + 20_000);
      (instance as any).lastChainPollAt = (instance as any).lastParticipantsRefreshAt = 100_000 + 19_000;
      (instance as any).e2eWatchdogTick();
      expect(recovery).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it('does nothing while pollers are fresh', async() => {
    const {instance, getGroupCallFull, pollSpy} = makeInstance();
    const logError = vi.spyOn((instance as any).log, 'error');
    (instance as any).lastChainPollAt = performance.now();
    (instance as any).lastParticipantsRefreshAt = performance.now();

    (instance as any).e2eWatchdogTick();
    await new Promise((r) => setTimeout(r, 5));

    expect(getGroupCallFull).not.toHaveBeenCalled();
    expect(pollSpy).not.toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  });

  it('does nothing while the connection is closed', async() => {
    const {instance, getGroupCallFull} = makeInstance();
    (instance as any).connections.main.connection.iceConnectionState = 'closed';
    (instance as any).lastChainPollAt = performance.now() - 16000;
    (instance as any).lastParticipantsRefreshAt = performance.now() - 16000;

    (instance as any).e2eWatchdogTick();
    await new Promise((r) => setTimeout(r, 5));

    expect(getGroupCallFull).not.toHaveBeenCalled();
  });

  it('does not re-trigger once a poll has freshly stamped the clock', async() => {
    const {instance, getGroupCallFull} = makeInstance();
    (instance as any).lastChainPollAt = performance.now() - 16000;
    (instance as any).lastParticipantsRefreshAt = performance.now() - 16000;

    (instance as any).e2eWatchdogTick();
    await vi.waitFor(() => expect(getGroupCallFull).toHaveBeenCalledTimes(1));

    (instance as any).lastChainPollAt = performance.now();
    (instance as any).lastParticipantsRefreshAt = performance.now();

    (instance as any).e2eWatchdogTick();
    await new Promise((r) => setTimeout(r, 5));
    expect(getGroupCallFull).toHaveBeenCalledTimes(1);
  });

  it('observes an unexpected detached recovery rejection', async() => {
    const {instance} = makeInstance();
    const recoveryError = new Error('unexpected recovery failure');
    vi.spyOn(instance as any, 'recoverConferenceSync').mockRejectedValue(recoveryError);
    const logError = vi.spyOn((instance as any).log, 'error');
    (instance as any).lastChainPollAt = performance.now() - 16000;
    (instance as any).lastParticipantsRefreshAt = performance.now() - 16000;

    (instance as any).e2eWatchdogTick();

    await vi.waitFor(() => expect(logError).toHaveBeenCalledWith(
      'conference watchdog recovery failed',
      recoveryError
    ));
  });

  it('uses monotonic elapsed time when the wall clock moves backward', async() => {
    const wallClock = vi.spyOn(Date, 'now').mockReturnValue(2_000_000_000_000);
    const monotonicClock = vi.spyOn(performance, 'now').mockReturnValue(50_000);
    try {
      const {instance, getGroupCallFull} = makeInstance();
      (instance as any).lastChainPollAt = performance.now();
      (instance as any).lastParticipantsRefreshAt = performance.now();

      wallClock.mockReturnValue(1_000_000_000_000);
      monotonicClock.mockReturnValue(66_000);
      (instance as any).e2eWatchdogTick();

      await vi.waitFor(() => expect(getGroupCallFull).toHaveBeenCalledWith('777', true));
    } finally {
      wallClock.mockRestore();
      monotonicClock.mockRestore();
    }
  });

  it('hydrates the self participant through the existing roster refresh loop', async() => {
    const refreshConferenceParticipants = vi.fn(async() => ({complete: true, userIds: []}));
    const managers: any = {
      appGroupCallsManager: {
        refreshConferenceParticipants,
        getCachedParticipants: vi.fn(() => [])
      },
      appCallsManager: {},
      apiUpdatesManager: {processUpdateMessage: () => {}}
    };
    const instance = new GroupCallInstance({id: '777' as any, chatId: 0 as any, managers});
    (instance as any).connections = {main: {connection: {iceConnectionState: 'connected'}}};
    (instance as any).e2e = {};
    (instance as any).groupCall = FAKE_CALL;
    vi.spyOn(instance as any, 'reconcileConferenceMembership').mockResolvedValue(undefined);

    instance.requestSelfParticipantHydration();
    await vi.waitFor(() => expect(refreshConferenceParticipants).toHaveBeenCalledTimes(1));
    expect(refreshConferenceParticipants).toHaveBeenLastCalledWith('777', {includeSelf: true});

    await (instance as any).refreshConferenceParticipants();
    expect(refreshConferenceParticipants).toHaveBeenLastCalledWith('777', {includeSelf: true});

    instance.participant = {pFlags: {self: true}} as any;
    await (instance as any).refreshConferenceParticipants();
    expect(refreshConferenceParticipants).toHaveBeenLastCalledWith('777', undefined);
    expect((instance as any).selfParticipantHydrationRequested).toBe(false);
  });
});

describe('AppGroupCallsManager.refreshConferenceParticipants — silent-bail signal', () => {
  it('resolves false when the call is not cached (so the watchdog can detect the stall)', async() => {
    const manager = new AppGroupCallsManager();
    Object.assign(manager as any, {
      groupCalls: new Map(),
      log: Object.assign(() => {}, {warn: () => {}, error: () => {}, info: () => {}, debug: () => {}})
    });

    await expect(manager.refreshConferenceParticipants('not-cached' as any)).resolves.toBe(false);
  });
});
