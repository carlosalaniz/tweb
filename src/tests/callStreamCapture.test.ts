import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  getStream: vi.fn(),
  denoiseMicrophone: vi.fn(),
  shouldUseRnnoise: vi.fn(() => true),
  constraintSupported: vi.fn(() => true),
  recaptureCallMicrophone: vi.fn(async(_track: unknown) => true),
  RnnoiseLoadingError: class extends Error {
    constructor(public loaded: Promise<unknown>) {
      super('RNNoise took too long to load');
    }
  }
}));

vi.mock('@lib/calls/helpers/getStream', () => ({default: mocks.getStream}));
vi.mock('@lib/calls/noiseSuppression/noiseSuppression', () => ({
  default: mocks.denoiseMicrophone,
  shouldUseRnnoise: mocks.shouldUseRnnoise,
  RnnoiseLoadingError: mocks.RnnoiseLoadingError
}));
vi.mock('@lib/calls/applyDeviceToActiveCall', () => ({recaptureCallMicrophone: mocks.recaptureCallMicrophone}));
vi.mock('@environment/constraintSupport', () => ({default: mocks.constraintSupported}));
vi.mock('@lib/logger', () => ({
  logger: () => Object.assign(vi.fn(), {warn: vi.fn(), error: vi.fn()})
}));

import getCallStream from '@lib/calls/helpers/getCallStream';
import StreamManager from '@lib/calls/streamManager';

