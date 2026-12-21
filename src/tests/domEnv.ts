import type {Environment} from 'vitest/runtime';
import {builtinEnvironments, populateGlobal} from 'vitest/runtime';
import {DOM_RESET_KEY, deleteExtraOwnKeys, restoreDescriptors, snapshotDescriptors} from './helpers/envReset';
import {createTimerTracker, type TimerOriginals} from './helpers/timerTracker';

export {DOM_RESET_KEY};

const CACHE_KEY = Symbol.for('tweb.vitest.reusableJsdom');
const DEFAULT_URL = 'http://localhost:3000/';

type RootListenerEntry = [EventTarget, string, EventListenerOrEventListenerObject, any];

type ListenerTracker = {
  onAdd: (target: EventTarget, type: string, callback: any, options: any) => void,
  onRemove: (target: EventTarget, type: string, callback: any, options: any) => void
};

type DescriptorSnapshot = {
  target: any,
  descriptors: Map<PropertyKey, PropertyDescriptor>
};

type NodeCompatBase = {
  FormData: typeof FormData,
  Blob: typeof Blob,
  Request: typeof Request,
  URL: typeof URL
};

type CachedDom = {
  dom: any,
  implSymbol: symbol,
  nodeBase: NodeCompatBase,
  baseWindowKeys: Set<PropertyKey>,
  baseDocKeys: Set<PropertyKey>,
  descriptorSnapshots: DescriptorSnapshot[],
  origProtoAdd: EventTarget['addEventListener'],
  origProtoRemove: EventTarget['removeEventListener'],
  activeTracker: ListenerTracker | undefined,
  origTimers: TimerOriginals,
  origRaf: typeof requestAnimationFrame,
  origCancelRaf: typeof cancelAnimationFrame
};

function createCompatClasses(win: any, implSymbol: symbol, nodeBase: NodeCompatBase) {
  const {FormData: NodeFormData, Blob: NodeBlob, Request: NodeRequest, URL: NodeURL} = nodeBase;
  const makeCompatBlob = (blob: any) => new NodeBlob([blob[implSymbol]._buffer], {type: blob.type});
  const makeCompatFormData = (formData: any) => {
    const out = new NodeFormData();
    formData.forEach((value: any, key: string) => {
      out.append(key, value instanceof win.Blob ? makeCompatBlob(value) : value);
    });
    return out;
  };

  class CompatRequest extends NodeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      if(init?.body != null) {
        const compatInit = {...init};
        if(init.body instanceof win.Blob) compatInit.body = makeCompatBlob(init.body);
        if(init.body instanceof win.FormData) compatInit.body = makeCompatFormData(init.body);
        super(input, compatInit);
      } else {
        super(input, init);
      }
    }
    static [Symbol.hasInstance](instance: unknown) {
      return instance instanceof NodeRequest;
    }
  }

  class CompatURL extends NodeURL {
    static createObjectURL(blob: Blob | MediaSource) {
      if(blob instanceof win.Blob) return NodeURL.createObjectURL(makeCompatBlob(blob));
      return NodeURL.createObjectURL(blob);
    }
    static [Symbol.hasInstance](instance: unknown) {
      return instance instanceof NodeURL;
    }
  }

  return {CompatRequest, CompatURL};
}

function patchEventTargetPrototype(cached: CachedDom) {
  const win = cached.dom.window;
  const doc = win.document;
  const abortControllers = new WeakMap<AbortSignal, AbortController>();
  const JSDOMAbortSignal = win.AbortSignal;
  const JSDOMAbortController = win.AbortController;
  const {origProtoAdd, origProtoRemove} = cached;

  const isPersistentRoot = (target: any) => (
    target === win ||
    target === doc ||
    target === doc.documentElement ||
    target === doc.head ||
    target === doc.body
  );

  // Intercept on EventTarget.prototype so listeners added to any persistent root (window, document,
  // documentElement, head, body — e.g. cancelClickOrNextIfNotClick's capture listener on document.body)
  // are tracked and removed between files alongside Vitest's cross-realm AbortSignal adaptation.
  win.EventTarget.prototype.addEventListener = function addEventListener(type: string, callback: any, options: any) {
    let finalOptions = options;
    if(typeof options === 'object' && options?.signal != null) {
      const {signal, ...rest} = options;
      if(!(signal instanceof JSDOMAbortSignal)) {
        let controller = abortControllers.get(signal);
        if(!controller) {
          const next: AbortController = new JSDOMAbortController();
          signal.addEventListener('abort', () => next.abort(signal.reason));
          abortControllers.set(signal, next);
          controller = next;
        }
        finalOptions = Object.assign(Object.create(null), rest, {signal: controller.signal});
      }
    }
    if(cached.activeTracker && isPersistentRoot(this)) {
      cached.activeTracker.onAdd(this, type, callback, finalOptions);
    }
    return origProtoAdd.call(this, type, callback, finalOptions);
  };

  win.EventTarget.prototype.removeEventListener = function removeEventListener(type: string, callback: any, options: any) {
    if(cached.activeTracker && isPersistentRoot(this)) {
      cached.activeTracker.onRemove(this, type, callback, options);
    }
    return origProtoRemove.call(this, type, callback, options);
  };
}

