import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const joinMocks = vi.hoisted(() => ({
  processMediaSection: vi.fn(),
  filterServerCodecs: vi.fn(),
  fixLocalOffer: undefined as ReturnType<typeof vi.fn<(...args: any[]) => any>> | undefined
}));

vi.mock('@lib/calls/helpers/processMediaSection', () => ({
  default: joinMocks.processMediaSection
}));

vi.mock('@lib/calls/helpers/filterServerCodecs', () => ({
  default: joinMocks.filterServerCodecs
}));

vi.mock('@lib/calls/helpers/fixLocalOffer', async(importOriginal) => {
  const actual = (await importOriginal<typeof import('@lib/calls/helpers/fixLocalOffer')>()).default;
  return {
    default: (...args: Parameters<typeof actual>) => joinMocks.fixLocalOffer ?
      joinMocks.fixLocalOffer(...args) :
      actual(...args)
  };
});

import sdp from '@/mock/webrtc/sdp';
import CallConnectionInstanceBase from '@lib/calls/callConnectionInstanceBase';
import GroupCallConnectionInstance from '@lib/calls/groupCallConnectionInstance';
import {isSdpSafeConnectionData} from '@lib/calls/helpers/sdpSafety';
import type {UpdateGroupCallConnectionData} from '@lib/calls/types';
import type {GroupCall, Update} from '@layer';
import mockConnectionData from '@/mock/webrtc/data';
import deferred from './helpers/deferred';
import makeSpyLogger from '@/tests/helpers/spyLogger';
import {localOfferWithAudio, mainAudioChannel, makeJoiningGroupCall} from '@/tests/helpers/groupCallJoin';

const validAnswer = JSON.stringify(mockConnectionData);

function activeCall(id: string, accessHash: string): GroupCall.groupCall {
  return {
    _: 'groupCall',
    pFlags: {conference: true},
    id,
    access_hash: accessHash,
    participants_count: 1,
    unmuted_video_limit: 0,
    version: 1
  };
}

function chainUpdate(callId: string, marker: number): Update.updateGroupCallChainBlocks {
  return {
    _: 'updateGroupCallChainBlocks',
    call: {_: 'inputGroupCall', id: callId, access_hash: `hash-${callId}`},
    sub_chain_id: 0,
    blocks: [new Uint8Array([marker])],
    next_offset: marker
  };
}


function makeDirectJoinInstance(
  joinGroupCall: ReturnType<typeof vi.fn>,
  order: string[],
  createConferenceCall = vi.fn()
) {
  const groupCall = {
    id: 'pending',
    groupCall: undefined as GroupCall.groupCall | undefined,
    connections: {main: {description: {audio: undefined as unknown}}},
    toInputGroupCall() {
      return this.groupCall && {
        _: 'inputGroupCall' as const,
        id: this.groupCall.id,
        access_hash: this.groupCall.access_hash
      };
    },
    deliverAcceptedE2eJoinChainBlocks: vi.fn(async() => {
      order.push('chain');
      return true;
    })
  };
  const instance = new GroupCallConnectionInstance({
    streamManager: {} as any,
    log: Object.assign(vi.fn(), {
      warn: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
      bindPrefix: () => vi.fn()
    }) as any,
    groupCall: groupCall as any,
    type: 'main',
    options: {type: 'main'},
    managers: {appGroupCallsManager: {createConferenceCall, joinGroupCall}} as any
  });
  (instance as any).description = {
    entries: [],
    setData: vi.fn(() => order.push('sdp'))
  };
  return {createConferenceCall, groupCall, instance};
}

