// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import pause from '@helpers/schedulers/pause';
import {createGpuShaderWarmer, GPU_SHADER_STAGE_COUNT, warmAllGpuShaders} from '@lib/warmGpuShaders';
import {drawnByHand} from '@/tests/helpers/animationFrames';
import {makeFakeWebGL2Context, type FakeWebGLCounters} from '@/tests/helpers/fakeWebGL';

function expectWarmupHost(host: HTMLElement | null) {
  expect(host).toBeTruthy();
  expect(host!.getAttribute('aria-hidden')).toBe('true');
  expect(host!.dir).toBe('ltr');
  expect(host!.style.pointerEvents).toBe('none');
}

describe('createGpuShaderWarmer', () => {
  let drawFrames: ReturnType<typeof drawnByHand>;

  beforeEach(() => {
    drawFrames = drawnByHand(window);
    document.body.innerHTML = '';
    Object.defineProperty(document, 'hidden', {value: false, configurable: true});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  test('runs every stage with an aria-hidden host and leaves no DOM behind', async() => {
    const warmer = createGpuShaderWarmer({getWindow: () => window});
    const durations: number[] = [];
    let domStages = 0;

    while(!warmer.done) {
      let stageDone = false;
      warmer.step((stallMs) => {
        stageDone = true;
        durations.push(stallMs);
      });
      // YUV and WebGL steps await microtasks before mounting or completing.
      await pause(0);
      if(!stageDone) {
        expect(warmer.running).toBe(true);
        expectWarmupHost(document.body.firstElementChild as HTMLElement | null);
        ++domStages;
        for(let i = 0; i < 4; ++i) drawFrames();
      }
      expect(stageDone).toBe(true);
      expect(warmer.running).toBe(false);
      expect(document.body.childElementCount).toBe(0);
    }

    expect(domStages).toBe(9);
    expect(durations.length).toBe(GPU_SHADER_STAGE_COUNT);
    expect(durations.every((ms) => typeof(ms) === 'number' && ms >= 0)).toBe(true);
    expect(warmer.done).toBe(true);
  });

  test('reports max single-frame gap rather than total 4-frame wall time', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const warmer = createGpuShaderWarmer({getWindow: () => window});
    let reported = -1;
    warmer.step((stallMs) => {
      reported = stallMs;
    });
    // Four 16 ms frames total 64 ms wall time, but each individual frame is only 16 ms (no Metal stall).
    for(let i = 0; i < 4; ++i) {
      now += 16;
      drawFrames();
    }
    expect(reported).toBe(16);
  });

  test('abort immediately removes the mounted host and allows retrying the same stage', () => {
    const warmer = createGpuShaderWarmer({getWindow: () => window});
    let called = 0;
    warmer.step(() => {
      ++called;
    });
    expect(document.body.childElementCount).toBe(1);

    warmer.abort();
    expect(warmer.running).toBe(false);
    expect(document.body.childElementCount).toBe(0);

    for(let i = 0; i < 4; ++i) drawFrames();
    expect(called).toBe(0);
    expect(warmer.done).toBe(false);

    warmer.step(() => {
      ++called;
    });
    for(let i = 0; i < 4; ++i) drawFrames();
    expect(called).toBe(1);
    expect(document.body.childElementCount).toBe(0);
  });

  test('resuming spoiler WebGL warmup after aborting during pending shader fetch defers context creation and still compiles', async() => {
    let resolveFetch!: (text: string) => void;
    const fetchPromise = new Promise<string>((resolve) => {
      resolveFetch = resolve;
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve({
      ok: true,
      status: 200,
      text: () => fetchPromise
    } as Response));

    const counters: FakeWebGLCounters = {shaders: [], programs: [], lost: []};
    const fakeGl = makeFakeWebGL2Context(counters);
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    let webglContextsRequested = 0;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function(this: HTMLCanvasElement, kind: string) {
      if(kind === 'webgl2') {
        ++webglContextsRequested;
        return fakeGl as unknown as WebGL2RenderingContext;
      }
      return origGetContext.call(this, kind as any);
    });

    const warmer = createGpuShaderWarmer({getWindow: () => window});
    for(let i = 0; i < 9; ++i) {
      warmer.step(() => {});
      await pause(0);
      for(let f = 0; f < 4; ++f) drawFrames();
    }

    // Start spoiler stage (index 9), abort while fetch is still pending, then resume before fetch resolves.
    let doneCount = 0;
    warmer.step(() => {
      ++doneCount;
    });
    await Promise.resolve();
    warmer.abort();
    warmer.step(() => {
      ++doneCount;
    });
    await Promise.resolve();

    // No WebGL2 context should be allocated while shader fetches are still pending.
    expect(webglContextsRequested).toBe(0);

    resolveFetch('void main() {}');
    await pause(0);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(webglContextsRequested).toBe(1);
    expect(doneCount).toBe(1);
    expect(counters.shaders.length).toBe(2);
    expect(counters.programs.length).toBe(1);
    expect(counters.lost.length).toBe(1);
  });

  test('does not mount when the document is hidden', () => {
    Object.defineProperty(document, 'hidden', {value: true, configurable: true});
    const warmer = createGpuShaderWarmer({getWindow: () => window});
    warmer.step(() => {});
    expect(warmer.running).toBe(false);
    expect(document.body.childElementCount).toBe(0);
  });

  test('warmAllGpuShaders mounts all 9 DOM stages in parallel and cleans up all hosts', async() => {
    const done = warmAllGpuShaders(window);
    await Promise.resolve();
    await Promise.resolve();
    expect(document.body.childElementCount).toBe(9);
    for(const el of [...document.body.children] as HTMLElement[]) {
      expectWarmupHost(el);
    }
    for(let i = 0; i < 4; ++i) {
      drawFrames();
      await Promise.resolve();
    }
    await done;
    expect(document.body.childElementCount).toBe(0);
  });
});
