import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  appSettings: {callDevices: {cameraId: '', microphoneId: ''}} as {callDevices: Record<string, string>},
  getStream: vi.fn()
}));

vi.mock('@stores/appSettings', () => ({appSettings: mocks.appSettings}));
vi.mock('@lib/calls/helpers/getStream', () => ({default: mocks.getStream}));

import filterServerCodecs from '@lib/calls/helpers/filterServerCodecs';
import {
  isSdpSafeConnectionData,
  isSdpSafeContents,
  isSdpSafeSetup,
  isSdpSafeSourceGroups,
  isSdpSafeString
} from '@lib/calls/helpers/sdpSafety';
import {parseSdpSections} from '@lib/calls/p2P/sdpCommon';
import {
  getP2pVideoConstraints,
  getUserStream,
  parseInitialSetup,
  toSectionPayloadTypes,
  tryAddCandidate
} from '@lib/calls/p2P/utils';
import {parseSdp} from '@lib/calls/sdp/utils';
import {P2PSsrcEntry, SDPBuilder} from '@lib/calls/sdpBuilder';
import StringFromLineBuilder from '@lib/calls/stringFromLineBuilder';
import {PayloadType, UpdateGroupCallConnectionData} from '@lib/calls/types';
import data from '@/mock/webrtc/data';
import {P2P_MIDS, REMOTE_SETUP, setupOnlyP2pSdpOptions} from '@/tests/helpers/p2pSdp';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SDP safety and InitialSetup injection checks', () => {
  const setup = (over: any = {}) => ({
    '@type': 'InitialSetup' as const,
    ufrag: 'abcd',
    pwd: 'secret',
    renomination: false,
    fingerprints: [{hash: 'sha-256', fingerprint: 'AA:BB', setup: 'active'}],
    ...over
  });

  const content = (over: any = {}) => ({
    type: 'audio',
    ssrc: '1234',
    ssrcGroups: [{semantics: 'FID', ssrcs: ['1234', 5678]}],
    payloadTypes: [{
      id: 111,
      name: 'opus',
      clockrate: 48000,
      channels: 2,
      feedbackTypes: [{type: 'transport-cc'}],
      parameters: {minptime: 10, useinbandfec: '1'}
    }],
    rtpExtensions: [{id: 1, uri: 'urn:ietf:params:rtp-hdrext:ssrc-audio-level'}],
    ...over
  });

  const transport = (over: any = {}) => ({
    ufrag: 'abcd',
    pwd: 'secret',
    'rtcp-mux': true,
    fingerprints: [{hash: 'sha-256', fingerprint: 'AA:BB', setup: 'passive'}],
    candidates: [{
      foundation: '1',
      component: '1',
      protocol: 'udp',
      priority: '2130706431',
      ip: '203.0.113.9',
      port: '3478',
      type: 'host',
      generation: '0',
      id: 'c1',
      network: '1'
    }],
    ...over
  });

  const connectionData = (over: any = {}) => ({
    transport: transport(),
    audio: {
      'payload-types': [{
        id: 111,
        name: 'opus',
        clockrate: 48000,
        channels: 2,
        parameters: {minptime: 10},
        'rtcp-fbs': [{type: 'transport-cc'}]
      }],
      'rtp-hdrexts': [{id: 1, uri: 'urn:ietf:params:rtp-hdrext:ssrc-audio-level'}]
    },
    video: {
      endpoint: 'ep1',
      'payload-types': [{id: 96, name: 'VP8', clockrate: 90000, parameters: [], 'rtcp-fbs': [{type: 'ccm', subtype: 'fir'}]}],
      'rtp-hdrexts': [],
      server_sources: [1, 2]
    },
    ...over
  });

  const payloadType = (over: any = {}) => ({id: 111, name: 'opus', clockrate: 48000, ...over});

  describe('isSdpSafeString', () => {
    it('accepts ordinary values', () => {
      expect(isSdpSafeString('sha-256')).toBe(true);
      expect(isSdpSafeString('')).toBe(true);
    });

    it('rejects non-strings before interpolation can coerce them', () => {
      expect(isSdpSafeString(undefined)).toBe(false);
      expect(isSdpSafeString(null)).toBe(false);
      expect(isSdpSafeString(123)).toBe(false);
      expect(isSdpSafeString({value: 'safe'})).toBe(false);
      expect(isSdpSafeString(['safe'])).toBe(false);
    });

    it('rejects every line terminator', () => {
      expect(isSdpSafeString('a\rb')).toBe(false);
      expect(isSdpSafeString('a\nb')).toBe(false);
      expect(isSdpSafeString('a\r\nb')).toBe(false);
      expect(isSdpSafeString('a\0b')).toBe(false);
    });
  });

  describe('isSdpSafeSetup', () => {
    it('accepts a well-formed setup', () => {
      expect(isSdpSafeSetup(setup() as any)).toBe(true);
    });

    it('rejects an injected ufrag', () => {
      expect(isSdpSafeSetup(setup({ufrag: 'x\r\na=candidate:evil'}) as any)).toBe(false);
    });

    it('rejects an injected ufrag hidden in a JSON array', () => {
      // Array#toString produces the payload verbatim during template interpolation.
      expect(isSdpSafeSetup(setup({ufrag: ['x\r\na=candidate:evil']}) as any)).toBe(false);
    });

    it('rejects an injected pwd', () => {
      expect(isSdpSafeSetup(setup({pwd: 'p\r\na=setup:actpass'}) as any)).toBe(false);
    });

    it('rejects injection through any fingerprint field', () => {
      expect(isSdpSafeSetup(setup({
        fingerprints: [{hash: 'sha-256\r\na=x:1', fingerprint: 'AA', setup: 'active'}]
      }) as any)).toBe(false);
      expect(isSdpSafeSetup(setup({
        fingerprints: [{hash: 'sha-256', fingerprint: 'AA\r\na=x:1', setup: 'active'}]
      }) as any)).toBe(false);
      expect(isSdpSafeSetup(setup({
        fingerprints: [{hash: 'sha-256', fingerprint: 'AA', setup: 'active\r\na=x:1'}]
      }) as any)).toBe(false);
    });

    it('checks every fingerprint, not just the first', () => {
      expect(isSdpSafeSetup(setup({
        fingerprints: [
          {hash: 'sha-256', fingerprint: 'AA', setup: 'active'},
          {hash: 'sha-256', fingerprint: 'BB\r\na=x:1', setup: 'active'}
        ]
      }) as any)).toBe(false);
    });

    it('requires the complete runtime InitialSetup shape', () => {
      expect(isSdpSafeSetup(setup({ufrag: undefined}) as any)).toBe(false);
      expect(isSdpSafeSetup(setup({pwd: {value: 'secret'}}) as any)).toBe(false);
      expect(isSdpSafeSetup(setup({renomination: 'false'}) as any)).toBe(false);
      expect(isSdpSafeSetup(setup({fingerprints: undefined}) as any)).toBe(false);
      expect(isSdpSafeSetup(setup({fingerprints: []}) as any)).toBe(false);
      expect(isSdpSafeSetup(setup({fingerprints: ['sha-256']}) as any)).toBe(false);
      expect(isSdpSafeSetup({...setup(), '@type': 'Candidates'} as any)).toBe(false);
    });

    it('rejects non-string fingerprint fields', () => {
      expect(isSdpSafeSetup(setup({
        fingerprints: [{hash: ['sha-256\r\na=x:1'], fingerprint: 'AA', setup: 'active'}]
      }) as any)).toBe(false);
      expect(isSdpSafeSetup(setup({
        fingerprints: [{hash: 'sha-256', fingerprint: {value: 'AA'}, setup: 'active'}]
      }) as any)).toBe(false);
    });
  });

  describe('SDPBuilder InitialSetup boundary', () => {
    it('refuses an unsafe setup even when a caller bypasses CallInstance', () => {
      const malicious = setup({ufrag: ['x\r\na=candidate:evil']});
      expect(() => SDPBuilder.fromP2p(setupOnlyP2pSdpOptions(malicious))).toThrow(/Invalid P2P transport setup/);
    });
  });

  describe('isSdpSafeContents (1-on-1 NegotiateChannels)', () => {
    it('accepts a normal contents list', () => {
      expect(isSdpSafeContents([content(), content({type: 'video', ssrc: 42, ssrcGroups: undefined})])).toBe(true);
    });

    it('accepts what tgcalls actually emits: empty subtype, zero channels, empty group list', () => {
      expect(isSdpSafeContents([content({
        ssrcGroups: [],
        payloadTypes: [
          payloadType({feedbackTypes: [{type: 'transport-cc', subtype: ''}]}),
          payloadType({id: 9, name: 'G722', clockrate: 8000, channels: 0})
        ]
      })])).toBe(true);
    });

    it('rejects a line break in any interpolated string', () => {
      expect(isSdpSafeContents([content({payloadTypes: [payloadType({name: 'opus\r\na=candidate:evil'})]})])).toBe(false);
      expect(isSdpSafeContents([content({rtpExtensions: [{id: 1, uri: 'urn:x\n'}]})])).toBe(false);
      expect(isSdpSafeContents([content({ssrcGroups: [{semantics: 'FID\r', ssrcs: [1]}]})])).toBe(false);
      expect(isSdpSafeContents([content({payloadTypes: [payloadType({parameters: {'a\nb': 1}})]})])).toBe(false);
      expect(isSdpSafeContents([content({payloadTypes: [payloadType({parameters: {apt: '96\r\na=x'}})]})])).toBe(false);
      expect(isSdpSafeContents([content({payloadTypes: [payloadType({feedbackTypes: [{type: 'nack', subtype: 'pli\n'}]})]})])).toBe(false);
    });

    it('rejects values that would stringify to something else', () => {
      expect(isSdpSafeContents([content({ssrc: ['1\r\na=x']})])).toBe(false);
      expect(isSdpSafeContents([content({ssrc: 'abc'})])).toBe(false);
      expect(isSdpSafeContents([content({payloadTypes: [payloadType({id: '111'})]})])).toBe(false);
      expect(isSdpSafeContents([content({payloadTypes: [payloadType({id: 300})]})])).toBe(false);
      expect(isSdpSafeContents([content({payloadTypes: [payloadType({name: ['opus']})]})])).toBe(false);
      expect(isSdpSafeContents([content({payloadTypes: [payloadType({clockrate: '48000'})]})])).toBe(false);
      expect(isSdpSafeContents([content({type: 'application'})])).toBe(false);
      expect(isSdpSafeContents([content({rtpExtensions: {id: 1, uri: 'x'}})])).toBe(false);
      expect(isSdpSafeContents({length: 1})).toBe(false);
      expect(isSdpSafeContents(undefined)).toBe(false);
    });

    it('bounds every list', () => {
      expect(isSdpSafeContents(new Array(9).fill(content()))).toBe(false);
      expect(isSdpSafeContents([content({payloadTypes: new Array(65).fill(payloadType())})])).toBe(false);
      expect(isSdpSafeContents([content({rtpExtensions: new Array(33).fill({id: 1, uri: 'x'})})])).toBe(false);
      expect(isSdpSafeContents([content({ssrcGroups: [{semantics: 'SIM', ssrcs: new Array(9).fill(1)}]})])).toBe(false);
    });
  });

  describe('isSdpSafeConnectionData (group call join answer)', () => {
    it('accepts a normal answer', () => {
      expect(isSdpSafeConnectionData(connectionData())).toBe(true);
    });

    it('accepts the audio-less presentation answer and a candidate-less transport', () => {
      const data = connectionData({transport: transport({candidates: undefined})});
      delete data.audio;
      expect(isSdpSafeConnectionData(data)).toBe(true);
    });

    it('rejects a line break anywhere in the transport', () => {
      expect(isSdpSafeConnectionData(connectionData({transport: transport({ufrag: 'a\r\na=ice-lite'})}))).toBe(false);
      expect(isSdpSafeConnectionData(connectionData({transport: transport({pwd: 'p\n'})}))).toBe(false);
      expect(isSdpSafeConnectionData(connectionData({
        transport: transport({fingerprints: [{hash: 'sha-256', fingerprint: 'AA\r\na=x', setup: 'passive'}]})
      }))).toBe(false);
      expect(isSdpSafeConnectionData(connectionData({
        transport: transport({fingerprints: [{hash: 'sha-256', fingerprint: 'AA:BB', setup: 'evil'}]})
      }))).toBe(false);
      expect(isSdpSafeConnectionData(connectionData({transport: transport({fingerprints: []})}))).toBe(false);
      expect(isSdpSafeConnectionData(connectionData({
        transport: transport({candidates: [{...transport().candidates[0], ip: '1.2.3.4\r\na=x'}]})
      }))).toBe(false);
    });

    it('requires every candidate field the builder emits and bounds the list', () => {
      const {port, ...withoutPort} = transport().candidates[0];
      expect(isSdpSafeConnectionData(connectionData({transport: transport({candidates: [withoutPort]})}))).toBe(false);
      const {id, network, ...withoutOptional} = transport().candidates[0];
      expect(isSdpSafeConnectionData(connectionData({transport: transport({candidates: [withoutOptional]})}))).toBe(true);
      expect(isSdpSafeConnectionData(connectionData({
        transport: transport({candidates: new Array(65).fill(transport().candidates[0])})
      }))).toBe(false);
    });

    it('rejects codec tables the builder cannot emit', () => {
      const audio = connectionData().audio;
      expect(isSdpSafeConnectionData(connectionData({audio: {...audio, 'payload-types': undefined}}))).toBe(false);
      expect(isSdpSafeConnectionData(connectionData({audio: {...audio, 'rtp-hdrexts': {}}}))).toBe(false);
      expect(isSdpSafeConnectionData(connectionData({
        audio: {...audio, 'payload-types': [payloadType({name: 'opus\r\na=x'})]}
      }))).toBe(false);
      expect(isSdpSafeConnectionData(connectionData({
        audio: {...audio, 'payload-types': [payloadType({parameters: 'minptime=10'})]}
      }))).toBe(false);
      expect(isSdpSafeConnectionData(connectionData({
        video: {...connectionData().video, endpoint: 'ep\n'}
      }))).toBe(false);
      expect(isSdpSafeConnectionData(connectionData({
        video: {...connectionData().video, server_sources: ['1\r\n']}
      }))).toBe(false);
      expect(isSdpSafeConnectionData(connectionData({screencast: 'none'}))).toBe(false);
    });

    it('rejects anything that is not the answer object', () => {
      expect(isSdpSafeConnectionData(undefined)).toBe(false);
      expect(isSdpSafeConnectionData('{')).toBe(false);
      expect(isSdpSafeConnectionData({})).toBe(false);
    });
  });

  describe('isSdpSafeSourceGroups (participant video)', () => {
    it('accepts FID / SIM groups', () => {
      expect(isSdpSafeSourceGroups([
        {_: 'groupCallParticipantVideoSourceGroup', semantics: 'SIM', sources: [1, 2, 3]},
        {_: 'groupCallParticipantVideoSourceGroup', semantics: 'FID', sources: [1, 4]}
      ])).toBe(true);
    });

    it('accepts the signed int32 form the server uses for sources', () => {
      expect(isSdpSafeSourceGroups([{semantics: 'FID', sources: [-1284067001, 211367753]}])).toBe(true);
      expect(isSdpSafeConnectionData(connectionData({
        video: {...connectionData().video, server_sources: [-1284067001]}
      }))).toBe(true);
    });

    it('rejects a semantics with a line break or a source that is not an SSRC', () => {
      expect(isSdpSafeSourceGroups([{semantics: 'FID\r\na=x', sources: [1]}])).toBe(false);
      expect(isSdpSafeSourceGroups([{semantics: 'FID', sources: ['1\r\na=x']}])).toBe(false);
      expect(isSdpSafeSourceGroups([{semantics: 'FID', sources: [1.5]}])).toBe(false);
      expect(isSdpSafeSourceGroups([{semantics: 'FID', sources: [-(2 ** 31) - 1]}])).toBe(false);
      expect(isSdpSafeSourceGroups([{semantics: 'FID', sources: [2 ** 32]}])).toBe(false);
      expect(isSdpSafeSourceGroups([{semantics: 'FID'}])).toBe(false);
    });

    it('bounds the groups', () => {
      expect(isSdpSafeSourceGroups(new Array(9).fill({semantics: 'SIM', sources: [1]}))).toBe(false);
      expect(isSdpSafeSourceGroups(undefined)).toBe(false);
    });
  });
});

