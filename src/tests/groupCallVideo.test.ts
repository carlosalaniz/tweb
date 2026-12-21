import {afterEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {
  GroupCallTileRect,
  getVideoBox,
  layoutColumn,
  layoutList,
  layoutStage
} from '@components/groupCall/videoLayout';
import GroupCallConnectionInstance from '@lib/calls/groupCallConnectionInstance';
import {addSimulcast, parseSdp} from '@lib/calls/sdp/utils';
import {
  configureVideoSendEncodings,
  getVideoSimulcastLayerCount,
  SenderVideoConstraint
} from '@lib/calls/helpers/videoSendParameters';

afterEach(() => {
  vi.useRealTimers();
});

describe('group call video layout', () => {
  const landscape = {width: 1280, height: 720};
  const portrait = {width: 720, height: 1280};

  function expectInsideWithoutOverlaps(rects: GroupCallTileRect[], width: number, height: number) {
    rects.forEach((rect) => {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(width);
      expect(rect.y + rect.height).toBeLessThanOrEqual(height);
    });

    rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => {
      const overlaps = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(overlaps).toBe(false);
    }));
  }

  describe('group call stage layout', () => {
    it('gives a lone tile the whole stage', () => {
      expect(layoutStage([landscape], 900, 500)).toEqual([{x: 0, y: 0, width: 900, height: 500}]);
    });

    it('puts two cameras side by side on a wide stage', () => {
      expect(layoutStage([landscape, landscape], 1000, 400)).toEqual([
        {x: 0, y: 0, width: 497, height: 400},
        {x: 503, y: 0, width: 497, height: 400}
      ]);
    });

    it('stacks two cameras on a tall stage', () => {
      expect(layoutStage([landscape, landscape], 400, 1000)).toEqual([
        {x: 0, y: 0, width: 400, height: 497},
        {x: 0, y: 503, width: 400, height: 497}
      ]);
    });

    it('stands two upright phone cameras side by side even on a squarish stage', () => {
      const [a, b] = layoutStage([portrait, portrait], 600, 600);
      expect(a.y).toBe(b.y);
      expect(a.height).toBe(600);
    });

    it('spreads five tiles over three slices as 2 + 2 + 1 and fills the stage', () => {
      const rects = layoutStage(Array(5).fill(landscape), 1200, 675);
      expectInsideWithoutOverlaps(rects, 1200, 675);

      const byColumn = new Map<number, number>();
      const byRow = new Map<number, number>();
      rects.forEach((rect) => {
        byColumn.set(rect.x, (byColumn.get(rect.x) || 0) + 1);
        byRow.set(rect.y, (byRow.get(rect.y) || 0) + 1);
      });
      const slices = byColumn.size === 3 ? [...byColumn.values()] : [...byRow.values()];
      expect(slices).toEqual([2, 2, 1]);
      const last = rects[4];
      expect(byColumn.size === 3 ? last.height : last.width).toBe(byColumn.size === 3 ? 675 : 1200);
    });

    it('keeps twelve tiles inside the stage without overlaps', () => {
      expectInsideWithoutOverlaps(layoutStage(Array(12).fill(landscape), 1000, 560), 1000, 560);
    });
  });

  describe('group call list layout', () => {
    it('gives a lone camera the width at 16:9, and a gap before the list', () => {
      expect(layoutList([landscape], 404, false)).toEqual({
        rects: [{x: 0, y: 0, width: 404, height: 227}],
        height: 231
      });
    });

    it('lets a pinned upright video grow to 4:3 of the width at most', () => {
      const {rects} = layoutList([portrait, landscape], 404, true);
      expect(rects[0]).toEqual({x: 0, y: 0, width: 404, height: 303});
    });

    it('pairs cameras into squares, an odd one out spanning its own row on top', () => {
      expect(layoutList([landscape, landscape, landscape], 404, false)).toEqual({
        rects: [
          {x: 0, y: 0, width: 404, height: 200},
          {x: 0, y: 204, width: 200, height: 200},
          {x: 204, y: 204, width: 200, height: 200}
        ],
        height: 408
      });
    });

    it('puts the rest of a pinned list in pairs below the pinned tile', () => {
      const {rects, height} = layoutList([landscape, landscape, landscape], 404, true);
      expect(rects).toEqual([
        {x: 0, y: 0, width: 404, height: 227},
        {x: 0, y: 231, width: 200, height: 200},
        {x: 204, y: 231, width: 200, height: 200}
      ]);
      expect(height).toBe(435);
    });

    it('takes no room without tiles', () => {
      expect(layoutList([], 404, false)).toEqual({rects: [], height: 0});
      expect(layoutColumn(0, 280)).toEqual({rects: [], height: 0});
    });
  });

  describe('group call column layout', () => {
    it('stacks 16:9 tiles the width of the column', () => {
      expect(layoutColumn(2, 280)).toEqual({
        rects: [
          {x: 0, y: 0, width: 280, height: 158},
          {x: 0, y: 162, width: 280, height: 158}
        ],
        height: 324
      });
    });
  });

  describe('video box', () => {
    const box = (aspect: number, width: number, height: number, maxCrop: number) => {
      const {width: w, height: h} = getVideoBox(aspect, width, height, maxCrop);
      return [+w.toFixed(2), +h.toFixed(2)];
    };

    it('fills a tile when that cuts off little enough', () => {
      expect(box(16 / 9, 400, 250, 0.2)).toEqual([444.44, 250]);
    });

    it('cuts off no more than allowed, and shows the rest of the tile around the picture', () => {
      expect(box(16 / 9, 400, 300, 0.2)).toEqual([500, 281.25]);
      expect(box(9 / 16, 320, 180, 0.45)).toEqual([184.09, 327.27]);
    });

    it('fits the whole frame in without a crop', () => {
      expect(box(16 / 9, 400, 300, 0)).toEqual([400, 225]);
      expect(box(9 / 16, 320, 180, 0)).toEqual([101.25, 180]);
    });

    it('follows a tile that grows taller without a jump', () => {
      let previous: number | undefined;
      for(let height = 150; height <= 260; height += 0.5) {
        const {height: boxHeight} = getVideoBox(16 / 9, 285, height, 0.2);
        if(previous !== undefined) {
          expect(Math.abs(boxHeight - previous)).toBeLessThanOrEqual(1);
        }

        previous = boxHeight;
      }
    });
  });
});