describe('getCallStream', () => {
  class FakeTrack extends EventTarget {
    public readyState: MediaStreamTrackState = 'live';
    constructor(public kind: 'audio' | 'video') {
      super();
    }

    public stop() {
      this.readyState = 'ended';
    }
  }

  class FakeStream {
    constructor(private tracks: FakeTrack[]) {}
    public getTracks() {
      return this.tracks;
    }

    public getAudioTracks() {
      return this.tracks.filter((track) => track.kind === 'audio');
    }

    public getVideoTracks() {
      return this.tracks.filter((track) => track.kind === 'video');
    }
  }

  const AUDIO = {echoCancellation: true, noiseSuppression: false, deviceId: {exact: 'mic'}};

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.shouldUseRnnoise.mockReturnValue(true);
    mocks.constraintSupported.mockReturnValue(true);
    mocks.recaptureCallMicrophone.mockResolvedValue(true);
    vi.stubGlobal('MediaStream', FakeStream);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function lateModel(recaptured = new FakeTrack('audio')) {
    let resolve: () => void;
    const loaded = new Promise<void>((r) => resolve = r);
    mocks.getStream
    .mockResolvedValueOnce(new FakeStream([new FakeTrack('audio')]))
    .mockResolvedValueOnce(new FakeStream([recaptured]));
    mocks.denoiseMicrophone.mockRejectedValue(new mocks.RnnoiseLoadingError(loaded));
    return {recaptured, loaded: () => resolve()};
  }

  it('hands the capture to RNNoise', async() => {
    const captured = new FakeStream([new FakeTrack('audio')]);
    const denoised = new FakeStream([new FakeTrack('audio')]);
    mocks.getStream.mockResolvedValue(captured);
    mocks.denoiseMicrophone.mockResolvedValue(denoised);

    expect(await getCallStream({audio: AUDIO}, true)).toBe(denoised);
    expect(mocks.getStream).toHaveBeenCalledWith({audio: AUDIO}, true);
    expect(mocks.denoiseMicrophone).toHaveBeenCalledWith(captured);
  });

  it('leaves the capture alone with the switch off, or without a microphone in it', async() => {
    const captured = new FakeStream([new FakeTrack('audio')]);
    mocks.getStream.mockResolvedValue(captured);
    mocks.shouldUseRnnoise.mockReturnValue(false);
    expect(await getCallStream({audio: AUDIO})).toBe(captured);

    const camera = new FakeStream([new FakeTrack('video')]);
    mocks.getStream.mockResolvedValue(camera);
    mocks.shouldUseRnnoise.mockReturnValue(true);
    expect(await getCallStream({audio: AUDIO, video: true})).toBe(camera);
    expect(mocks.denoiseMicrophone).not.toHaveBeenCalled();
  });

  it('captures the microphone again with the browser\'s suppression when RNNoise fails', async() => {
    const microphone = new FakeTrack('audio');
    const camera = new FakeTrack('video');
    const recaptured = new FakeTrack('audio');
    mocks.getStream
    .mockResolvedValueOnce(new FakeStream([microphone, camera]))
    .mockResolvedValueOnce(new FakeStream([recaptured]));
    mocks.denoiseMicrophone.mockRejectedValue(new Error('AudioContext is suspended'));
    const ended = vi.fn();
    microphone.addEventListener('ended', ended);

    const stream = await getCallStream({audio: AUDIO, video: true}, false);

    expect(mocks.getStream).toHaveBeenLastCalledWith({audio: {...AUDIO, noiseSuppression: true}}, false);
    expect(stream.getTracks()).toEqual([recaptured, camera]);
    expect(microphone.readyState).toBe('ended');
    expect(ended).toHaveBeenCalled();
  });

  it('keeps the first capture when the browser has no suppression or the second capture fails', async() => {
    const first = new FakeStream([new FakeTrack('audio')]);
    mocks.getStream.mockResolvedValue(first);
    mocks.denoiseMicrophone.mockRejectedValue(new Error('no AudioWorklet'));
    mocks.constraintSupported.mockReturnValue(false);
    expect(await getCallStream({audio: AUDIO})).toBe(first);
    expect(mocks.getStream).toHaveBeenCalledTimes(1);

    mocks.constraintSupported.mockReturnValue(true);
    mocks.getStream.mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('NotReadableError'));
    expect(await getCallStream({audio: AUDIO})).toBe(first);
    expect(first.getAudioTracks()[0].readyState).toBe('live');
  });

  it('moves the call onto RNNoise once the late model is in, as soon as the call sends the microphone', async() => {
    vi.useFakeTimers({toFake: ['setTimeout']});
    const {recaptured, loaded} = lateModel();
    mocks.recaptureCallMicrophone.mockResolvedValueOnce(false);

    expect((await getCallStream({audio: AUDIO})).getTracks()).toEqual([recaptured]);
    expect(mocks.recaptureCallMicrophone).not.toHaveBeenCalled();

    loaded();
    await vi.waitFor(() => expect(mocks.recaptureCallMicrophone).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.recaptureCallMicrophone).toHaveBeenCalledTimes(2);
    expect(mocks.recaptureCallMicrophone).toHaveBeenLastCalledWith(recaptured);
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.recaptureCallMicrophone).toHaveBeenCalledTimes(2);
  });

  it('leaves a microphone the call has let go of', async() => {
    vi.useFakeTimers({toFake: ['setTimeout']});
    const {recaptured, loaded} = lateModel();
    await getCallStream({audio: AUDIO});
    recaptured.stop();
    loaded();
    await vi.advanceTimersByTimeAsync(2000);
    expect(mocks.recaptureCallMicrophone).not.toHaveBeenCalled();
  });

  it('leaves the microphone alone once the switch is turned off', async() => {
    vi.useFakeTimers({toFake: ['setTimeout']});
    const {loaded} = lateModel();
    await getCallStream({audio: AUDIO});
    mocks.shouldUseRnnoise.mockReturnValue(false);
    loaded();
    await vi.advanceTimersByTimeAsync(2000);
    expect(mocks.recaptureCallMicrophone).not.toHaveBeenCalled();
  });

  it('does not come back to a microphone RNNoise failed on for any other reason', async() => {
    vi.useFakeTimers({toFake: ['setTimeout']});
    mocks.getStream
    .mockResolvedValueOnce(new FakeStream([new FakeTrack('audio')]))
    .mockResolvedValueOnce(new FakeStream([new FakeTrack('audio')]));
    mocks.denoiseMicrophone.mockRejectedValue(new Error('the noise suppressor took too long to start'));
    await getCallStream({audio: AUDIO});
    await vi.advanceTimersByTimeAsync(2000);
    expect(mocks.recaptureCallMicrophone).not.toHaveBeenCalled();
  });
});