describe('Firefox call SDP compatibility', () => {
  const sdp = (...lines: string[]) => new StringFromLineBuilder().add(...lines).finalize();
  const linesOf = (text: string, prefix: string) => text.split('\r\n').filter((line) => line.startsWith(prefix));
  const SESSION = ['v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=-', 't=0 0'];

  describe('a Firefox answer to a re-offer', () => {
    const section = (mid: string, setup: string, mediaLine: string, rtpmap: string, direction: string) => [
      mediaLine,
      'c=IN IP4 0.0.0.0',
      `a=mid:${mid}`,
      'a=ice-ufrag:ufrag',
      'a=ice-pwd:password',
      `a=setup:${setup}`,
      `a=${direction}`,
      rtpmap
    ];
    const addedVideo = (mid: string) => section(mid, 'active', 'm=video 9 UDP/TLS/RTP/SAVPF 120', 'a=rtpmap:120 VP8/90000', 'recvonly');

    const answer = sdp(
      ...SESSION,
      'a=fingerprint:sha-256 AA:BB:CC',
      'a=group:BUNDLE 0 1 2',
      ...section('0', 'passive', 'm=audio 9 UDP/TLS/RTP/SAVPF 109', 'a=rtpmap:109 opus/48000/2', 'sendrecv'),
      ...addedVideo('1'),
      ...addedVideo('2')
    );

    it('hands the peer one fingerprint with the role of the transport', () => {
      expect(parseInitialSetup(answer).fingerprints).toEqual([
        {hash: 'sha-256', setup: 'passive', fingerprint: 'AA:BB:CC'}
      ]);
    });
  });

  describe('a peer that lists a role per section', () => {
    it('gets one fingerprint and one role in each section, the first it lists', () => {
      const fingerprint = '11:22:33';
      const built = SDPBuilder.fromP2p(setupOnlyP2pSdpOptions({
        '@type': 'InitialSetup',
        ufrag: 'ufrag',
        pwd: 'password',
        renomination: false,
        fingerprints: [
          {hash: 'sha-256', fingerprint, setup: 'passive'},
          {hash: 'sha-256', fingerprint, setup: 'active'}
        ]
      }));

      expect(linesOf(built, 'a=fingerprint:')).toEqual([`a=fingerprint:sha-256 ${fingerprint}`]);
      expect(linesOf(built, 'a=setup:')).toEqual(['a=setup:passive']);
    });
  });

  describe('a section\'s codecs', () => {
    const sectionOf = (...lines: string[]) => parseSdpSections(sdp(
      ...SESSION,
      ...lines
    )).find((section) => section.kind !== 'session')!;

    const section = sectionOf(
      'm=video 9 UDP/TLS/RTP/SAVPF 96 97 98',
      'c=IN IP4 0.0.0.0',
      'a=mid:5',
      'a=rtpmap:96 VP8/90000',
      'a=rtpmap:97 rtx/90000',
      'a=fmtp:97 apt=96',
      'a=rtpmap:98 VP9/90000'
    );

    it('are written under the numbers the section gives them, a codec it lacks left out', () => {
      const list: PayloadType[] = [
        {id: 120, name: 'VP8', clockrate: 90000},
        {id: 124, name: 'rtx', clockrate: 90000, parameters: {apt: 120}},
        {id: 121, name: 'VP9', clockrate: 90000},
        {id: 99, name: 'AV1', clockrate: 90000}
      ];

      expect(toSectionPayloadTypes(list, section)).toEqual([
        {id: 96, name: 'VP8', clockrate: 90000},
        {id: 97, name: 'rtx', clockrate: 90000, parameters: {apt: 96}},
        {id: 98, name: 'VP9', clockrate: 90000}
      ]);
    });

    it('stay as they are where the numbers agree', () => {
      const list: PayloadType[] = [
        {id: 96, name: 'VP8', clockrate: 90000},
        {id: 97, name: 'rtx', clockrate: 90000, parameters: {apt: 96}}
      ];

      expect(toSectionPayloadTypes(list, section)).toEqual(list);
    });

    it('never put two of one format on one number', () => {
      const h264 = {'profile-level-id': '42e01f', 'packetization-mode': '1'};
      const list: PayloadType[] = [
        {id: 102, name: 'H264', clockrate: 90000, parameters: h264, 'rtcp-fbs': [{type: 'nack'}]},
        {id: 104, name: 'H264', clockrate: 90000, parameters: h264}
      ];

      const mapped = toSectionPayloadTypes(list, sectionOf(
        'm=video 9 UDP/TLS/RTP/SAVPF 104',
        'c=IN IP4 0.0.0.0',
        'a=mid:5',
        'a=rtpmap:104 H264/90000',
        'a=fmtp:104 profile-level-id=42e01f;packetization-mode=1'
      ));

      expect(mapped).toEqual([{id: 104, name: 'H264', clockrate: 90000, parameters: h264}]);
    });

    it('leave none where the section has no codec in common', () => {
      expect(toSectionPayloadTypes([{id: 102, name: 'H264', clockrate: 90000}], section)).toEqual([]);
    });

    it('leave none where only FEC is in common', () => {
      const withRed = sectionOf(
        'm=video 9 UDP/TLS/RTP/SAVPF 96 122',
        'c=IN IP4 0.0.0.0',
        'a=mid:5',
        'a=rtpmap:96 VP8/90000',
        'a=rtpmap:122 red/90000'
      );

      expect(toSectionPayloadTypes([
        {id: 102, name: 'H264', clockrate: 90000},
        {id: 122, name: 'red', clockrate: 90000}
      ], withRed)).toEqual([]);
    });

    it('associate an RTX anew, whatever case its key is in', () => {
      const list: PayloadType[] = [
        {id: 120, name: 'VP8', clockrate: 90000},
        {id: 124, name: 'rtx', clockrate: 90000, parameters: {APT: 120}}
      ];

      expect(toSectionPayloadTypes(list, section)[1].parameters).toEqual({apt: 96});
    });

    it('reject their section in an answer when there is none in common', () => {
      const localOffer = parseSdpSections(sdp(
        ...SESSION,
        'a=group:BUNDLE 0 1',
        'm=audio 9 UDP/TLS/RTP/SAVPF 111',
        'c=IN IP4 0.0.0.0',
        'a=mid:0',
        'a=setup:actpass',
        'a=sendrecv',
        'a=rtpmap:111 opus/48000/2',
        'm=video 9 UDP/TLS/RTP/SAVPF 96',
        'c=IN IP4 0.0.0.0',
        'a=mid:1',
        'a=setup:actpass',
        'a=sendrecv',
        'a=rtpmap:96 VP8/90000'
      )).filter((section) => section.kind !== 'session');
      const entry = (mid: string, isVideo: boolean) => ({
        isVideo, isPresentation: false, isMain: true, userId: '1', endpoint: mid, mid, sourceGroups: [] as []
      });

      const answer = parseSdp(SDPBuilder.fromP2p({
        ...setupOnlyP2pSdpOptions(REMOTE_SETUP),
        isAnswer: true,
        entries: [entry('0', false), entry('1', true)],
        audioPayloadTypes: [{id: 111, name: 'opus', clockrate: 48000, channels: 2}],
        videoPayloadTypes: [{id: 102, name: 'H264', clockrate: 90000}],
        sectionOrder: localOffer,
        bundleMids: ['0', '1'],
        getSectionPayloadTypes: toSectionPayloadTypes
      }));

      const [audio, video] = answer.media;
      expect(audio.mediaLineParts.port).toBe('9');
      expect(video.mediaLineParts.port).toBe('0');
      expect(answer.bundle).toEqual(['0']);
    });
  });

  describe('a peer\'s stream kept by an answer', () => {
    it('goes on in the codecs it was negotiated in, not in those the peer took for ours', () => {
      const localOffer = parseSdpSections(sdp(
        ...SESSION,
        'a=group:BUNDLE 1 4',
        'm=video 9 UDP/TLS/RTP/SAVPF 96 102',
        'c=IN IP4 0.0.0.0',
        'a=mid:1',
        'a=setup:actpass',
        'a=sendonly',
        'a=rtpmap:96 VP8/90000',
        'a=rtpmap:102 H264/90000',
        'm=video 9 UDP/TLS/RTP/SAVPF 96 102',
        'c=IN IP4 0.0.0.0',
        'a=mid:4',
        'a=setup:actpass',
        'a=recvonly',
        'a=rtpmap:96 VP8/90000',
        'a=rtpmap:102 H264/90000'
      )).filter((section) => section.kind !== 'session');

      const answer = parseSdp(SDPBuilder.fromP2p({
        ...setupOnlyP2pSdpOptions(REMOTE_SETUP),
        isAnswer: true,
        entries: [{isVideo: true, isPresentation: false, isMain: true, userId: '1', endpoint: '1', mid: '1', sourceGroups: []}],
        videoPayloadTypes: [{id: 96, name: 'VP8', clockrate: 90000}],
        sectionOrder: localOffer,
        bundleMids: ['1', '4'],
        shouldKeepRemoteReceiveSection: (section) => section.mid === '4',
        getEstablishedRemoteSources: (mid) => mid === '4' ? ['a=ssrc:333 cname:peer'] : undefined,
        getEstablishedRemotePayloadTypes: (mid) => mid === '4' ? [{id: 102, name: 'H264', clockrate: 90000}] : undefined,
        getSectionPayloadTypes: toSectionPayloadTypes
      }));

      const byMid = (mid: string) => answer.media.find((section) => section.mid === mid)!;
      expect(byMid('1').mediaLineParts.ids).toEqual(['96']);
      expect(byMid('4').mediaLineParts.port).toBe('9');
      expect(byMid('4').mediaLineParts.ids).toEqual(['102']);
      expect(byMid('4').direction).toBe('sendonly');
    });
  });

  describe('a peer\'s stream in an offer', () => {
    const established = (direction: string, ...sources: string[]) => parseSdpSections(sdp(
      ...SESSION,
      'a=group:BUNDLE 1',
      'm=video 9 UDP/TLS/RTP/SAVPF 96',
      'c=IN IP4 0.0.0.0',
      'a=mid:1',
      `a=${direction}`,
      'a=rtpmap:96 VP8/90000',
      ...sources
    )).filter((section) => section.kind !== 'session');
    const offeredVideo = (source: number, sectionOrder = established('sendonly', 'a=ssrc:111 cname:camera')) => parseSdp(SDPBuilder.fromP2p({
      ...setupOnlyP2pSdpOptions(REMOTE_SETUP),
      entries: [{
        isVideo: true, isPresentation: false, isMain: true, userId: '1', endpoint: '1', mid: '1',
        sourceGroups: [{sources: [source]}]
      }],
      videoPayloadTypes: [{id: 120, name: 'VP8', clockrate: 90000}],
      sectionOrder,
      getSectionPayloadTypes: toSectionPayloadTypes
    })).media.find((section) => section.mid === '1')!.mediaLineParts.ids;

    it('keeps the numbers of its section while it is the same stream', () => {
      expect(offeredVideo(111)).toEqual(['96']);
    });

    it('comes in its own numbers when it takes over another\'s section', () => {
      expect(offeredVideo(222)).toEqual(['120']);
    });

    it('comes in its own numbers into a section no stream is in any more', () => {
      expect(offeredVideo(222, established('inactive'))).toEqual(['120']);
    });
  });

  describe('a voice chat\'s server data', () => {
    const ALL_IDS = [100, 101, 102, 103, 104, 105, 106, 107];
    const listedAfterJoin = (receive: string[]) => {
      vi.stubGlobal('RTCRtpReceiver', {getCapabilities: () => ({codecs: receive.map((name) => ({mimeType: `video/${name}`}))})});
      const serverData: UpdateGroupCallConnectionData = structuredClone(data);
      serverData.video['payload-types'].push(
        {id: 106, name: 'AV1', clockrate: 9000, parameters: []},
        {id: 107, name: 'rtx', clockrate: 90000, parameters: {apt: '106'}}
      );
      filterServerCodecs([], serverData);
      return serverData.video['payload-types'].map(({id}) => id);
    };

    it('loses the codecs the browser cannot decode, with their RTX', () => {
      expect(listedAfterJoin(['VP8', 'rtx', 'VP9', 'H264'])).toEqual([100, 101, 102, 103, 104, 105]);
    });

    it('keeps AV1 where the browser decodes it', () => {
      expect(listedAfterJoin(['VP8', 'rtx', 'VP9', 'H264', 'AV1'])).toEqual(ALL_IDS);
    });

    it('keeps every codec when the browser does not say what it decodes', () => {
      expect(listedAfterJoin([])).toEqual(ALL_IDS);
    });

    it('gets a 90 kHz clock for every video codec', () => {
      const serverData: UpdateGroupCallConnectionData = structuredClone(data);
      const offer = parseSdp(sdp(
        ...SESSION,
        'a=group:BUNDLE 0',
        'm=video 9 UDP/TLS/RTP/SAVPF 96',
        'c=IN IP4 0.0.0.0',
        'a=mid:0',
        'a=sendonly',
        'a=rtpmap:96 VP8/90000'
      ));

      filterServerCodecs(offer.media, serverData);
      expect(serverData.video['payload-types'].map((payloadType) => payloadType.clockrate))
      .toEqual(serverData.video['payload-types'].map(() => 90000));
    });
  });
});

