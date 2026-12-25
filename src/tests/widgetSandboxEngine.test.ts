// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {newQuickJSWASMModuleFromVariant, newVariant} from 'quickjs-emscripten-core';
import baseVariant from '@telegram/widget-sandbox-quickjs';
import {createGlue} from 'widget-sandbox/host/glue';
import {copyMaximum, instantiate, restoreVM, takeSnapshot, type Snapshot} from 'widget-sandbox/host/inline-snapshot';
import {instantiateSuspendable} from 'widget-sandbox/host/suspend';
import {LIMIT_DEFAULTS} from 'widget-sandbox/shared/protocol';
import isCollected from '@/tests/helpers/collectGarbage';
import {compileQuickJS, wasmBytes} from '@/tests/helpers/widgetSandboxEngines';

const BUNDLE = `(function(host) {
  globalThis.__twDispatch = function(kind, arg) {
    if(kind === 'event') {
      const {workMs, jobMs, ask} = JSON.parse(arg);
      if(ask) host('query', JSON.stringify({q: 'box', id: 2}));
      const t = Date.now();
      while(Date.now() - t < workMs) {}
      Promise.resolve().then(() => {
        const t = Date.now();
        while(Date.now() - t < jobMs) {}
        host('log', 'log:done');
      });
    }
    return '';
  };
})(__host);`;
const TIMEOUT = 30_000;
const engineKinds = ['plain', 'asyncify'] as const;
const compiledModules = {} as Record<typeof engineKinds[number], WebAssembly.Module>;
const bundleSnapshots = {} as Record<typeof engineKinds[number], Snapshot>;

beforeAll(async() => {
  for(const kind of engineKinds) {
    compiledModules[kind] = await compileQuickJS(kind);
    bundleSnapshots[kind] = await takeSnapshot(compiledModules[kind], BUNDLE);
  }
}, TIMEOUT);

const sliceOf = (kind: 'jspi' | 'asyncify') => LIMIT_DEFAULTS.cpuLimitMs * (kind === 'asyncify' ? 2 : 1);

