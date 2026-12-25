// @vitest-environment ./src/tests/domEnv.ts
import {
  getBuildOrder,
  getTinyAsrDecoding,
  getTinyAsrThreads,
  instantiateTinyAsr,
  loadFirstBuild,
  nextFileBeam,
  TinyAsrBuild
} from '@lib/dictation/tinyasr/builds';
import {TINYASR_API_VERSION, TinyAsrWasm, TinyLidWasm} from '@lib/dictation/tinyasr/wasm';
import type {PageToWorker, WorkerToPage} from '@lib/dictation/tinyasr/protocol';
import type {PageToEngineFrame} from '@lib/dictation/tinyasr/engineFrameDocument';

vi.mock('@lib/rootScope', () => ({default: {addEventListener: () => {}, removeEventListener: () => {}}}));

describe('build choice', () => {
  test('threads where they run: mt-relaxed, mt, relaxed, plain; else relaxed, plain', () => {
    expect(getBuildOrder(true)).toEqual(['mt-relaxed', 'mt', 'relaxed', 'plain']);
    expect(getBuildOrder(false)).toEqual(['relaxed', 'plain']);
  });

  test('as many threads as cores, up to four', () => {
    expect(getTinyAsrThreads(16)).toBe(4);
    expect(getTinyAsrThreads(4)).toBe(4);
    expect(getTinyAsrThreads(3)).toBe(3);
    expect(getTinyAsrThreads(1)).toBe(1);
    expect(getTinyAsrThreads(undefined as unknown as number)).toBe(1);
  });

  test('tiers: the threaded build decodes greedy (beam 1) at full rate, as tinyasr\'s demo; a single thread with beam 4 and tinyasr\'s low-CPU mode', () => {
    expect(getTinyAsrDecoding(4)).toEqual({beam: 1, lowCpu: false});
    expect(getTinyAsrDecoding(2)).toEqual({beam: 1, lowCpu: false});
    expect(getTinyAsrDecoding(1)).toEqual({beam: 4, lowCpu: true});
  });

  test('automatic recognition ignores very short samples and avoids oscillating after a change in decoding cost', () => {
    expect(nextFileBeam(1, 1, 0.1)).toBe(1);
    expect(nextFileBeam(4, 1, 1)).toBe(4);
    expect(nextFileBeam(2, 10, 1.9)).toBe(4);
    expect(nextFileBeam(4, 10, 2.5)).toBe(4);
    expect(nextFileBeam(4, 10, 3.2)).toBe(2);
    expect(nextFileBeam(2, 10, 4.1)).toBe(1);
    expect(nextFileBeam(1, 10, 3.1)).toBe(1);
    expect(nextFileBeam(1, 10, 2.8)).toBe(2);
  });

  test('the first build that starts is the one; each failure passes on to the next', async() => {
    const failed: TinyAsrBuild[] = [];
    const tried: TinyAsrBuild[] = [];
    const result = await loadFirstBuild(getBuildOrder(true), async(build) => {
      tried.push(build);
      if(build !== 'relaxed') throw new Error(`${build} does not start`);
      return build.length;
    }, (build) => failed.push(build));
    expect(result).toEqual({build: 'relaxed', value: 7});
    expect(tried).toEqual(['mt-relaxed', 'mt', 'relaxed']);
    expect(failed).toEqual(['mt-relaxed', 'mt']);

    await expect(loadFirstBuild(['plain'], async() => {
      throw new Error('nothing');
    })).rejects.toThrow('nothing');
  });
});

