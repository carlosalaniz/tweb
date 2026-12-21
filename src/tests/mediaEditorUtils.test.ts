// @vitest-environment ./src/tests/domEnv.ts
vi.mock('@components/tooltip', () => ({default: vi.fn()}));
vi.mock('@components/mediaEditor/context', () => ({SetVideoTimeFlags: {}, useMediaEditorContext: vi.fn()}));
vi.mock('@components/mediaEditor/canvas/useVideoControlsCanvas', () => ({default: vi.fn()}));

import {getPositionInCropper, HANDLE_WIDTH_PX} from '@components/mediaEditor/canvas/videoControls';
import extractAudioFragment from '@components/mediaEditor/finalRender/extractAudioFragment';
import {NumberPair} from '@components/mediaEditor/types';
import {snapToAngle} from '@components/mediaEditor/utils';

describe('extractAudioFragment', () => {
  const blob = {arrayBuffer: async() => new ArrayBuffer(1)} as Blob;
  const samples = Float32Array.from({length: 100}, (_, i) => i);

  let decodeError: Error | undefined;
  const AudioContextMock = vi.fn(function() {
    return {
      close: vi.fn(async() => {}),
      decodeAudioData: async() => {
        if(decodeError) throw decodeError;
        return {sampleRate: 10, numberOfChannels: 1, getChannelData: () => samples};
      },
      createBuffer: (numberOfChannels: number, length: number, sampleRate: number) => {
        return {numberOfChannels, length, sampleRate, copyToChannel: vi.fn()};
      }
    };
  });
  const closeOfContext = () => AudioContextMock.mock.results[0].value.close;

  beforeEach(() => {
    decodeError = undefined;
    AudioContextMock.mockClear();
    vi.stubGlobal('AudioContext', AudioContextMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('the audio of the trimmed part is cut out and its decoder closed', async() => {
    const fragment = await extractAudioFragment(blob, 2, 5) as any;

    expect(fragment.length).toBe(30);
    expect(Array.from(fragment.copyToChannel.mock.calls[0][0] as Float32Array)).toEqual(Array.from({length: 30}, (_, i) => 20 + i));
    expect(AudioContextMock).toHaveBeenCalledTimes(1);
    expect(closeOfContext()).toHaveBeenCalledTimes(1);
  });

  test('a source whose audio cannot be decoded still closes its decoder', async() => {
    decodeError = new Error('EncodingError');

    await expect(extractAudioFragment(blob, 0, 1)).rejects.toBe(decodeError);
    expect(closeOfContext()).toHaveBeenCalledTimes(1);
  });
});

describe('snapToAngle', () => {
  const round = ([x, y]: NumberPair) => [Math.round(x), Math.round(y)];
  const from: NumberPair = [100, 100];

  it('flattens a nearly horizontal drag', () => {
    expect(round(snapToAngle(from, [300, 112]))).toEqual([300, 100]);
  });

  it('straightens a nearly vertical drag', () => {
    expect(round(snapToAngle(from, [88, 300]))).toEqual([100, 300]);
  });

  it('snaps to the closest diagonal', () => {
    expect(round(snapToAngle(from, [200, 180]))).toEqual([190, 190]);
  });

  it('keeps an exactly diagonal drag untouched', () => {
    expect(round(snapToAngle(from, [250, 250]))).toEqual([250, 250]);
  });

  it('projects onto the snapped ray instead of keeping the drag length', () => {
    expect(round(snapToAngle(from, [300, 140]))).toEqual([300, 100]);
  });

  it('supports a custom step', () => {
    expect(round(snapToAngle(from, [200, 40], Math.PI / 2))).toEqual([200, 100]);
  });
});

describe('getPositionInCropper without TouchEvent', () => {
  let savedTouchEvent: unknown;

  beforeEach(() => {
    savedTouchEvent = (globalThis as any).TouchEvent;
    delete (globalThis as any).TouchEvent;
  });

  afterEach(() => {
    (globalThis as any).TouchEvent = savedTouchEvent;
  });

  function makeCropper() {
    const cropper = document.createElement('div');
    cropper.getBoundingClientRect = () => ({left: 100, width: 200 + 2 * HANDLE_WIDTH_PX} as DOMRect);
    return cropper;
  }

  test('a mouse on the timeline is placed where it is in a browser without TouchEvent', () => {
    expect(typeof (globalThis as any).TouchEvent).toBe('undefined');

    let position: number | undefined;
    expect(() => position = getPositionInCropper(new MouseEvent('click', {clientX: 100 + HANDLE_WIDTH_PX + 50}), makeCropper())).not.toThrow();
    expect(position).toBe(0.25);
  });

  test('a touch on the timeline is placed by the finger that moved', () => {
    const touch = Object.assign(new Event('touchmove'), {
      touches: [] as any[],
      changedTouches: [{clientX: 100 + HANDLE_WIDTH_PX + 150}]
    });

    let position: number | undefined;
    expect(() => position = getPositionInCropper(touch as any as TouchEvent, makeCropper())).not.toThrow();
    expect(position).toBe(0.75);
  });
});