async function runTogether(kind: 'jspi' | 'asyncify', work: (number | [number, number])[], ask = true) {
  const count = work.length;
  const engineKind = kind === 'jspi' ? 'plain' : 'asyncify';
  const module = compiledModules[engineKind];
  const snapshot = bundleSnapshots[engineKind];
  const config = {...LIMIT_DEFAULTS, visible: true, viewport: {innerWidth: 300, innerHeight: 300, dpr: 1}, theme: 'light'};
  const answers: (() => void)[] = [];
  const widgets = await Promise.all(Array.from({length: count}, async() => {
    const {memory, QuickJS, suspender} = await instantiateSuspendable(module, kind, snapshot.pages, copyMaximum(snapshot, config.memoryLimitBytes));
    const posted: {type: string, [key: string]: unknown}[] = [];
    const glue = createGlue({
      post: (msg) => posted.push(msg),
      ask: () => new Promise((resolve) => answers.push(() => resolve({json: '{"x":0,"y":0,"width":0,"height":0}', hostMs: 0})))
    });
    glue.adopt(restoreVM(QuickJS, memory, snapshot, config.memoryLimitBytes, suspender), {type: 'start', html: '', config});
    return {glue, posted};
  }));
  const ended = ({posted}: typeof widgets[number]) => posted.some((msg) => msg.type === 'log' || msg.type === 'dead');
  for(let i = 0; i < 100 && !widgets.every(({posted}) => posted.some((msg) => msg.type === 'loaded')); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  widgets.forEach(({glue}, i) => {
    const [workMs, jobMs] = typeof work[i] === 'number' ? [work[i], 20] : work[i];
    glue.receive({type: 'event', ev: {type: 'click', targetId: 2, workMs, jobMs, ask}});
  });
  expect(answers).toHaveLength(ask ? count : 0);
  for(const answer of answers) answer();
  for(let i = 0; i < 300 && !widgets.every(ended); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  for(const {glue} of widgets) glue.destroy();
  return widgets.map(({posted}) => posted.filter((msg) => msg.type === 'log' || msg.type === 'dead').map((msg) => String(msg.type === 'dead' ? msg.reason : msg.text)));
}

describe('the QuickJS build refuses `new super()` (fbc91d8)', () => {
  const script = (extra: string) => `class A {}
class B extends A { constructor() { ${extra} super(); } }`;

  function compile(kind: typeof engineKinds[number], code: string) {
    return newQuickJSWASMModuleFromVariant(newVariant(baseVariant, {wasmModule: () => compiledModules[kind]})).then((QuickJS) => {
      const vm = QuickJS.newContext();
      try {
        const result = vm.evalCode(code, 'widget.js', {type: 'global', compileOnly: true});
        if(result.error) {
          const error = vm.dump(result.error) as {name: string, message: string};
          result.error.dispose();
          return error;
        }
        result.value.dispose();
        return null;
      } finally {
        vm.dispose();
      }
    });
  }

  for(const kind of engineKinds) {
    it(`compiles a constructor that calls super() (${kind})`, async() => {
      expect(await compile(kind, script(''))).toBeNull();
    }, TIMEOUT);

    it(`fails to compile \`new super()\` (even in dead code) with a SyntaxError (${kind})`, async() => {
      expect(await compile(kind, script('if(0) new super();'))).toMatchObject({name: 'SyntaxError'});
    }, TIMEOUT);
  }
});

describe('a textContent write and the live collections (sandbox/capture.ts)', () => {
  it('counts the tree as changed after its steps, where widget code ran among them', async() => {
    const globals = globalThis as any;
    const prevHost = globals.__host;
    const prevHostBinary = globals.__hostBinary;
    globals.__host ??= (): undefined => undefined;
    globals.__hostBinary ??= (): null => null;
    try {
      const [{document}, {collectPrototypes, domGeneration, installDirtyTracking}] = await Promise.all([
        import('widget-sandbox/sandbox/dom'),
        import('widget-sandbox/sandbox/capture')
      ]);
      const samples = [
        document, document.createElement('div'), document.createElement('input'), document.createElement('select'), document.createElement('option'),
        document.createElement('textarea'), document.createElement('canvas'), document.createElement('template'),
        document.createElementNS('http://www.w3.org/2000/svg', 'svg'), document.createTextNode(''), document.createComment(''),
        document.createDocumentFragment(), document.createAttribute('x')
      ];
      installDirtyTracking(collectPrototypes(samples), Object.getPrototypeOf(document.createElement('div').classList));

      const parent = document.createElement('div');
      document.body.append(parent);
      parent.append(document.createElement('p'), document.createElement('p'));
      const first = parent.firstElementChild!;
      const remove = first.remove;
      let readAt = -1;
      Object.defineProperty(first, 'remove', {
        configurable: true,
        get() {
          if(first.parentNode) {
            remove.call(first);
            readAt = domGeneration();
          }
          return remove;
        }
      });
      parent.textContent = 'done';
      expect(parent.children).toHaveLength(0);
      expect(readAt).toBeGreaterThan(-1);
      expect(domGeneration()).toBeGreaterThan(readAt);
    } finally {
      globals.__host = prevHost;
      globals.__hostBinary = prevHostBinary;
    }
  });
});

describe('widgets resuming together on one engine thread (host/glue.ts)', () => {
  for(const kind of ['jspi', 'asyncify'] as const) {
    it(`charges each its own time, not the others' (${kind})`, async() => {
      expect(await runTogether(kind, new Array(6).fill(sliceOf(kind) / 2))).toEqual(new Array(6).fill(['done']));
    }, 30_000);

    it(`charges each its own time when none of them waits, started in one go (${kind})`, async() => {
      expect(await runTogether(kind, new Array(6).fill(sliceOf(kind) / 2), false)).toEqual(new Array(6).fill(['done']));
    }, 30_000);

    it(`still stops one that works past its slice after its answer, alone or among others (${kind})`, async() => {
      const past: [number, number] = [sliceOf(kind) * .6, sliceOf(kind) * .6], short = sliceOf(kind) / 4;
      expect(await runTogether(kind, [past])).toEqual([[expect.stringMatching(/^CPU limit exceeded/)]]);
      const together = await runTogether(kind, [short, past, short, past]);
      expect(together.map(([ended]) => ended.startsWith('CPU limit exceeded') ? 'stopped' : ended)).toEqual(['done', 'stopped', 'done', 'stopped']);
    }, 30_000);
  }
});

describe('a browser with WebAssembly off', () => {
  it('loads the client\'s widget runtime, which says widgets cannot run there', async() => {
    const g = globalThis as {WebAssembly?: typeof WebAssembly};
    const wasm = g.WebAssembly;
    delete g.WebAssembly;
    try {
      vi.resetModules();
      const {suspendKind} = await import('widget-sandbox/host/suspend-kind');
      expect(suspendKind()).toBe('asyncify');
      const {isWidgetSandboxSupported} = await import('@lib/widgetSandbox/runtime');
      expect(isWidgetSandboxSupported()).toBe(false);
    } finally {
      g.WebAssembly = wasm;
      vi.resetModules();
    }
  });
});

describe('the page\'s engine workers (host/engine-client.ts)', () => {
  class StandInWorker {
    static made: StandInWorker[] = [];
    sent: {type: string, shared?: unknown}[] = [];
    terminated = false;
    listeners = new Set<(e: {data: unknown}) => void>();
    onmessage: ((e: {data: unknown}) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      StandInWorker.made.push(this);
    }
    postMessage(msg: {type: string}) {
      this.sent.push(msg);
    }
    addEventListener(type: string, listener: (e: {data: unknown}) => void) {
      if(type === 'message') this.listeners.add(listener);
    }
    removeEventListener(type: string, listener: (e: {data: unknown}) => void) {
      if(type === 'message') this.listeners.delete(listener);
    }
    terminate() {
      this.terminated = true;
    }
  }

  async function engineClient() {
    StandInWorker.made = [];
    vi.resetModules();
    vi.doMock('virtual:sandbox-bundle', () => ({default: ''}));
    vi.stubGlobal('Worker', StandInWorker);
    vi.useFakeTimers();
    return import('widget-sandbox/host/engine-client');
  }

  async function startTwo() {
    const {reserveEngine, setEngineOptions} = await engineClient();
    setEngineOptions({engines: 2});
    for(let i = 0; i < 5; i++) void reserveEngine().catch(() => {});
    expect(StandInWorker.made).toHaveLength(2);
    return StandInWorker.made;
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock('virtual:sandbox-bundle');
    vi.resetModules();
  });

  it('posts a widget\'s messages once its engine has booted, and none of a widget closed before that', async() => {
    const {openEngineChannel} = await engineClient();
    const ready = {data: {type: 'ready', kind: 'jspi', bootMs: 1}};
    const parked = openEngineChannel(() => {});
    parked.send({type: 'start', html: '', config: {}});
    parked.close();
    const [engine] = StandInWorker.made;
    engine.onmessage!(ready);
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.sent.map(({type}) => type)).toEqual(['boot']);
    const shown = openEngineChannel(() => {});
    shown.send({type: 'start', html: '', config: {}});
    shown.close();
    expect(engine.sent.map(({type}) => type)).toEqual(['boot', 'start', 'input']);
  });

  it('keeps the last engine left for the longer wait once its widgets are gone, also when the other went idle with it', async() => {
    const {openEngineChannel, setEngineOptions} = await engineClient();
    setEngineOptions({engines: 2});
    const channels = Array.from({length: 5}, () => openEngineChannel(() => {}));
    const [first, second] = StandInWorker.made;
    first.onmessage!({data: {type: 'ready', kind: 'jspi', bootMs: 1}});
    await vi.advanceTimersByTimeAsync(0);
    for(const listener of first.listeners) listener({data: {type: 'shared', kind: 'jspi', module: 'm', snapshot: 's'}});
    await vi.advanceTimersByTimeAsync(0);
    second.onmessage!({data: {type: 'ready', kind: 'jspi', bootMs: 1}});
    for(const channel of channels) channel.close();
    await vi.advanceTimersByTimeAsync(30_000);
    expect([first.terminated, second.terminated]).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 30_000 - 1);
    expect(second.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(second.terminated).toBe(true);
  });

  it('boots from the snapshot the first one shares once it is ready', async() => {
    const [first, second] = await startTwo();
    first.onmessage!({data: {type: 'ready', kind: 'jspi', bootMs: 1}});
    await vi.advanceTimersByTimeAsync(0);
    expect(first.sent.map(({type}) => type)).toEqual(['boot', 'share']);
    for(const listener of first.listeners) listener({data: {type: 'shared', kind: 'jspi', module: 'm', snapshot: 's'}});
    await vi.advanceTimersByTimeAsync(0);
    expect(second.sent).toMatchObject([{type: 'boot', shared: {type: 'shared', module: 'm', snapshot: 's'}}]);
    expect(first.listeners.size).toBe(0);
  });

  it('lets go of the snapshot it handed over, while the first engine runs on', async() => {
    const [first, second] = await startTwo();
    first.onmessage!({data: {type: 'ready', kind: 'jspi', bootMs: 1}});
    await vi.advanceTimersByTimeAsync(0);
    const snapshot = (() => {
      const shared = {bytes: new Uint8Array(1 << 20)};
      for(const listener of first.listeners) listener({data: {type: 'shared', kind: 'jspi', module: 'm', snapshot: shared}});
      return new WeakRef(shared);
    })();
    await vi.advanceTimersByTimeAsync(0);
    expect(second.sent.map(({type}) => type)).toEqual(['boot']);
    expect(second.sent[0].shared).toBeTruthy();
    second.sent.length = 0;
    vi.useRealTimers();
    expect(await isCollected(snapshot)).toBe(true);
    expect(first.terminated).toBe(false);
  });

  it('asks the first one for nothing once it is ready after the second gave up waiting, and leaves no listener on it', async() => {
    const [first, second] = await startTwo();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(second.sent).toMatchObject([{type: 'boot', shared: undefined}]);
    first.onmessage!({data: {type: 'ready', kind: 'jspi', bootMs: 1}});
    await vi.advanceTimersByTimeAsync(0);
    expect(first.sent.map(({type}) => type)).toEqual(['boot']);
    expect(first.listeners.size).toBe(0);
  });
});