async function getCachedDom(): Promise<CachedDom> {
  const existing: CachedDom | undefined = (globalThis as any)[CACHE_KEY];
  if(existing) return existing;

  // Create one JSDOM instance per worker process and reuse it across files to avoid paying ~800ms of
  // jsdom require + context initialization on every DOM test file.
  // @ts-expect-error jsdom has no @types/jsdom dependency in this repo
  const {JSDOM} = await import('jsdom');
  const dom = new JSDOM('<!DOCTYPE html>', {
    pretendToBeVisual: true,
    runScripts: 'dangerously',
    url: DEFAULT_URL
  });
  const win = dom.window;
  const doc = win.document;
  const implSymbol = Object.getOwnPropertySymbols(Object.getOwnPropertyDescriptors(new win.Blob()))[0];

  // Snapshot own descriptors of navigator and commonly patched DOM prototypes so test-added,
  // overwritten, or deleted properties/methods (serviceWorker, locks, getContext, elementFromPoint,
  // animate, decode, Range/Text rects) never leak across files.
  const snapshotTargets = [
    win.navigator,
    win.Navigator?.prototype,
    win.Document?.prototype,
    win.Element?.prototype,
    win.HTMLElement?.prototype,
    win.HTMLCanvasElement?.prototype,
    win.HTMLImageElement?.prototype,
    win.HTMLMediaElement?.prototype,
    win.HTMLVideoElement?.prototype,
    win.HTMLIFrameElement?.prototype,
    win.Range?.prototype,
    win.Text?.prototype
  ].filter(Boolean);
  const descriptorSnapshots: DescriptorSnapshot[] = snapshotTargets.map((target) => ({
    target,
    descriptors: snapshotDescriptors(target)
  }));

  const cached: CachedDom = {
    dom,
    implSymbol,
    nodeBase: {
      FormData: globalThis.FormData,
      Blob: globalThis.Blob,
      Request: globalThis.Request,
      URL: globalThis.URL
    },
    baseWindowKeys: new Set(Reflect.ownKeys(win)),
    baseDocKeys: new Set(Reflect.ownKeys(doc)),
    descriptorSnapshots,
    origProtoAdd: win.EventTarget.prototype.addEventListener,
    origProtoRemove: win.EventTarget.prototype.removeEventListener,
    activeTracker: undefined,
    origTimers: {
      setTimeout: win.setTimeout.bind(win),
      clearTimeout: win.clearTimeout.bind(win),
      setInterval: win.setInterval.bind(win),
      clearInterval: win.clearInterval.bind(win)
    },
    origRaf: win.requestAnimationFrame.bind(win),
    origCancelRaf: win.cancelAnimationFrame.bind(win)
  };
  patchEventTargetPrototype(cached);
  (globalThis as any)[CACHE_KEY] = cached;
  return cached;
}

function clearAttributes(el: Element | null) {
  if(!el) return;
  while(el.attributes.length) {
    el.removeAttribute(el.attributes[0].name);
  }
}

function resetDomTree(cached: CachedDom) {
  const {dom, implSymbol, baseWindowKeys, baseDocKeys} = cached;
  const win = dom.window;
  const doc = win.document;

  try {
    win.getSelection?.()?.removeAllRanges();
  } catch{}
  doc.head?.replaceChildren();
  doc.body?.replaceChildren();
  clearAttributes(doc.documentElement);
  clearAttributes(doc.head);
  clearAttributes(doc.body);
  doc.title = '';

  try {
    win.localStorage?.clear();
  } catch{}
  try {
    win.sessionStorage?.clear();
  } catch{}
  try {
    dom.cookieJar?.removeAllCookiesSync?.();
  } catch{}

  for(const target of [doc, doc.documentElement, doc.head, doc.body]) {
    const impl = target?.[implSymbol];
    if(impl?._eventListeners) impl._eventListeners = Object.create(null);
    if(impl?._eventHandlers) impl._eventHandlers = Object.create(null);
    if(impl?._registeredObserverList) impl._registeredObserverList.length = 0;
  }
  if(win._eventHandlers) {
    for(const type of Object.keys(win._eventHandlers)) {
      try {
        win[`on${type}`] = null;
      } catch{}
    }
  }

  try {
    dom.reconfigure({url: DEFAULT_URL});
    const histImpl = win.history?.[implSymbol];
    const sessionHistory = histImpl?._window?._sessionHistory;
    if(sessionHistory?._entries?.length) {
      const first = sessionHistory._entries[0];
      sessionHistory._entries.length = 1;
      sessionHistory._currentIndex = 0;
      first.url = histImpl._document._URL;
      first.stateObject = null;
      histImpl._state = null;
    }
  } catch{}

  try {
    if(win.innerWidth !== 1024) Object.defineProperty(win, 'innerWidth', {configurable: true, writable: true, value: 1024});
    if(win.innerHeight !== 768) Object.defineProperty(win, 'innerHeight', {configurable: true, writable: true, value: 768});
  } catch{}

  const registryImpl = win.customElements?.[implSymbol];
  if(registryImpl?._customElementDefinitions) {
    registryImpl._customElementDefinitions.length = 0;
    registryImpl._whenDefinedPromiseMap = Object.create(null);
  }

  deleteExtraOwnKeys(doc, (key) => baseDocKeys.has(key));
  deleteExtraOwnKeys(win, (key) => baseWindowKeys.has(key));

  for(const {target, descriptors} of cached.descriptorSnapshots) {
    restoreDescriptors(target, descriptors);
  }
}