describe('a remote ICE candidate without a media id', () => {
  const CANDIDATE = 'candidate:842163049 1 udp 1677729535 203.0.113.7 46154 typ srflx raddr 0.0.0.0 rport 0 generation 0';

  function entry(isVideo: boolean, mid: string, ssrc: number): P2PSsrcEntry {
    return {
      isVideo,
      isPresentation: false,
      isMain: true,
      userId: '1',
      endpoint: `remote-${mid}`,
      mid,
      sourceGroups: [{sources: [ssrc]}]
    };
  }

  function remoteSdp(entries: P2PSsrcEntry[]) {
    return SDPBuilder.fromP2p({
      setup: REMOTE_SETUP,
      mids: P2P_MIDS,
      isAnswer: false,
      entries,
      audioPayloadTypes: [{id: 111, name: 'opus', clockrate: 48000, channels: 2}],
      audioExtensions: [],
      videoPayloadTypes: [{id: 96, name: 'VP8', clockrate: 90000}],
      videoExtensions: [],
      shouldKeepRemoteReceiveSection: () => false
    });
  }

  function makeConnection(sdp: string) {
    const addIceCandidate = vi.fn(async(_candidate: RTCIceCandidateInit) => {});
    const connection = {
      remoteDescription: {type: 'answer', sdp},
      addIceCandidate
    } as unknown as RTCPeerConnection;
    return {connection, addIceCandidate};
  }

  const log = Object.assign(vi.fn(), {warn: vi.fn(), error: vi.fn()}) as any;

  it('goes to the first bundled section of a call with audio and video', async() => {
    const {connection, addIceCandidate} = makeConnection(remoteSdp([entry(false, P2P_MIDS.audio, 11), entry(true, P2P_MIDS.video, 22)]));

    await tryAddCandidate(log, connection, {sdpString: CANDIDATE});

    expect(addIceCandidate).toHaveBeenCalledTimes(1);
    expect(addIceCandidate.mock.calls[0][0]).toMatchObject({candidate: CANDIDATE, sdpMid: P2P_MIDS.audio});
  });

  it('goes to the only media section of a voice call, as before', async() => {
    const {connection, addIceCandidate} = makeConnection(remoteSdp([entry(false, P2P_MIDS.audio, 11)]));

    await tryAddCandidate(log, connection, {sdpString: CANDIDATE});

    expect(addIceCandidate).toHaveBeenCalledTimes(1);
    expect(addIceCandidate.mock.calls[0][0]).toMatchObject({candidate: CANDIDATE, sdpMLineIndex: 0});
  });

  it('keeps the media id the peer named', async() => {
    const {connection, addIceCandidate} = makeConnection(remoteSdp([entry(false, P2P_MIDS.audio, 11), entry(true, P2P_MIDS.video, 22)]));

    await tryAddCandidate(log, connection, {sdpString: CANDIDATE, sdpMid: P2P_MIDS.video});

    expect(addIceCandidate.mock.calls[0][0]).toMatchObject({sdpMid: P2P_MIDS.video});
  });
});