describe('a glue that was stopped (host/glue.ts)', () => {
  const config = {...LIMIT_DEFAULTS, visible: true, viewport: {innerWidth: 300, innerHeight: 300, dpr: 1}, theme: 'light'};

  it('does not keep a VM handed to it after', async() => {
    const module = compiledModules.plain;
    const snapshot = bundleSnapshots.plain;
    const posted: string[] = [];
    const glue = createGlue({post: (msg) => posted.push(msg.type), query: () => ({json: '{}'})});
    glue.destroy();
    const memory = await (async() => {
      const made = await instantiate(module, snapshot.pages, copyMaximum(snapshot, config.memoryLimitBytes));
      glue.adopt(restoreVM(made.QuickJS, made.memory, snapshot, config.memoryLimitBytes), {type: 'start', html: '', config});
      return new WeakRef(made.memory);
    })();
    expect(await isCollected(memory)).toBe(true);
    expect(posted).toEqual([]);
  });

  it('warms up no engine for an `init` that came after its `stop`', async() => {
    const wasm = wasmBytes('plain');
    const Memory = WebAssembly.Memory;
    let made = 0;
    WebAssembly.Memory = Object.assign(function(descriptor: WebAssembly.MemoryDescriptor) {
      ++made;
      return new Memory(descriptor);
    }, {prototype: Memory.prototype}) as unknown as typeof WebAssembly.Memory;
    const posted: string[] = [];
    try {
      const glue = createGlue({post: (msg) => posted.push(msg.type), query: () => ({json: '{}'})});
      glue.receive({type: 'stop'});
      glue.receive({
        type: 'init', html: '', transport: 'frame', wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength),
        sandboxBundle: 'globalThis.__twDispatch = function() { return ""; };', config
      });
      await new Promise((resolve) => setTimeout(resolve, 1000));
    } finally {
      WebAssembly.Memory = Memory;
    }
    expect({made, posted}).toEqual({made: 0, posted: []});
  });
});