describe('GroupCallConnectionInstance remote video constraints', () => {
  function makeConnection(pinnedSource?: number | string) {
    const send = vi.fn();
    const groupCall = {pinnedSource};
    const instance = new GroupCallConnectionInstance({
      streamManager: {} as any,
      groupCall: groupCall as any,
      type: 'main',
      options: {type: 'main'},
      managers: {} as any
    } as any);
    (instance as any).dataChannel = {readyState: 'open', send};

    const entries: any[] = [];
    for(let i = 1; i <= 20; ++i) {
      entries.push({type: 'video', direction: 'recvonly', source: i, endpoint: `video${i}`});
    }
    entries.push({type: 'audio', direction: 'recvonly', source: 100, endpoint: 'audio'});
    entries.push({type: 'video', direction: 'sendonly', source: 200, endpoint: 'own'});
    entries.push({type: 'video', direction: 'inactive', source: 300, endpoint: 'gone'});
    (instance as any).description = {entries};

    const lastSent = () => JSON.parse(send.mock.calls[send.mock.calls.length - 1][0]);
    const request = () => {
      instance.maybeUpdateRemoteVideoConstraints();
      clearInterval((instance as any).updateConstraintsInterval);
      (instance as any).updateConstraintsInterval = undefined;
      return lastSent();
    };
    return {instance, request, send, groupCall, lastSent};
  }

  it('asks for the pinned video in full and every other tile as a thumbnail', () => {
    const {request} = makeConnection(7);
    const obj = request();

    expect(obj.colibriClass).toBe('ReceiverVideoConstraints');
    expect(obj.defaultConstraints).toEqual({maxHeight: 0});
    expect(obj.onStageEndpoints).toEqual(['video7']);
    expect(obj.constraints.video7).toEqual({minHeight: 180, maxHeight: 720});
    expect(obj.constraints.video1).toEqual({minHeight: 180, maxHeight: 180});
    expect(Object.keys(obj.constraints)).toHaveLength(16);
    expect(obj.constraints.video20).toBeUndefined();
    expect(obj.constraints.audio).toBeUndefined();
    expect(obj.constraints.own).toBeUndefined();
    expect(obj.constraints.gone).toBeUndefined();
  });

  it('requests medium quality for every tile and puts none on stage when nothing is pinned', () => {
    const {request} = makeConnection();
    const obj = request();

    expect(obj.onStageEndpoints).toEqual([]);
    expect(Object.keys(obj.constraints)).toEqual(Array.from({length: 16}, (_, i) => `video${i + 1}`));
    for(const endpoint of Object.keys(obj.constraints)) {
      expect(obj.constraints[endpoint]).toEqual({minHeight: 180, maxHeight: 360});
    }
  });

  it('turns the grid into thumbnails while our own video is pinned', () => {
    const {request} = makeConnection('main');
    const obj = request();

    expect(obj.onStageEndpoints).toEqual([]);
    expect(obj.constraints.video1).toEqual({minHeight: 180, maxHeight: 180});
  });

  it('sends a pin change after a short debounce instead of waiting for the periodic resend', () => {
    vi.useFakeTimers();
    const {instance, send, groupCall, lastSent} = makeConnection();

    groupCall.pinnedSource = 3;
    instance.scheduleRemoteVideoConstraintsUpdate();
    groupCall.pinnedSource = 4;
    instance.scheduleRemoteVideoConstraintsUpdate();
    expect(send).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);
    expect(send).toHaveBeenCalledTimes(1);
    expect(lastSent().constraints.video4).toEqual({minHeight: 180, maxHeight: 720});

    vi.advanceTimersByTime(5000);
    expect(send).toHaveBeenCalledTimes(2);
    instance.closeConnection();
  });

  it('does not throw for a connection without a data channel (screen sharing)', () => {
    const {instance} = makeConnection(7);
    (instance as any).dataChannel = undefined;
    expect(() => instance.maybeUpdateRemoteVideoConstraints()).not.toThrow();
  });

  it('stops the timer when the connection closes without a data-channel close event', () => {
    vi.useFakeTimers();
    const {instance, send} = makeConnection(7);
    instance.maybeUpdateRemoteVideoConstraints();
    expect((instance as any).updateConstraintsInterval).toBeDefined();
    instance.scheduleRemoteVideoConstraintsUpdate();

    // pc.close() does not reliably fire the channel's `close`; the override
    // must not depend on it.
    instance.closeConnection();

    expect((instance as any).updateConstraintsInterval).toBeUndefined();
    const sentBeforeClose = send.mock.calls.length;
    vi.advanceTimersByTime(30000);
    expect(send).toHaveBeenCalledTimes(sentBeforeClose);
  });
});