describe('StreamManager audio context lifecycle', () => {
  class FakeNode {
    public connect = vi.fn();
    public disconnect = vi.fn();
  }

  class FakeAnalyser extends FakeNode {
    public fftSize = 4;
    public samples = [0, 0, 0, 0];
    public getFloatTimeDomainData = vi.fn((array: Float32Array) => {
      for(let i = 0; i < array.length; ++i) array[i] = this.samples[i % this.samples.length];
    });
  }

  class FakeAudioContext {
    public static instances: FakeAudioContext[] = [];
    public state = 'running';
    constructor() {
      FakeAudioContext.instances.push(this);
    }

    public sources: FakeNode[] = [];
    public analysers: FakeAnalyser[] = [];
    public close = vi.fn(async() => {
      this.state = 'closed';
    });

    public createMediaStreamSource() {
      const node = new FakeNode();
      this.sources.push(node);
      return node;
    }

    public createAnalyser() {
      const node = new FakeAnalyser();
      this.analysers.push(node);
      return node;
    }

    public createGain() {
      return new FakeNode();
    }
  }

  class FakeTrack extends EventTarget {
    public readyState = 'live';
    public stop = vi.fn(() => {
      this.readyState = 'ended';
    });

    constructor(public readonly kind: 'audio' | 'video', public readonly id: string) {
      super();
    }
  }

  class FakeMediaStream {
    private tracks: FakeTrack[] = [];

    constructor(public id = 'stream') {}

    public getTracks() {
      return this.tracks.slice();
    }

    public addTrack(track: FakeTrack) {
      this.tracks.push(track);
    }

    public removeTrack(track: FakeTrack) {
      this.tracks = this.tracks.filter((t) => t !== track);
    }
  }

  function makeManager() {
    const manager = new StreamManager();
    const getContext = () => (manager as any).context as FakeAudioContext;
    const addTrack = (kind: 'audio' | 'video', id: string, type: 'input' | 'output' = 'input') => {
      const track = new FakeTrack(kind, id);
      const stream = new FakeMediaStream(type === 'output' ? 'stream123' : id);
      stream.addTrack(track);
      manager.addTrack(stream as any, track as any, type);
      return track;
    };
    const addAudio = (id: string) => addTrack('audio', id);
    return {manager, getContext, addAudio, addTrack};
  }

  beforeEach(() => {
    FakeAudioContext.instances.length = 0;
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('MediaStream', FakeMediaStream);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates no audio context for a manager without a microphone, nor for remote audio', () => {
    const {addTrack} = makeManager();
    addTrack('video', 'camera');
    addTrack('audio', 'remote', 'output');

    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('disconnects the analyser graph of a removed audio track', () => {
    const {manager, getContext, addAudio} = makeManager();
    const track = addAudio('mic');
    const context = getContext();
    expect(context.sources).toHaveLength(1);

    manager.removeTrack(track as any);

    expect(context.sources[0].disconnect).toHaveBeenCalledTimes(1);
    expect(context.analysers[0].disconnect).toHaveBeenCalledTimes(1);
  });

  it('releases every analyser and closes the context exactly once on stop', () => {
    const {manager, getContext, addAudio} = makeManager();
    const first = addAudio('mic');
    const second = addAudio('mic-2');
    const context = getContext();

    manager.stop();
    manager.stop();

    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(second.stop).toHaveBeenCalledTimes(1);
    for(const node of [...context.sources, ...context.analysers]) {
      expect(node.disconnect).toHaveBeenCalledTimes(1);
    }
    expect(context.close).toHaveBeenCalledTimes(1);
    expect((manager as any).items).toHaveLength(0);
  });

  it('does not build an analyser (or a new context) after stop', () => {
    const {manager, addAudio} = makeManager();
    addAudio('mic');
    manager.stop();
    const context = FakeAudioContext.instances[0];

    addAudio('late');

    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(context.sources).toHaveLength(1);
    expect(manager.getInputAudioLevel()).toBeUndefined();
  });

  it('reads the microphone level as RMS and reports a disabled track as silence', () => {
    const {manager, getContext, addAudio} = makeManager();
    const track = addAudio('mic') as FakeTrack & {enabled?: boolean};
    track.enabled = true;
    getContext().analysers[0].samples = [0.5, -0.5, 0.5, -0.5];

    expect(manager.getInputAudioLevel()).toBeCloseTo(0.5);

    track.enabled = false;
    expect(manager.getInputAudioLevel()).toBe(0);
  });

  it('tolerates a context that cannot be closed', () => {
    vi.stubGlobal('AudioContext', class {});
    const manager = new StreamManager();

    expect(() => manager.stop()).not.toThrow();
  });
});