describe('GroupCallConnectionInstance join error propagation', () => {
  beforeEach(() => {
    joinMocks.processMediaSection.mockReset().mockReturnValue({
      entry: {type: 'audio'},
      media: {mediaType: 'audio'},
      source: 777,
      sourceGroups: undefined,
      params: {_: 'dataJSON', data: validAnswer}
    });
    joinMocks.filterServerCodecs.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('observes a rejected screen sharing sender parameter update', async() => {
    vi.spyOn(CallConnectionInstanceBase.prototype, 'negotiate').mockResolvedValue(undefined);
    const parameterError = new Error('setParameters rejected');
    const warn = vi.fn();
    const sender = {
      getParameters: vi.fn(() => ({encodings: [{active: true}, {active: true}]})),
      setParameters: vi.fn().mockRejectedValue(parameterError)
    };
    const instance = new GroupCallConnectionInstance({
      streamManager: {} as any,
      log: Object.assign(vi.fn(), {warn}) as any,
      groupCall: {} as any,
      type: 'presentation',
      options: {type: 'presentation'},
      managers: {} as any
    });
    (instance as any).connection = {signalingState: 'stable'};
    (instance as any).description = {
      findEntry: (verify: (entry: unknown) => boolean) => {
        const entry = {type: 'video', direction: 'sendonly', transceiver: {sender}};
        return verify(entry) ? entry : undefined;
      }
    };

    await expect(instance.negotiate()).resolves.toBeUndefined();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(
      'setting video sender parameters failed',
      parameterError
    ));
    expect(sender.setParameters).toHaveBeenCalledWith({
      degradationPreference: 'maintain-resolution',
      encodings: [
        {active: true, maxBitrate: 100000, scaleResolutionDownBy: 2},
        {active: true, maxBitrate: 1000000, scaleResolutionDownBy: 1}
      ]
    });
  });

  it('runs a fresh offer when a queued request overlaps a direct negotiation', async() => {
    const {instance} = makeDirectJoinInstance(vi.fn(), []);
    const firstNegotiation = deferred<void>();
    const negotiateInternal = vi.spyOn(instance as any, 'negotiateInternal')
    .mockReturnValueOnce(firstNegotiation.promise)
    .mockResolvedValue(undefined);

    const direct = instance.negotiate();
    const queued = instance.requestNegotiation();
    await vi.waitFor(() => expect(negotiateInternal).toHaveBeenCalledTimes(1));
    firstNegotiation.resolve();

    await Promise.all([direct, queued]);
    expect(negotiateInternal).toHaveBeenCalledTimes(2);
  });

  it('runs exactly one more pass for a request arriving during a queue-owned rerun', async() => {
    const {instance} = makeDirectJoinInstance(vi.fn(), []);
    const firstNegotiation = deferred<void>();
    const secondNegotiation = deferred<void>();
    const negotiateInternal = vi.spyOn(instance as any, 'negotiateInternal')
    .mockReturnValueOnce(firstNegotiation.promise)
    .mockReturnValueOnce(secondNegotiation.promise)
    .mockResolvedValue(undefined);

    const queued = instance.requestNegotiation();
    await vi.waitFor(() => expect(negotiateInternal).toHaveBeenCalledTimes(1));
    expect(instance.requestNegotiation()).toBe(queued);
    firstNegotiation.resolve();

    await vi.waitFor(() => expect(negotiateInternal).toHaveBeenCalledTimes(2));
    expect(instance.requestNegotiation()).toBe(queued);
    secondNegotiation.resolve();

    await queued;
    expect(negotiateInternal).toHaveBeenCalledTimes(3);
  });

  it('accepts a fresh negotiation request after the previous queued pass rejects', async() => {
    const {instance} = makeDirectJoinInstance(vi.fn(), []);
    const negotiationError = new Error('setLocalDescription failed');
    const negotiateInternal = vi.spyOn(instance as any, 'negotiateInternal')
    .mockRejectedValueOnce(negotiationError)
    .mockResolvedValue(undefined);

    await expect(instance.requestNegotiation()).rejects.toBe(negotiationError);
    await expect(instance.requestNegotiation()).resolves.toBeUndefined();

    expect(negotiateInternal).toHaveBeenCalledTimes(2);
  });

  it('rejects negotiation with the original join RPC error', async() => {
    const joinError = Object.assign(new Error('GROUPCALL_INVALID'), {type: 'GROUPCALL_INVALID'});
    const connection = {
      iceConnectionState: 'new',
      iceGatheringState: 'complete',
      signalingState: 'have-local-offer',
      connectionState: 'new',
      createOffer: vi.fn(async() => ({type: 'offer' as const, sdp})),
      setLocalDescription: vi.fn(async() => {}),
      setRemoteDescription: vi.fn(async() => {})
    } as any;
    const log = Object.assign(makeSpyLogger(), {info: vi.fn()});
    const instance = new GroupCallConnectionInstance({
      connection,
      streamManager: {} as any,
      log,
      groupCall: {id: '700'} as any,
      type: 'main',
      options: {type: 'main', isMuted: true, joinVideo: false},
      managers: {} as any
    });
    (instance as any).description = {
      getEntryByMid: vi.fn(() => ({source: undefined}))
    };
    vi.spyOn(instance as any, 'invokeGroupCallConnection').mockRejectedValue(joinError);

    await expect(instance.negotiate()).rejects.toBe(joinError);
    expect(connection.setLocalDescription).toHaveBeenCalledTimes(1);
    expect(connection.setRemoteDescription).not.toHaveBeenCalled();
  });

  it('promotes, commits and replays only the accepted call before activation', async() => {
    const order: string[] = [];
    const chainRace = Object.assign(new Error('CONF_WRITE_CHAIN_INVALID'), {type: 'CONF_WRITE_CHAIN_INVALID'});
    const resolved = activeCall('700', '701');
    const relevantChain = chainUpdate('700', 1);
    const foreignChain = chainUpdate('999', 1);
    const accepted = Object.assign({
      _: 'updateGroupCallConnection' as const,
      pFlags: {},
      params: {_: 'dataJSON' as const, data: validAnswer}
    }, {
      acceptedCallInput: {_: 'inputGroupCall' as const, id: resolved.id, access_hash: resolved.access_hash},
      resolvedCallId: resolved.id,
      resolvedAccessHash: resolved.access_hash,
      resolvedGroupCall: resolved,
      resolvedChainUpdates: [foreignChain, relevantChain]
    });
    const joinGroupCall = vi.fn()
    .mockImplementationOnce(async() => {
      order.push('rpc-rejected');
      throw chainRace;
    })
    .mockImplementationOnce(async() => {
      order.push('rpc-accepted');
      return accepted;
    });
    const {groupCall, instance} = makeDirectJoinInstance(joinGroupCall, order);
    const rebuiltBlock = new Uint8Array([8]);

    await (instance as any).invokeGroupCallConnection({} as any, [{} as any], {
      type: 'main',
      e2eCallInput: {_: 'inputGroupCallSlug', slug: 'invite'},
      e2eBlock: new Uint8Array([7]),
      e2eRebuildBlock: vi.fn(async() => {
        order.push('rebuild');
        return rebuiltBlock;
      }),
      e2eCommitRebuiltBlock: vi.fn(async() => {
        expect(groupCall.id).toBe('700');
        expect(groupCall.groupCall).toBe(resolved);
        order.push('commit');
      }),
      e2eActivate: vi.fn(async() => {
        order.push('activate');
      })
    });

    expect(instance.joinAccepted).toBe(true);
    expect(instance.acceptedCallInput).toEqual({
      _: 'inputGroupCall',
      id: resolved.id,
      access_hash: resolved.access_hash
    });
    expect(joinGroupCall).toHaveBeenCalledTimes(2);
    expect((joinGroupCall.mock.calls[1][2] as any).e2eBlock).toBe(rebuiltBlock);
    expect(order).toEqual([
      'rpc-rejected',
      'rebuild',
      'rpc-accepted',
      'commit',
      'chain',
      'activate',
      'sdp'
    ]);
    expect(groupCall.deliverAcceptedE2eJoinChainBlocks).toHaveBeenCalledWith(
      relevantChain.sub_chain_id,
      relevantChain.blocks,
      relevantChain.next_offset
    );
  });

  it('replays an accepted canonical join slice before activation', async() => {
    const order: string[] = [];
    const resolved = activeCall('pending', '701');
    const relevantChain = chainUpdate('pending', 1);
    const accepted = Object.assign({
      _: 'updateGroupCallConnection' as const,
      pFlags: {},
      params: {_: 'dataJSON' as const, data: validAnswer}
    }, {
      acceptedCallInput: {_: 'inputGroupCall' as const, id: resolved.id, access_hash: resolved.access_hash},
      resolvedCallId: resolved.id,
      resolvedAccessHash: resolved.access_hash,
      resolvedGroupCall: resolved,
      resolvedChainUpdates: [relevantChain]
    });
    const joinGroupCall = vi.fn(async() => {
      order.push('rpc-accepted');
      return accepted;
    });
    const {groupCall, instance} = makeDirectJoinInstance(joinGroupCall, order);

    await (instance as any).invokeGroupCallConnection({} as any, [{} as any], {
      type: 'main',
      e2eBlock: new Uint8Array([7]),
      e2eActivate: vi.fn(async() => {
        order.push('activate');
      })
    });

    expect(order).toEqual(['rpc-accepted', 'chain', 'activate', 'sdp']);
    expect(groupCall.deliverAcceptedE2eJoinChainBlocks).toHaveBeenCalledWith(
      relevantChain.sub_chain_id,
      relevantChain.blocks,
      relevantChain.next_offset
    );
  });

  it('routes a fresh start through atomic create', async() => {
    const order: string[] = [];
    const resolved = activeCall('700', '701');
    const relevantChain = chainUpdate('700', 1);
    const accepted = {
      _: 'updateGroupCallConnection' as const,
      pFlags: {},
      params: {_: 'dataJSON' as const, data: validAnswer},
      acceptedCallInput: {_: 'inputGroupCall' as const, id: resolved.id, access_hash: resolved.access_hash},
      resolvedCallId: resolved.id,
      resolvedAccessHash: resolved.access_hash,
      resolvedGroupCall: resolved,
      resolvedChainUpdates: [relevantChain]
    };
    const joinGroupCall = vi.fn();
    const createConferenceCall = vi.fn(async() => {
      order.push('create-accepted');
      return accepted;
    });
    const {groupCall, instance} = makeDirectJoinInstance(joinGroupCall, order, createConferenceCall);

    await (instance as any).invokeGroupCallConnection({} as any, [{} as any], {
      type: 'main',
      e2eCreateConference: true,
      e2ePublicKey: new Uint8Array(32),
      e2eBlock: new Uint8Array([7]),
      e2eActivate: vi.fn(async() => {
        order.push('activate');
      })
    });

    expect(createConferenceCall).toHaveBeenCalledTimes(1);
    expect(joinGroupCall).not.toHaveBeenCalled();
    expect(instance.joinAccepted).toBe(true);
    expect(groupCall.id).toBe(resolved.id);
    expect(order).toEqual(['create-accepted', 'chain', 'activate', 'sdp']);
  });

  it('does not rebuild or retry an atomic create after a chain rejection', async() => {
    const order: string[] = [];
    const chainError = Object.assign(new Error('CONF_WRITE_CHAIN_INVALID'), {
      type: 'CONF_WRITE_CHAIN_INVALID'
    });
    const joinGroupCall = vi.fn();
    const createConferenceCall = vi.fn().mockRejectedValue(chainError);
    const {instance} = makeDirectJoinInstance(joinGroupCall, order, createConferenceCall);
    const rebuild = vi.fn(async() => new Uint8Array([8]));

    await expect((instance as any).invokeGroupCallConnection({} as any, [{} as any], {
      type: 'main',
      e2eCreateConference: true,
      e2ePublicKey: new Uint8Array(32),
      e2eBlock: new Uint8Array([7]),
      e2eRebuildBlock: rebuild
    })).rejects.toBe(chainError);

    expect(createConferenceCall).toHaveBeenCalledTimes(1);
    expect(joinGroupCall).not.toHaveBeenCalled();
    expect(rebuild).not.toHaveBeenCalled();
    expect(instance.joinAccepted).toBe(false);
  });

  it.each([
    {order: 'older then newer', markers: [1, 2]},
    {order: 'newer then older', markers: [2, 1]}
  ])('rejects ambiguous accepted same-subchain slices in $order order before replay', async({markers}) => {
    const order: string[] = [];
    const resolved = activeCall('pending', '701');
    const accepted = Object.assign({
      _: 'updateGroupCallConnection' as const,
      pFlags: {},
      params: {_: 'dataJSON' as const, data: validAnswer}
    }, {
      acceptedCallInput: {_: 'inputGroupCall' as const, id: resolved.id, access_hash: resolved.access_hash},
      resolvedCallId: resolved.id,
      resolvedAccessHash: resolved.access_hash,
      resolvedGroupCall: resolved,
      resolvedChainUpdates: markers.map((marker) => chainUpdate('pending', marker))
    });
    const joinGroupCall = vi.fn(async() => {
      order.push('rpc-accepted');
      return accepted;
    });
    const {groupCall, instance} = makeDirectJoinInstance(joinGroupCall, order);
    const activate = vi.fn(async() => {
      order.push('activate');
    });

    await expect((instance as any).invokeGroupCallConnection({} as any, [{} as any], {
      type: 'main',
      e2eBlock: new Uint8Array([7]),
      e2eActivate: activate
    })).rejects.toThrow('Conference join response contained multiple chain slices for one subchain');

    expect(instance.joinAccepted).toBe(true);
    expect(groupCall.deliverAcceptedE2eJoinChainBlocks).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
    expect(order).toEqual(['rpc-accepted']);
  });

  it('never commits or activates after a rejected join RPC', async() => {
    const order: string[] = [];
    const joinError = Object.assign(new Error('GROUPCALL_INVALID'), {type: 'GROUPCALL_INVALID'});
    const joinGroupCall = vi.fn(async() => {
      throw joinError;
    });
    const {instance} = makeDirectJoinInstance(joinGroupCall, order);
    const commit = vi.fn(async() => {});
    const activate = vi.fn(async() => {});

    await expect((instance as any).invokeGroupCallConnection({} as any, [{} as any], {
      type: 'main',
      e2eCallInput: {_: 'inputGroupCallSlug', slug: 'invite'},
      e2eBlock: new Uint8Array([7]),
      e2eRebuildBlock: vi.fn(async() => new Uint8Array([8])),
      e2eCommitRebuiltBlock: commit,
      e2eActivate: activate
    })).rejects.toBe(joinError);

    expect(instance.joinAccepted).toBe(false);
    expect(commit).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
  });

  it('does not continue SDP when post-accept e2e activation rejects', async() => {
    const order: string[] = [];
    const resolved = activeCall('700', '701');
    const accepted = {
      _: 'updateGroupCallConnection' as const,
      pFlags: {},
      params: {_: 'dataJSON' as const, data: validAnswer},
      acceptedCallInput: {_: 'inputGroupCall' as const, id: resolved.id, access_hash: resolved.access_hash},
      resolvedCallId: resolved.id,
      resolvedAccessHash: resolved.access_hash,
      resolvedGroupCall: resolved
    };
    const joinGroupCall = vi.fn(async() => accepted);
    const {instance} = makeDirectJoinInstance(joinGroupCall, order);
    const activationError = new Error('buffered accepted block failed');

    await expect((instance as any).invokeGroupCallConnection({} as any, [{} as any], {
      type: 'main',
      e2eBlock: new Uint8Array([7]),
      e2eActivate: vi.fn(async() => {
        throw activationError;
      })
    })).rejects.toBe(activationError);

    expect(instance.joinAccepted).toBe(true);
    expect(instance.acceptedCallInput).toEqual(accepted.acceptedCallInput);
    expect(joinGroupCall).toHaveBeenCalledTimes(1);
    expect(order).not.toContain('sdp');
  });
});

describe('GroupCallConnectionInstance connection data validation', () => {
  function answer(): UpdateGroupCallConnectionData {
    return JSON.parse(JSON.stringify(mockConnectionData));
  }

  function makeInstance(rawAnswer: string) {
    const connection = {
      iceConnectionState: 'new',
      iceGatheringState: 'complete',
      signalingState: 'have-local-offer',
      connectionState: 'new',
      createOffer: vi.fn(async() => ({type: 'offer' as const, sdp: 'v=0'})),
      setLocalDescription: vi.fn(async() => {}),
      setRemoteDescription: vi.fn(async() => {})
    } as any;
    const {instance, joinGroupCall} = makeJoiningGroupCall(connection, rawAnswer);
    const description = {
      entries: [] as unknown[],
      getEntryByMid: vi.fn(() => ({source: undefined, shouldBeSkipped: () => false})),
      setData: vi.fn(),
      generateSdp: vi.fn(() => 'v=0'),
      deleteEntry: vi.fn()
    };
    (instance as any).description = description;
    return {connection, description, instance, joinGroupCall};
  }

  beforeEach(() => {
    joinMocks.processMediaSection.mockReset().mockReturnValue(mainAudioChannel());
    joinMocks.filterServerCodecs.mockReset();
    joinMocks.fixLocalOffer = vi.fn(localOfferWithAudio);
  });

  afterEach(() => {
    joinMocks.fixLocalOffer = undefined;
    vi.restoreAllMocks();
  });

  it('accepts the shape the SFU really answers with', async() => {
    expect(isSdpSafeConnectionData(answer())).toBe(true);
    const {connection, description, instance} = makeInstance(JSON.stringify(answer()));

    await expect(instance.negotiate()).resolves.toBeUndefined();

    expect(description.setData).toHaveBeenCalledTimes(1);
    expect(connection.setRemoteDescription).toHaveBeenCalledTimes(1);
  });

  it('rejects a CRLF in transport.ufrag before setRemoteDescription', async() => {
    const data = answer();
    data.transport.ufrag = 'abcd\r\na=candidate:1 1 udp 1 203.0.113.1 9 typ host';
    const {connection, description, instance, joinGroupCall} = makeInstance(JSON.stringify(data));

    await expect(instance.negotiate()).rejects.toThrow('Invalid group call connection data');

    expect(joinGroupCall).toHaveBeenCalledTimes(1);
    expect(description.setData).not.toHaveBeenCalled();
    expect(joinMocks.filterServerCodecs).not.toHaveBeenCalled();
    expect(connection.setRemoteDescription).not.toHaveBeenCalled();
  });

  it('rejects a non-array payload-types before setRemoteDescription', async() => {
    const data = answer();
    (data.audio as any)['payload-types'] = {id: 111, name: 'opus\r\n', clockrate: 48000};
    const {connection, description, instance} = makeInstance(JSON.stringify(data));

    await expect(instance.negotiate()).rejects.toThrow('Invalid group call connection data');

    expect(description.setData).not.toHaveBeenCalled();
    expect(connection.setRemoteDescription).not.toHaveBeenCalled();
  });

  it('hands the remote entries its answer rejects to the call, which frees their playback', async() => {
    const {connection, description, instance} = makeInstance(JSON.stringify(answer()));
    connection.iceConnectionState = 'connected';
    const leftEntry = {mid: '1', type: 'audio', source: 500, shouldBeSkipped: () => true};
    const keptEntry = {mid: '0', type: 'audio', source: 1, shouldBeSkipped: (): boolean => false};
    description.getEntryByMid = vi.fn((mid: string) => mid === '1' ? leftEntry : keptEntry) as any;
    joinMocks.fixLocalOffer!.mockImplementation(({offer}) => ({
      offer,
      sdp: {media: [{mediaType: 'audio', isSending: true, mid: '0'}, {mediaType: 'audio', isSending: false, mid: '1'}], bundle: ['0', '1']}
    }));
    const releaseRemovedEntries = vi.fn();
    (instance as any).groupCall.releaseRemovedEntries = releaseRemovedEntries;

    await expect(instance.negotiate()).resolves.toBeUndefined();

    expect(description.deleteEntry).toHaveBeenCalledWith(leftEntry);
    expect(releaseRemovedEntries).toHaveBeenCalledWith([leftEntry]);
  });

  it('rejects an answer that is not JSON at all', async() => {
    const {connection, instance} = makeInstance('{"transport":');

    await expect(instance.negotiate()).rejects.toThrow('Invalid group call connection data');

    expect(connection.setRemoteDescription).not.toHaveBeenCalled();
  });
});