const domEnv: Environment = {
  name: 'tweb-dom',
  viteEnvironment: 'client',
  async setup(global, options) {
    if(options?.jsdom && Object.keys(options.jsdom).length > 0) {
      return builtinEnvironments.jsdom.setup(global, options);
    }

    const cached = await getCachedDom();
    const {dom, implSymbol, nodeBase, origProtoAdd, origProtoRemove, origTimers, origRaf, origCancelRaf} = cached;
    const win = dom.window;

    let rootListeners: RootListenerEntry[] = [];
    const timerTracker = createTimerTracker(win, origTimers);
    const rafs = new Set<number>();

    // Mirror Vitest's catchWindowErrors so user window 'error' listeners suppress uncaughtException.
    let userErrorListeners = 0;
    const throwUnhandledError = (e: ErrorEvent) => {
      if(userErrorListeners === 0 && e.error != null) {
        e.preventDefault();
        process.emit('uncaughtException', e.error);
      }
    };
    origProtoAdd.call(win, 'error', throwUnhandledError as EventListener);

    cached.activeTracker = {
      onAdd(target, type, callback, opts) {
        if(target === win && type === 'error') userErrorListeners++;
        rootListeners.push([target, type, callback, opts]);
      },
      onRemove(target, type) {
        if(target === win && type === 'error' && userErrorListeners) userErrorListeners--;
      }
    };

    const installTimerWrappers = () => {
      timerTracker.install();
      win.requestAnimationFrame = ((cb: FrameRequestCallback) => {
        const id = origRaf((ts) => {
          rafs.delete(id);
          cb(ts);
        });
        rafs.add(id);
        return id;
      }) as any;
      win.cancelAnimationFrame = ((id: number) => {
        rafs.delete(id);
        return origCancelRaf(id);
      }) as any;
    };

    const cleanupTracked = () => {
      timerTracker.clear();
      for(const id of rafs) origCancelRaf(id);
      rafs.clear();
      for(const [target, type, listener, opts] of rootListeners) {
        try {
          origProtoRemove.call(target, type, listener, opts);
        } catch{}
      }
      rootListeners = [];
      userErrorListeners = 0;
    };

    let populated: ReturnType<typeof populateGlobal>;
    const populateDomGlobals = (targetGlobal: typeof global) => {
      installTimerWrappers();
      populated = populateGlobal(targetGlobal, win, {bindFunctions: true});
      // Fresh subclasses per file so static mutations (e.g. non-writable URL.revokeObjectURL) cannot leak.
      const {CompatRequest, CompatURL} = createCompatClasses(win, implSymbol, nodeBase);
      targetGlobal.jsdom = dom;
      targetGlobal.Request = CompatRequest;
      targetGlobal.URL = CompatURL;
    };

    const restoreDomGlobals = (targetGlobal: typeof global) => {
      populated.keys.forEach((key) => delete targetGlobal[key]);
      populated.originals.forEach((v, k) => targetGlobal[k] = v);
    };

    populateDomGlobals(global);

    // Under isolate:false, Vitest runs setup/teardown once per worker rather than per file;
    // setup.ts invokes this hook in afterAll so every file leaves a clean DOM for the next one.
    (global as any)[DOM_RESET_KEY] = () => {
      cleanupTracked();
      restoreDomGlobals(global);
      resetDomTree(cached);
      populateDomGlobals(global);
    };

    return {
      teardown(global) {
        delete (global as any)[DOM_RESET_KEY];
        cached.activeTracker = undefined;
        origProtoRemove.call(win, 'error', throwUnhandledError as EventListener);
        cleanupTracked();

        timerTracker.restore();
        win.requestAnimationFrame = origRaf;
        win.cancelAnimationFrame = origCancelRaf;

        resetDomTree(cached);

        delete global.jsdom;
        restoreDomGlobals(global);
      }
    };
  }
};

export default domEnv;