describe('group call video send parameters', () => {
  const VIDEO_OFFER = [
    'v=0',
    'o=- 1 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'm=video 9 UDP/TLS/RTP/SAVPF 96 97',
    'c=IN IP4 0.0.0.0',
    'a=mid:0',
    'a=sendonly',
    'a=rtpmap:96 VP8/90000',
    'a=rtpmap:97 rtx/90000',
    'a=fmtp:97 apt=96',
    'a=ssrc-group:FID 1111 2222',
    'a=ssrc:1111 cname:me',
    'a=ssrc:1111 msid:stream track',
    'a=ssrc:2222 cname:me',
    'a=ssrc:2222 msid:stream track',
    ''
  ].join('\r\n');

  function simGroup(sdpString: string) {
    const sdp = parseSdp(sdpString);
    return sdp.media[0].attributes.get('ssrc-group').get('SIM');
  }

  function encodings(count: number): RTCRtpEncodingParameters[] {
    return Array.from({length: count}, () => ({active: true}));
  }

  describe('simulcast layer count', () => {
    it('sends three layers for a camera, two for a screencast and one in a conference', () => {
      expect(getVideoSimulcastLayerCount('camera', false)).toBe(3);
      expect(getVideoSimulcastLayerCount('screencast', false)).toBe(2);
      expect(getVideoSimulcastLayerCount('camera', true)).toBe(1);
      expect(getVideoSimulcastLayerCount('screencast', true)).toBe(1);
    });

    it.each([[3], [2]])('munges %i SIM members, each with its own RTX pair', (layers) => {
      const sdp = parseSdp(VIDEO_OFFER);
      expect(addSimulcast(sdp, layers)).toBe(true);

      const munged = sdp.toString();
      const sources = simGroup(munged).value!.split(' ');
      expect(sources).toHaveLength(layers);
      expect(sources[0]).toBe('1111');
      const fids = parseSdp(munged).media[0].attributes.get('ssrc-group').get('FID').lines;
      expect(fids).toHaveLength(layers);
      expect(addSimulcast(parseSdp(munged), layers)).toBe(false);
    });

    it('leaves a single-layer (conference) offer untouched', () => {
      const sdp = parseSdp(VIDEO_OFFER);
      expect(addSimulcast(sdp, 1)).toBe(false);
      expect(sdp.toString()).toBe(VIDEO_OFFER);
    });

    it('skips a sending section without an RTX pair instead of throwing', () => {
      const offer = VIDEO_OFFER.replace('a=ssrc-group:FID 1111 2222\r\n', '');
      const sdp = parseSdp(offer);
      expect(() => addSimulcast(sdp, 3)).not.toThrow();
      expect(simGroup(sdp.toString()).exists).toBe(false);
    });
  });

  describe('per-layer encodings', () => {
    it('caps each camera layer and enables only what the requested height needs', () => {
      const list = encodings(3);
      expect(configureVideoSendEncodings(list, 'camera', 720)).toBe(true);
      expect(list).toEqual([
        {active: true, maxBitrate: 60000, scaleResolutionDownBy: 4},
        {active: true, maxBitrate: 110000, scaleResolutionDownBy: 2},
        {active: true, maxBitrate: 900000, scaleResolutionDownBy: 1}
      ]);

      expect(configureVideoSendEncodings(list, 'camera', 360)).toBe(true);
      expect(list.map((encoding) => encoding.active)).toEqual([true, true, false]);

      expect(configureVideoSendEncodings(list, 'camera', 180)).toBe(true);
      expect(list.map((encoding) => encoding.active)).toEqual([true, false, false]);

      expect(configureVideoSendEncodings(list, 'camera', 0)).toBe(true);
      expect(list.map((encoding) => encoding.active)).toEqual([false, false, false]);

      expect(configureVideoSendEncodings(list, 'camera', 0)).toBe(false);
    });

    it('keeps both screencast layers on with the tgcalls caps', () => {
      const list = encodings(2);
      configureVideoSendEncodings(list, 'screencast', 0);
      expect(list).toEqual([
        {active: true, maxBitrate: 100000, scaleResolutionDownBy: 2},
        {active: true, maxBitrate: 1000000, scaleResolutionDownBy: 1}
      ]);
    });

    it('caps a single conference layer without touching its resolution', () => {
      const list = encodings(1);
      configureVideoSendEncodings(list, 'camera', 180);
      expect(list).toEqual([{active: true, maxBitrate: 1800000}]);
    });
  });

  describe('SenderVideoConstraints hysteresis', () => {
    it('upgrades at once and downgrades only after the request held for 2 s', () => {
      vi.useFakeTimers();
      const onChange = vi.fn();
      const constraint = new SenderVideoConstraint(onChange);

      constraint.request(180);
      expect(constraint.value).toBe(720);
      vi.advanceTimersByTime(1999);
      expect(onChange).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onChange).toHaveBeenLastCalledWith(180);

      constraint.request(720);
      expect(constraint.value).toBe(720);
      expect(onChange).toHaveBeenLastCalledWith(720);
    });

    it('drops a pending downgrade when the SFU asks for the current height again', () => {
      vi.useFakeTimers();
      const onChange = vi.fn();
      const constraint = new SenderVideoConstraint(onChange);

      constraint.request(360);
      constraint.request(720);
      vi.advanceTimersByTime(5000);
      expect(onChange).not.toHaveBeenCalled();
      expect(constraint.value).toBe(720);
    });

    it('ignores malformed heights', () => {
      const onChange = vi.fn();
      const constraint = new SenderVideoConstraint(onChange);
      constraint.request(NaN);
      constraint.request(-1);
      expect(onChange).not.toHaveBeenCalled();
      constraint.dispose();
    });
  });

  describe('GroupCallConnectionInstance sender video', () => {
    function makeConnection(options: {type?: 'main' | 'presentation', isConference?: boolean} = {}) {
      let parameters: RTCRtpSendParameters = {encodings: encodings(3)} as any;
      const sender = {
        getParameters: vi.fn(() => structuredClone(parameters)),
        setParameters: vi.fn(async(next: RTCRtpSendParameters) => {
          parameters = next;
        })
      };
      const type = options.type ?? 'main';
      const instance = new GroupCallConnectionInstance({
        streamManager: {} as any,
        log: Object.assign(vi.fn(), {warn: vi.fn(), error: vi.fn(), debug: vi.fn()}) as any,
        groupCall: {isConference: !!options.isConference} as any,
        type,
        options: {type},
        managers: {} as any
      });
      (instance as any).connection = {signalingState: 'stable', log: vi.fn(), close: vi.fn()};
      (instance as any).description = {
        findEntry: (verify: (entry: unknown) => boolean) => {
          const entry = {type: 'video', direction: 'sendonly', transceiver: {sender}};
          return verify(entry) ? entry : undefined;
        }
      };
      return {instance, sender, getParameters: () => parameters};
    }

    it('offers the layer count of its content and call kind', () => {
      expect(makeConnection().instance.simulcastLayers).toBe(3);
      expect(makeConnection({type: 'presentation'}).instance.simulcastLayers).toBe(2);
      expect(makeConnection({isConference: true}).instance.simulcastLayers).toBe(1);
    });

    it('applies the SFU request from the data channel to the camera sender', async() => {
      vi.useFakeTimers();
      const {instance, sender, getParameters} = makeConnection();
      await instance.updateVideoSendParameters();
      expect(getParameters().encodings.map((encoding) => encoding.active)).toEqual([true, true, true]);

      (instance as any).onDataChannelMessage({colibriClass: 'SenderVideoConstraints', videoConstraints: {idealHeight: 180}});
      await vi.advanceTimersByTimeAsync(1000);
      expect(getParameters().encodings[2].active).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      await vi.waitFor(() => expect(getParameters().encodings.map((encoding) => encoding.active)).toEqual([true, false, false]));

      (instance as any).onDataChannelMessage({colibriClass: 'SenderVideoConstraints', videoConstraints: {idealHeight: 720}});
      await vi.waitFor(() => expect(getParameters().encodings.map((encoding) => encoding.active)).toEqual([true, true, true]));

      sender.setParameters.mockClear();
      (instance as any).onDataChannelMessage({colibriClass: 'DominantSpeakerEndpointChangeEvent'});
      (instance as any).onDataChannelMessage({colibriClass: 'SenderVideoConstraints', videoConstraints: {idealHeight: 'x'}});
      await vi.advanceTimersByTimeAsync(3000);
      expect(sender.setParameters).not.toHaveBeenCalled();
      instance.closeConnection();
    });

    it('cancels a pending downgrade when the connection closes', async() => {
      vi.useFakeTimers();
      const {instance, sender} = makeConnection();
      await instance.updateVideoSendParameters();
      sender.setParameters.mockClear();

      (instance as any).onDataChannelMessage({colibriClass: 'SenderVideoConstraints', videoConstraints: {idealHeight: 0}});
      instance.closeConnection();
      await vi.advanceTimersByTimeAsync(5000);
      expect(sender.setParameters).not.toHaveBeenCalled();
    });
  });
});
