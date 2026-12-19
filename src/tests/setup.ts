import {afterAll, vi} from 'vitest';
import {resetNodeEnv} from './api/nodeEnv';
import {DOM_RESET_KEY, restoreDescriptors, snapshotDescriptors} from './helpers/envReset';
import {createTimerTracker} from './helpers/timerTracker';
import {ResizeObserverMock, resizeObserverCtorCallback, resizeObserverInstances} from './mocks/resizeObserver';
import {IntersectionObserverMock, ManualIntersectionObserverMock} from './mocks/intersectionObserver';

const UNFINISHED_RESET_KEY = Symbol.for('tweb.vitest.unfinishedFile');
const ACTIVE_TIMER_TRACKER_KEY = Symbol.for('tweb.vitest.activeTimerTracker');
const ACTIVE_CHANNELS_KEY = Symbol.for('tweb.vitest.activeBroadcastChannels');
const BASE_GLOBALS_KEY = Symbol.for('tweb.vitest.baseGlobalDescriptors');
const BASE_PROTOS_KEY = Symbol.for('tweb.vitest.baseProtoDescriptors');

// Built-in prototypes and Node globals mutated in place by polyfills or tests (e.g. navigator.connection).
const POLYFILLED_TARGETS: any[] = [
  Uint8Array.prototype,
  Promise.prototype,
  String.prototype,
  Number.prototype,
  Function.prototype,
  ...(typeof navigator !== 'undefined' ? [navigator, Object.getPrototypeOf(navigator)] : [])
].filter(Boolean);

// Globals initialized once by cached node_modules packages (e.g. prismjs) that stay loaded across soft resets.
const KEEP_EXTRA_GLOBALS = new Set<PropertyKey>(['Prism']);

// Keep Vitest internals, third-party deps, Solid runtime, and the setup harness itself cached across
// files (unless explicitly mocked by a test) so ResizeObserverMock/nodeEnv stay single-instance and
// only app modules re-evaluate per file.
const SKIP_RESET_RE = [
  /\/vitest\/dist\//,
  /vitest-virtual-\w+\/dist/,
  /@vitest\/dist/,
  /\/node_modules\//,
  /\/src\/vendor\/solid\//,
  /\/src\/tests\/mocks\/(resizeObserver|intersectionObserver)\.ts$/,
  /\/src\/tests\/helpers\/(envReset|timerTracker)\.ts$/,
  /\/src\/tests\/api\/nodeEnv\.ts$/
];

function resetEvaluatedAppModules() {
  (globalThis as any).__vitest_mocker__?.reset?.();
  const modules = (globalThis as any).__vitest_worker__?.evaluatedModules;
  if(modules?.idToModuleMap) {
    modules.idToModuleMap.forEach((node: any, id: string) => {
      const wasMocked = node?.meta && 'mockedModule' in node.meta;
      if(!wasMocked && SKIP_RESET_RE.some((re) => re.test(id))) return;
      node.promise = undefined;
      node.exports = undefined;
      node.evaluated = false;
      node.importers?.clear?.();
    });
  }
}

function isPreservedGlobalKey(key: PropertyKey) {
  return (
    KEEP_EXTRA_GLOBALS.has(key) ||
    (typeof key === 'string' && key.startsWith('__vitest')) ||
    (typeof key === 'symbol' && String(key).includes('vitest'))
  );
}

function restoreSharedTimers() {
  vi.useRealTimers();
  const tracker = (globalThis as any)[ACTIVE_TIMER_TRACKER_KEY] as ReturnType<typeof createTimerTracker> | undefined;
  if(tracker) {
    tracker.restore();
    (globalThis as any)[ACTIVE_TIMER_TRACKER_KEY] = undefined;
  }
}

function closeTrackedBroadcastChannels() {
  const channels = (globalThis as any)[ACTIVE_CHANNELS_KEY] as Set<BroadcastChannel> | undefined;
  if(!channels) return;
  for(const ch of channels) {
    try {
      ch.close();
    } catch{}
  }
  channels.clear();
}

