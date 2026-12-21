/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import tinyasrWasmUrl from '@vendor/tinyasr/tinyasr.wasm?url';
import tinyasrRelaxedWasmUrl from '@vendor/tinyasr/tinyasr-relaxed.wasm?url';
import tinyasrMtWasmUrl from '@vendor/tinyasr/tinyasr-mt.wasm?url';
import tinyasrMtRelaxedWasmUrl from '@vendor/tinyasr/tinyasr-mt-relaxed.wasm?url';
import fetchArrayBuffer from '@helpers/fetchArrayBuffer';
import type {TinyAsrBeam} from '@lib/dictation/tinyasr/protocol';
import {
  claimTasks,
  CTL_BYTES,
  CTL_CTX,
  CTL_DONE,
  CTL_N,
  CTL_NEXT,
  CTL_STEP,
  CTL_TASK,
  THREAD_SPIN,
  threadExports,
  type ThreadPool,
  type ThreadStart
} from '@lib/dictation/tinyasr/threadControl';
import {TinyAsrWasm} from '@lib/dictation/tinyasr/wasm';

/** The threaded builds need a cross-origin isolated worker. A failed start, including any helper, passes to the next build. */

export type TinyAsrBuild = 'mt-relaxed' | 'mt' | 'relaxed' | 'plain';

// Tinyasr gains no speed from more than four threads.
export const TINYASR_MAX_THREADS = 4;
export const TINYASR_THREADS_TIMEOUT = 10e3;
const THREAD_STACK = 1 << 20;
// Match web/build.sh's initial and maximum imported memory in 64 KiB WebAssembly pages.
const SHARED_MEMORY_INITIAL = 1024;
const SHARED_MEMORY_MAXIMUM = 16384;

const BUILD_URLS: Record<TinyAsrBuild, string> = {
  'mt-relaxed': tinyasrMtRelaxedWasmUrl,
  'mt': tinyasrMtWasmUrl,
  'relaxed': tinyasrRelaxedWasmUrl,
  'plain': tinyasrWasmUrl
};

const isThreaded = (build: TinyAsrBuild) => build.startsWith('mt');

export function getTinyAsrThreads(hardwareConcurrency: number) {
  return Math.max(1, Math.min(TINYASR_MAX_THREADS, Math.floor(hardwareConcurrency) || 1));
}

export type TinyAsrDecoding = {beam: TinyAsrBeam, lowCpu: boolean};

/**
 * Two tiers. The threaded build decodes greedy (beam 1) at full rate, as tinyasr's demo page does: its words came in
 * half the time of beam 4's (per-word lag 180 vs 420 ms) with the same text. A single thread stays in low-CPU mode
 * with beam 4 (Android's lower tier, DictationAsr), which halves its lag and keeps it from growing over a long
 * dictation; the demo's greedy full-rate decoding fell behind on one thread.
 */
export function getTinyAsrDecoding(threads: number): TinyAsrDecoding {
  return threads > 1 ? {beam: 1, lowCpu: false} : {beam: 4, lowCpu: true};
}

// Keep headroom for subtitles at 2× playback. Beam 4 took a third longer than
// greedy on FLEURS, so leave a band between raising and lowering the beam.
export function nextFileBeam(beam: TinyAsrBeam, seconds: number, elapsed: number): TinyAsrBeam {
  if(seconds < 2) return beam;
  const cost = elapsed / seconds;
  if(cost >= .4 || (beam === 1 && cost >= .3)) return 1;
  if(cost <= .2 || (beam === 4 && cost < .3)) return 4;
  return 2;
}

export function canRunThreads() {
  try {
    if(!self.crossOriginIsolated || typeof(SharedArrayBuffer) !== 'function' || typeof(Worker) === 'undefined') return false;
    if(typeof(Atomics) === 'undefined' || typeof(Atomics.wait) !== 'function') return false;
    const memory = new WebAssembly.Memory({initial: 1, maximum: 1, shared: true});
    return memory.buffer instanceof SharedArrayBuffer;
  } catch{
    return false;
  }
}

export function availableThreads() {
  const threads = getTinyAsrThreads(navigator.hardwareConcurrency);
  return threads > 1 && canRunThreads() ? threads : 1;
}

export function getBuildOrder(threads: boolean): TinyAsrBuild[] {
  return threads ? ['mt-relaxed', 'mt', 'relaxed', 'plain'] : ['relaxed', 'plain'];
}