describe('P2P media constraints', () => {
  const CAMERA_720P = {
    width: {ideal: 1280, max: 1920},
    height: {ideal: 720, max: 1080},
    frameRate: {ideal: 30, max: 30}
  };

  beforeEach(() => {
    mocks.appSettings.callDevices = {cameraId: '', microphoneId: ''};
    mocks.getStream.mockReset().mockResolvedValue({});
  });

  describe('camera capture', () => {
    it('asks for 720p30 facing the requested way when no camera was picked', async() => {
      await getUserStream('video', 'environment');

      expect(mocks.getStream).toHaveBeenCalledWith({
        audio: false,
        video: {...CAMERA_720P, facingMode: 'environment'}
      });
    });

    it('asks the picked camera for 720p30, without a facingMode next to its id', async() => {
      mocks.appSettings.callDevices.cameraId = 'camera-1';

      await getUserStream('video', 'user');

      const {video} = mocks.getStream.mock.calls[0][0];
      expect(video).toEqual({...CAMERA_720P, deviceId: {exact: 'camera-1'}});
      expect(video).not.toHaveProperty('facingMode');
    });

    it('gives a device switch the same constraints', () => {
      mocks.appSettings.callDevices.cameraId = 'camera-1';

      expect(getP2pVideoConstraints('user', 'camera-2')).toEqual({...CAMERA_720P, deviceId: {exact: 'camera-2'}});
      expect(getP2pVideoConstraints('user', '')).toEqual({...CAMERA_720P, facingMode: 'user'});
    });
  });

  describe('screen capture', () => {
    it('shares the screen the way a group call does: ≤1080p30, no audio, a text hint', async() => {
      const track = {contentHint: ''};
      const stream = {getVideoTracks: () => [track]};
      const getDisplayMedia = vi.fn(async() => stream);
      vi.stubGlobal('navigator', {...navigator, mediaDevices: {getDisplayMedia}});

      await expect(getUserStream('presentation')).resolves.toBe(stream);

      expect(getDisplayMedia).toHaveBeenCalledWith({
        video: {width: {max: 1920}, height: {max: 1080}, frameRate: {max: 30}}
      });
      expect(track.contentHint).toBe('text');
      expect(mocks.getStream).not.toHaveBeenCalled();
    });
  });
});