describe('starting a build', () => {
  let env: {
    isolated: boolean,
    cores: number,
    invalid: string[],
    version: number,
    helper: 'up' | 'error' | 'silent',
    helpersStarted: number
  };
  const fetched: string[] = [];
  const workers: {terminated: boolean}[] = [];

  class FakeWorker extends EventTarget {
    public terminated = false;
    constructor() {
      super();
      workers.push(this);
    }

    postMessage(message: {stackTop: number, tls: number}) {
      ++env.helpersStarted;
      expect(message.stackTop).toBeGreaterThan(0);
      setTimeout(() => {
        if(env.helper === 'up') this.dispatchEvent(new MessageEvent('message', {data: 'up'}));
        else if(env.helper === 'error') this.dispatchEvent(new Event('error'));
      });
    }

    terminate() {
      this.terminated = true;
    }
  }

  const instanceFor = (url: string, imports: WebAssembly.Imports) => {
    let next = 16;
    const memory = imports.env.memory as WebAssembly.Memory || new WebAssembly.Memory({initial: 1});
    return {
      exports: {
        ...(url.includes('-mt') ? {} : {memory}),
        tinyasr_version: () => env.version,
        tinyasr_web_task: () => {},
        tinyasr_alloc: (n: number) => (next += n + 16) - n,
        __tls_size: {value: 64}
      }
    };
  };

  beforeEach(() => {
    env = {isolated: false, cores: 8, invalid: [], version: TINYASR_API_VERSION, helper: 'up', helpersStarted: 0};
    fetched.length = workers.length = 0;
    vi.stubGlobal('crossOriginIsolated', false);
    Object.defineProperty(self, 'crossOriginIsolated', {get: () => env.isolated, configurable: true});
    vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockImplementation(() => env.cores);
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('fetch', vi.fn(async(url: string) => {
      fetched.push(url);
      return new Response(new TextEncoder().encode(url));
    }));
    vi.spyOn(WebAssembly, 'validate').mockImplementation((bytes) => {
      const url = new TextDecoder().decode(bytes as ArrayBuffer);
      return !env.invalid.some((build) => url.includes(build));
    });
    vi.spyOn(WebAssembly, 'compile').mockImplementation(async(bytes) => ({url: new TextDecoder().decode(bytes as ArrayBuffer)}) as unknown as WebAssembly.Module);
    vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async(module: {url: string}, imports: WebAssembly.Imports) => {
      return instanceFor(module.url, imports);
    }) as unknown as typeof WebAssembly.instantiate);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const builtFrom = () => fetched.map((url) => url.match(/tinyasr(-[a-z-]+)?\.wasm/)![0]);

  test('a page that is not isolated: relaxed, one thread, no helper', async() => {
    const loaded = await instantiateTinyAsr();
    expect(loaded).toMatchObject({build: 'relaxed', threads: 1});
    expect(builtFrom()).toEqual(['tinyasr-relaxed.wasm']);
    expect(env.helpersStarted).toBe(0);
  });

  test('no relaxed SIMD: plain', async() => {
    env.invalid = ['relaxed'];
    expect(await instantiateTinyAsr()).toMatchObject({build: 'plain', threads: 1});
  });

  test('isolated, eight cores: mt-relaxed on four threads (three helpers), on shared memory', async() => {
    env.isolated = true;
    const loaded = await instantiateTinyAsr();
    expect(loaded).toMatchObject({build: 'mt-relaxed', threads: 4});
    expect(env.helpersStarted).toBe(3);
    expect(loaded.asr.memory.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(workers.some((worker) => worker.terminated)).toBe(false);
  });

  test('isolated without relaxed SIMD: mt; two cores: two threads', async() => {
    env.isolated = true;
    env.invalid = ['relaxed'];
    env.cores = 2;
    expect(await instantiateTinyAsr()).toMatchObject({build: 'mt', threads: 2});
    expect(env.helpersStarted).toBe(1);
  });

  test('isolated, one core: no threads to share with, relaxed', async() => {
    env.isolated = true;
    env.cores = 1;
    expect(await instantiateTinyAsr()).toMatchObject({build: 'relaxed', threads: 1});
  });

  test('a helper thread that fails: its workers go, the next builds are tried, down to the single-threaded one', async() => {
    env.isolated = true;
    env.helper = 'error';
    const failed: string[] = [];
    expect(await instantiateTinyAsr((build) => failed.push(build))).toMatchObject({build: 'relaxed', threads: 1});
    expect(failed).toEqual(['mt-relaxed', 'mt']);
    expect(workers.length).toBe(6);
    expect(workers.every((worker) => worker.terminated)).toBe(true);
  });

  test('helper threads that never start: given up after a while, single-threaded', async() => {
    vi.useFakeTimers();
    try {
      env.isolated = true;
      env.helper = 'silent';
      const loading = instantiateTinyAsr();
      await vi.advanceTimersByTimeAsync(25e3);
      expect(await loading).toMatchObject({build: 'relaxed', threads: 1});
    } finally {
      vi.useRealTimers();
    }
  });

  test('version 9 is the one the glue speaks; another is refused', async() => {
    expect(TINYASR_API_VERSION).toBe(9);
    env.version = 6;
    await expect(instantiateTinyAsr()).rejects.toThrow('tinyasr 6, the glue speaks 9');
  });
});

describe('glue', () => {
  function memoryWith(strings: Record<number, string>) {
    const memory = new WebAssembly.Memory({initial: 1});
    const bytes = new Uint8Array(memory.buffer);
    for(const [p, text] of Object.entries(strings)) bytes.set(new TextEncoder().encode(text + '\0'), +p);
    return memory;
  }

  test('the languages a loaded model\'s file declares, read through tinyasr_lang', () => {
    const memory = memoryWith({100: 'en', 200: 'uz-Latn', 300: 'uz-Cyrl'});
    const asr = new TinyAsrWasm({exports: {
      memory,
      tinyasr_version: () => 9,
      tinyasr_lang_count: () => 3,
      tinyasr_lang: (_models: number, i: number) => [100, 200, 300][i]
    }} as unknown as WebAssembly.Instance);
    expect(asr.languages(1)).toEqual(['en', 'uz-Latn', 'uz-Cyrl']);
  });

  test('a session is started with the beam and tinyasr\'s low-CPU mode asked for', () => {
    let next = 16;
    const sessionNew = vi.fn(() => 7);
    const asr = new TinyAsrWasm({exports: {
      memory: new WebAssembly.Memory({initial: 1}),
      tinyasr_version: () => 9,
      tinyasr_alloc: (n: number) => (next += n + 16) - n,
      tinyasr_dealloc: () => {},
      tinyasr_clock: () => 42,
      tinyasr_session_new: sessionNew
    }} as unknown as WebAssembly.Instance);
    expect(() => asr.newSession(1, 'en,ru')).toThrow();
    expect(asr.newSession(1, 'en', 2, true)).toBe(7);
    // * models, langs, start_lang, clock, beam, low_cpu (include/tinyasr.h)
    expect(sessionNew).toHaveBeenLastCalledWith(1, expect.any(Number), expect.any(Number), 42, 2, 1);
    asr.newSession(1, 'en', 4);
    expect(sessionNew).toHaveBeenLastCalledWith(1, expect.any(Number), expect.any(Number), 42, 4, 0);
  });

  test('a file is started with the beam asked for; none: tinyasr\'s own (0)', () => {
    let next = 16;
    const fileNew = vi.fn(() => 9);
    const asr = new TinyAsrWasm({exports: {
      memory: new WebAssembly.Memory({initial: 1}),
      tinyasr_version: () => 9,
      tinyasr_alloc: (n: number) => (next += Math.ceil(n / 16) * 16 + 16) - Math.ceil(n / 16) * 16,
      tinyasr_dealloc: () => {},
      tinyasr_file_new: fileNew
    }} as unknown as WebAssembly.Instance);
    const pcm = new Float32Array(640);
    expect(() => asr.newFile(1, pcm, '')).toThrow();
    expect(asr.newFile(1, pcm, 'en', 1)).toBe(9);
    expect(fileNew).toHaveBeenLastCalledWith(1, expect.any(Number), 640, expect.any(Number), 1);
    asr.newFile(1, pcm, 'en');
    expect(fileNew).toHaveBeenLastCalledWith(1, expect.any(Number), 640, expect.any(Number), 0);
  });

  test('tinylid\'s probabilities are limited to the allowed languages (tinylid_restrict, in place)', () => {
    const memory = memoryWith({100: 'en', 110: 'ru', 120: 'uk', 130: 'other'});
    let next = 1024;
    const restricted: string[] = [];
    const exports = {
      memory,
      tinylid_alloc: (n: number) => {
        const p = Math.ceil(next / 16) * 16;
        next = p + n;
        return p;
      },
      tinylid_dealloc: () => {},
      tinylid_load: () => 1,
      tinylid_num_languages: () => 4,
      tinylid_language: (_model: number, i: number) => [100, 110, 120, 130][i],
      tinylid_predict: (_model: number, _audio: number, _n: number, _rate: number, _exact: number, probs: number) => {
        new Float32Array(memory.buffer, probs, 4).set([0.1, 0.2, 0.6, 0.1]);
        return 0;
      },
      tinylid_restrict: (_model: number, probs: number, langs: number, out: number) => {
        const bytes = new Uint8Array(memory.buffer);
        let end = langs;
        while(bytes[end]) ++end;
        restricted.push(new TextDecoder().decode(bytes.slice(langs, end)));
        expect(out).toBe(probs);
        new Float32Array(memory.buffer, out, 4).set([0.1, 0.8, 0, 0.1]);
        return 0;
      }
    };
    const lid = new TinyLidWasm({exports} as unknown as WebAssembly.Instance, new Uint8Array(8));
    expect(lid.languages).toEqual(['en', 'ru', 'uk', 'other']);

    const probabilities = lid.predict(new Float32Array(160), 16000, ['ru', 'en'])!;
    expect(restricted).toEqual(['ru,en']);
    expect(probabilities.get('ru')).toBeCloseTo(0.8);
    expect(probabilities.get('uk')).toBe(0);

    expect(lid.predict(new Float32Array(160), 16000)!.get('uk')).toBeCloseTo(0.6);
    expect(restricted).toHaveLength(1);
  });

  test('tinylid uses imported memory and its own helpers for longer probes until the model is retired', () => {
    const memory = memoryWith({100: 'en'});
    const pool = {memory, threads: 4, terminate: vi.fn()};
    const serial = vi.fn(() => 0);
    const parallel = vi.fn(() => 0);
    const configure = vi.fn();
    const lid = new TinyLidWasm({exports: {
      tinylid_alloc: () => 256,
      tinylid_dealloc: () => {},
      tinylid_load: () => 7,
      tinylid_num_languages: () => 1,
      tinylid_language: () => 100,
      tinylid_web_set_threads: configure,
      tinylid_predict: serial,
      tinylid_predict_parallel: parallel
    }} as unknown as WebAssembly.Instance, new Uint8Array(8), pool);
    expect(configure).toHaveBeenCalledWith(7, 4);
    expect(lid.languages).toEqual(['en']);
    lid.predict(new Float32Array(4000), 4000);
    expect(serial).toHaveBeenCalledOnce();
    lid.predict(new Float32Array(12000), 4000);
    expect(parallel).toHaveBeenCalledOnce();
    lid.stopThreads();
    expect(pool.terminate).toHaveBeenCalledOnce();
    lid.predict(new Float32Array(12000), 4000);
    expect(serial).toHaveBeenCalledTimes(2);
  });
});

describe('tinyasr engine frame isolation', () => {
  class FakeWorker extends EventTarget {
    public static all: FakeWorker[] = [];
    public sent: PageToWorker[] = [];
    public terminated = false;
    constructor(public url: string | URL) {
      super();
      FakeWorker.all.push(this);
    }

    postMessage(message: PageToWorker) {
      this.sent.push(message);
    }

    terminate() {
      this.terminated = true;
    }
  }

  type Client = typeof import('@lib/dictation/tinyasr/engineClient');
  let client: Client;
  const opened: MessagePort[] = [];

  const warm: PageToWorker = {type: 'warm', modelId: 'en-ru-uk'};
  const file: PageToWorker = {type: 'file', id: 1, options: {modelId: 'en-ru-uk', languages: ['en']}, key: 1};
  const frames = () => [...document.querySelectorAll('iframe')];

  function connectOf(frame: HTMLIFrameElement) {
    const post = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {});
    frame.dispatchEvent(new Event('load'));
    expect(post).toHaveBeenCalledTimes(1);
    const [data, targetOrigin, transfer] = post.mock.calls[0] as unknown as [PageToEngineFrame, string, Transferable[]];
    opened.push(data.port, data.control);
    return {data, targetOrigin, transfer};
  }

  function hear(port: MessagePort) {
    const heard: PageToWorker[] = [];
    port.onmessage = (event) => heard.push(event.data);
    return heard;
  }

  function setCredentialless(on: boolean) {
    if(on) Object.defineProperty(HTMLIFrameElement.prototype, 'credentialless', {value: false, configurable: true});
    else delete (HTMLIFrameElement.prototype as any).credentialless;
  }

  function setIsolated(on: boolean) {
    Object.defineProperty(window, 'crossOriginIsolated', {value: on, configurable: true});
  }

  beforeEach(async() => {
    vi.resetModules();
    FakeWorker.all = [];
    vi.stubGlobal('Worker', FakeWorker);
    setCredentialless(true);
    setIsolated(false);
    client = await import('@lib/dictation/tinyasr/engineClient');
  });

  afterEach(() => {
    client.acquireEngine().discard();
    frames().forEach((frame) => frame.remove());
    opened.splice(0).forEach((port) => port.close());
    setCredentialless(false);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('a page that is not isolated opens one hidden frame of its own, out of reach, and waits for it', () => {
    const engine = client.acquireEngine();
    engine.worker.postMessage(warm);
    client.acquireEngine().release();

    expect(frames()).toHaveLength(1);
    const [frame] = frames();
    expect(new URL(frame.src).pathname).toBe('/tinyasr-engine.html');
    expect(new URL(frame.src).origin).toBe(location.origin);
    expect(frame.hidden).toBe(true);
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(frame.tabIndex).toBe(-1);
    expect(frame.hasAttribute('inert')).toBe(true);
    expect(FakeWorker.all).toHaveLength(0);
  });

  test('the frame is asked, by the same origin only, to start the worker from a URL of the app\'s own', () => {
    client.acquireEngine();
    const {data, targetOrigin, transfer} = connectOf(frames()[0]);
    expect(targetOrigin).toBe(location.origin);
    expect(data.type).toBe('tweb-tinyasr-connect');
    expect(new URL(data.url).origin).toBe(location.origin);
    expect(transfer).toEqual([data.port, data.control]);
  });

  test('an isolated frame: everything said meanwhile reaches the worker over the port, in order, and its answers come back', async() => {
    const engine = client.acquireEngine();
    engine.worker.postMessage(warm);
    engine.worker.postMessage(file);
    const {data} = connectOf(frames()[0]);
    const heard = hear(data.port);
    const replies: WorkerToPage[] = [];
    const errors: Event[] = [];
    client.listenToEngine(engine, (message) => replies.push(message), (event) => errors.push(event));

    data.control.postMessage({type: 'isolated', value: true});
    await vi.waitFor(() => expect(heard).toEqual([warm, file]));
    expect(FakeWorker.all).toHaveLength(0);

    engine.worker.postMessage({type: 'abort', id: 1});
    await vi.waitFor(() => expect(heard).toHaveLength(3));

    const reply: WorkerToPage = {type: 'fileError', id: 1, error: 'engine', message: 'the audio is not here'};
    data.port.postMessage(reply);
    await vi.waitFor(() => expect(replies).toEqual([reply]));

    data.control.postMessage({type: 'error', message: 'boom'});
    await vi.waitFor(() => expect(errors).toHaveLength(1));
  });

  test('the engine retired: its frame goes with it', async() => {
    const engine = client.acquireEngine();
    const {data} = connectOf(frames()[0]);
    const heard = hear(data.port);
    data.control.postMessage({type: 'isolated', value: true});
    engine.worker.postMessage(warm);
    await vi.waitFor(() => expect(heard).toEqual([warm]));
    engine.discard();
    expect(frames()).toHaveLength(0);
    expect(client.acquireEngine().worker).not.toBe(engine.worker);
  });

  async function expectFallBack(fail: (data: PageToEngineFrame) => void | Promise<void>) {
    const engine = client.acquireEngine();
    engine.worker.postMessage(warm);
    const {data} = connectOf(frames()[0]);
    const heard = hear(data.port);
    await fail(data);

    await vi.waitFor(() => expect(FakeWorker.all).toHaveLength(1));
    expect(FakeWorker.all[0].sent).toEqual([warm]);
    expect(frames()).toHaveLength(0);
    expect(heard).toEqual([]);

    engine.discard();
    client.acquireEngine().worker.postMessage(file);
    expect(frames()).toHaveLength(0);
    expect(FakeWorker.all).toHaveLength(2);
    expect(FakeWorker.all[1].sent).toEqual([file]);
  }

  test('a frame that is not isolated is dropped for the page\'s own worker, for the page\'s life', async() => {
    await expectFallBack((data) => data.control.postMessage({type: 'isolated', value: false}));
  });

  test('a frame that does not answer within 1.5 s is dropped the same way', async() => {
    vi.useFakeTimers();
    await expectFallBack(() => {
      vi.advanceTimersByTime(1499);
      expect(FakeWorker.all).toHaveLength(0);
      vi.advanceTimersByTime(1);
      vi.useRealTimers();
    });
  });

  test('an answer after the page gave up on the frame changes nothing', async() => {
    vi.useFakeTimers();
    client.acquireEngine();
    const {data} = connectOf(frames()[0]);
    vi.advanceTimersByTime(1500);
    vi.useRealTimers();
    data.control.postMessage({type: 'isolated', value: true});
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(FakeWorker.all).toHaveLength(1);
    client.acquireEngine().worker.postMessage(warm);
    expect(FakeWorker.all[0].sent).toEqual([warm]);
  });

  test('an isolated page starts the worker itself, without a frame', () => {
    setIsolated(true);
    client.acquireEngine().worker.postMessage(warm);
    expect(frames()).toHaveLength(0);
    expect(FakeWorker.all).toHaveLength(1);
    expect(FakeWorker.all[0].sent).toEqual([warm]);
  });

  test('a browser that cannot isolate a frame starts the worker itself, without trying one', () => {
    setCredentialless(false);
    client.acquireEngine().worker.postMessage(warm);
    expect(frames()).toHaveLength(0);
    expect(FakeWorker.all).toHaveLength(1);
    expect(FakeWorker.all[0].sent).toEqual([warm]);
  });

  test('the page\'s own worker hears and fails as before', async() => {
    setCredentialless(false);
    const engine = client.acquireEngine();
    const replies: WorkerToPage[] = [];
    const errors: Event[] = [];
    client.listenToEngine(engine, (message) => replies.push(message), (event) => errors.push(event));
    const reply: WorkerToPage = {type: 'ready', id: 1};
    FakeWorker.all[0].dispatchEvent(new MessageEvent('message', {data: reply}));
    FakeWorker.all[0].dispatchEvent(new Event('error'));
    expect(replies).toEqual([reply]);
    expect(errors).toHaveLength(1);
    engine.discard();
    expect(FakeWorker.all[0].terminated).toBe(true);
  });

  test('a worker that fails to load in the frame, before it said it runs, is dropped for the page\'s own worker, for the page\'s life', async() => {
    await expectFallBack((data) => data.control.postMessage({type: 'error', message: 'the module did not load'}));
  });

  describe('the frame\'s document', () => {
    async function runFrame() {
      const html = (await import('node:fs')).readFileSync('public/tinyasr-engine.html', 'utf8');
      const code = html.match(/<script>([\s\S]*?)<\/script>/)![1];
      const listeners: ((event: Partial<MessageEvent>) => void)[] = [];
      const parent = {};
      const worker = new FakeWorker('');
      const frame = {
        parent,
        self: {crossOriginIsolated: true},
        location: {href: location.href, origin: location.origin},
        addEventListener: (_: string, listener: (event: Partial<MessageEvent>) => void) => listeners.push(listener),
        removeEventListener: () => {},
        Worker: function() {
          return worker;
        }
      };
      new Function(...Object.keys(frame), code)(...Object.values(frame));

      const engine = new MessageChannel();
      const control = new MessageChannel();
      opened.push(engine.port1, engine.port2, control.port1, control.port2);
      const told: unknown[] = [];
      control.port1.onmessage = (event) => told.push(event.data);
      listeners.forEach((listener) => listener({
        source: parent as Window,
        origin: location.origin,
        data: {type: 'tweb-tinyasr-connect', url: '/worker.js', port: engine.port2, control: control.port2}
      }));
      return {worker, told};
    }

    test('says it is isolated only once its worker said it runs', async() => {
      const {worker, told} = await runFrame();
      expect(worker.sent).toEqual([expect.objectContaining({type: 'connect'})]);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(told).toEqual([]);

      worker.dispatchEvent(new MessageEvent('message', {data: {type: 'connected'}}));
      await vi.waitFor(() => expect(told).toEqual([{type: 'isolated', value: true}]));
    });

    test('a worker that does not load is an error, and never isolated', async() => {
      const {worker, told} = await runFrame();
      worker.dispatchEvent(new ErrorEvent('error', {message: 'the module did not load'}));
      await vi.waitFor(() => expect(told).toEqual([{type: 'error', message: 'the module did not load'}]));
    });
  });

  describe('the service worker\'s answer for the frame', () => {
    const url = location.origin + '/tinyasr-engine.html';
    const navigation = {url, mode: 'navigate'} as Request;

    function stubCaches() {
      const kept = new Map<string, Response>();
      vi.stubGlobal('caches', {
        open: async() => ({put: async(key: string, response: Response) => {
          kept.set(key, response);
        }}),
        match: async(key: string) => kept.get(key)?.clone()
      });
      return kept;
    }

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    test('an offline load gets the frame of the last load, isolated', async() => {
      const kept = stubCaches();
      vi.stubGlobal('fetch', async() => new Response('<p>frame</p>', {status: 200}));
      const online = await (await import('@lib/dictation/tinyasr/engineFrameDocument')).fetchEngineFrame(navigation, 'assets');
      expect(online.headers.get('Document-Isolation-Policy')).toBe('isolate-and-credentialless');
      await vi.waitFor(() => expect(kept.has(url)).toBe(true));

      vi.stubGlobal('fetch', async() => {
        throw new TypeError('Failed to fetch');
      });
      const offline = await (await import('@lib/dictation/tinyasr/engineFrameDocument')).fetchEngineFrame(navigation, 'assets');
      expect(offline.headers.get('Document-Isolation-Policy')).toBe('isolate-and-credentialless');
      expect(await offline.text()).toBe('<p>frame</p>');
    });

    test('a stalled network: the frame of the last load answers well before the page gives up, and the network\'s is kept when it comes', async() => {
      const kept = stubCaches();
      vi.stubGlobal('fetch', async() => new Response('<p>old</p>', {status: 200}));
      const {fetchEngineFrame, TINYASR_FRAME_NETWORK_WAIT, TINYASR_FRAME_TIMEOUT} = await import('@lib/dictation/tinyasr/engineFrameDocument');
      await fetchEngineFrame(navigation, 'assets');
      await vi.waitFor(() => expect(kept.has(url)).toBe(true));

      let answer!: (response: Response) => void;
      vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => answer = resolve));
      vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
      try {
        let response: Response | undefined;
        fetchEngineFrame(navigation, 'assets').then((value) => response = value);
        await vi.advanceTimersByTimeAsync(TINYASR_FRAME_NETWORK_WAIT);
        expect(TINYASR_FRAME_NETWORK_WAIT).toBeLessThan(TINYASR_FRAME_TIMEOUT);
        expect(response?.headers.get('Document-Isolation-Policy')).toBe('isolate-and-credentialless');
        expect(await response!.text()).toBe('<p>old</p>');
      } finally {
        vi.useRealTimers();
      }

      answer(new Response('<p>new</p>', {status: 200}));
      await vi.waitFor(async() => expect(await kept.get(url)?.clone().text()).toBe('<p>new</p>'));
    });

    test('a server error answering at once: the frame of the last load, isolated; with nothing kept, the error as it came', async() => {
      const kept = stubCaches();
      const {fetchEngineFrame} = await import('@lib/dictation/tinyasr/engineFrameDocument');
      vi.stubGlobal('fetch', async() => new Response('busy', {status: 503}));
      expect((await fetchEngineFrame(navigation, 'assets')).status).toBe(503);

      vi.stubGlobal('fetch', async() => new Response('<p>frame</p>', {status: 200}));
      await fetchEngineFrame(navigation, 'assets');
      await vi.waitFor(() => expect(kept.has(url)).toBe(true));

      vi.stubGlobal('fetch', async() => new Response('busy', {status: 503}));
      const failed = await fetchEngineFrame(navigation, 'assets');
      expect(failed.status).toBe(200);
      expect(failed.headers.get('Document-Isolation-Policy')).toBe('isolate-and-credentialless');
      expect(await failed.text()).toBe('<p>frame</p>');
    });

    test('an offline load with nothing kept fails as the network did', async() => {
      stubCaches();
      vi.stubGlobal('fetch', async() => {
        throw new TypeError('Failed to fetch');
      });
      const {fetchEngineFrame} = await import('@lib/dictation/tinyasr/engineFrameDocument');
      await expect(fetchEngineFrame(navigation, 'assets')).rejects.toThrow('Failed to fetch');
    });
  });
});