export async function loadFirstBuild<T>(
  builds: TinyAsrBuild[],
  load: (build: TinyAsrBuild) => Promise<T>,
  onFailure?: (build: TinyAsrBuild, err: unknown) => void
): Promise<{build: TinyAsrBuild, value: T}> {
  let error: unknown = new Error('no tinyasr build to try');
  for(const build of builds) {
    try {
      return {build, value: await load(build)};
    } catch(err) {
      error = err;
      onFailure?.(build, err);
    }
  }

  throw error;
}

async function compileBuild(build: TinyAsrBuild) {
  const bytes = await fetchArrayBuffer(BUILD_URLS[build]);
  if(!WebAssembly.validate(bytes)) throw new Error(`${build}: not supported here`);
  return WebAssembly.compile(bytes);
}

const now = () => performance.now() / 1000;

export async function startThreaded<T>(
  module: WebAssembly.Module,
  threads: number,
  create: (instance: WebAssembly.Instance, pool: ThreadPool) => T
) {
  const memory = new WebAssembly.Memory({initial: SHARED_MEMORY_INITIAL, maximum: SHARED_MEMORY_MAXIMUM, shared: true});
  const ctl = new Int32Array(new SharedArrayBuffer(CTL_BYTES));
  const helpers = threads - 1;
  const parallelFor = (n: number, task: number, ctx: number) => {
    ctl[CTL_N] = n;
    ctl[CTL_TASK] = task;
    ctl[CTL_CTX] = ctx;
    Atomics.store(ctl, CTL_NEXT, 0);
    Atomics.store(ctl, CTL_DONE, 0);
    Atomics.add(ctl, CTL_STEP, 1);
    Atomics.notify(ctl, CTL_STEP);
    claimTasks(ctl, n, task, ctx, run);

    // Wait for every helper before returning because the caller can release ctx as soon as the parallel step returns.
    for(let k = 0, done; (done = Atomics.load(ctl, CTL_DONE)) < helpers; ++k) {
      if(k > THREAD_SPIN) Atomics.wait(ctl, CTL_DONE, done, 1);
    }
  };

  const instance = await WebAssembly.instantiate(module, {env: {memory, now, parallel_for: parallelFor}});
  const {alloc, tlsSize, task: run} = threadExports(instance);
  const workers: Worker[] = [];
  const terminate = () => workers.forEach((worker) => worker.terminate());
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      let up = 0;
      timeout = setTimeout(() => reject(new Error('the helper threads did not start')), TINYASR_THREADS_TIMEOUT);
      const fail = (event: Event) => {
        if(up < helpers) event.preventDefault();
        reject(new Error(`a helper thread failed: ${(event as ErrorEvent).message || event.type}`));
      };

      for(let k = 0; k < helpers; ++k) {
        const worker = new Worker(new URL('./tinyasrThread.worker.ts', import.meta.url), {type: 'module'});
        workers.push(worker);
        worker.addEventListener('error', fail);
        worker.addEventListener('messageerror', fail);
        worker.addEventListener('message', () => {
          if(++up === helpers) resolve();
        }, {once: true});

        const stack = alloc(THREAD_STACK);
        const tls = alloc(Math.max(1, tlsSize));
        if(!stack || !tls) throw new Error('no memory for a helper thread');
        worker.postMessage({
          module,
          memory,
          ctl,
          stackTop: stack + THREAD_STACK,
          tls,
          spin: THREAD_SPIN
        } satisfies ThreadStart);
      }
    });
    return create(instance, {memory, threads, terminate});
  } catch(err) {
    terminate();
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function startBuild(build: TinyAsrBuild, threads: number) {
  const module = await compileBuild(build);
  if(isThreaded(build)) return startThreaded(module, threads, (instance, pool) => new TinyAsrWasm(instance, pool.memory, threads));
  return new TinyAsrWasm(await WebAssembly.instantiate(module, {env: {now}}));
}

export type LoadedTinyAsr = {asr: TinyAsrWasm, build: TinyAsrBuild, threads: number};

export async function instantiateTinyAsr(onFailure?: (build: TinyAsrBuild, err: unknown) => void): Promise<LoadedTinyAsr> {
  const threads = availableThreads();
  const order = getBuildOrder(threads > 1);
  const {build, value} = await loadFirstBuild(order, (build) => startBuild(build, threads), onFailure);
  return {asr: value, build, threads: isThreaded(build) ? threads : 1};
}