function resetSharedWorkerState(
  baseDescriptors: Map<PropertyKey, PropertyDescriptor> | undefined,
  baseProtoDescriptors: Array<{target: any, descriptors: Map<PropertyKey, PropertyDescriptor>}> | undefined
) {
  closeTrackedBroadcastChannels();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetEvaluatedAppModules();
  if(baseProtoDescriptors) {
    for(const {target, descriptors} of baseProtoDescriptors) {
      restoreDescriptors(target, descriptors);
    }
  }
  if(baseDescriptors) {
    restoreDescriptors(globalThis, baseDescriptors, isPreservedGlobalKey);
  }
  (globalThis as any)[DOM_RESET_KEY]?.();
  (globalThis as any)[UNFINISHED_RESET_KEY] = false;
}

function installObserverDefaults() {
  // Define directly instead of via vi.stubGlobal so a test calling vi.unstubAllGlobals() restores
  // these defaults instead of deleting ResizeObserver / IntersectionObserver to undefined.
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    writable: true,
    enumerable: true,
    value: ResizeObserverMock
  });
  Object.defineProperty(globalThis, 'IntersectionObserver', {
    configurable: true,
    writable: true,
    enumerable: true,
    value: IntersectionObserverMock
  });
}

const workerState = (globalThis as any).__vitest_worker__;
const isSharedWorker = workerState?.config?.isolate === false;

// If the previous file threw during import (skipping afterAll), clean up before this file's imports run.
if(isSharedWorker && (globalThis as any)[UNFINISHED_RESET_KEY]) {
  restoreSharedTimers();
  resetSharedWorkerState((globalThis as any)[BASE_GLOBALS_KEY], (globalThis as any)[BASE_PROTOS_KEY]);
}

if(isSharedWorker) {
  (globalThis as any)[UNFINISHED_RESET_KEY] = true;
}

resetNodeEnv();
resizeObserverInstances.length = 0;
resizeObserverCtorCallback.mockClear();
ManualIntersectionObserverMock.reset();
installObserverDefaults();

const baseGlobalDescriptors: Map<PropertyKey, PropertyDescriptor> | undefined = isSharedWorker ?
  ((globalThis as any)[BASE_GLOBALS_KEY] ??= snapshotDescriptors(globalThis)) :
  undefined;
const baseProtoDescriptors: Array<{target: any, descriptors: Map<PropertyKey, PropertyDescriptor>}> | undefined = isSharedWorker ?
  ((globalThis as any)[BASE_PROTOS_KEY] ??= POLYFILLED_TARGETS.map((target) => ({target, descriptors: snapshotDescriptors(target)}))) :
  undefined;

// Track real Node timers and BroadcastChannels per file in shared workers so neither can leak into the next file.
if(isSharedWorker) {
  const tracker = createTimerTracker(globalThis, {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval
  });
  tracker.install();
  (globalThis as any)[ACTIVE_TIMER_TRACKER_KEY] = tracker;

  const OrigBroadcastChannel = globalThis.BroadcastChannel;
  if(typeof OrigBroadcastChannel === 'function') {
    const channels: Set<BroadcastChannel> = (globalThis as any)[ACTIVE_CHANNELS_KEY] ??= new Set();
    class TrackedBroadcastChannel extends OrigBroadcastChannel {
      constructor(name: string) {
        super(name);
        channels.add(this);
      }
      override close() {
        channels.delete(this);
        super.close();
      }
    }
    globalThis.BroadcastChannel = TrackedBroadcastChannel as any;
  }
}

if(isSharedWorker) {
  afterAll(async() => {
    vi.useRealTimers();

    // Drain any in-flight dynamic import() launched by this file while its mocks, globals,
    // and real-timer tracker are still active so timers scheduled by settling imports are cleared too.
    await vi.dynamicImportSettled();

    restoreSharedTimers();
    resetSharedWorkerState(baseGlobalDescriptors, baseProtoDescriptors);
  });
}
