// @vitest-environment ./src/tests/domEnv.ts
import type {JSX} from 'solid-js';
import pause from '@helpers/schedulers/pause';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import type * as Runtime from '@lib/widgetSandbox/runtime';

const runtime = vi.hoisted(() => ({
  mode: 'ready' as 'ready' | 'pending' | 'reject',
  inits: [] as any[],
  hosts: [] as any[],
  frame: false
}));

vi.mock('@lib/apiManagerProxy', () => ({default: new Proxy({}, {get: () => (): undefined => undefined})}));
vi.mock('@lib/widgetSandbox/theme', () => ({getWidgetTheme: () => ({}), watchChatTheme: (): undefined => undefined}));
vi.mock('@helpers/themeController', () => ({default: {isNight: () => false}}));
vi.mock('@lib/widgetSandbox/runtime', async(importOriginal) => {
  const original = await importOriginal<typeof Runtime>();
  return {
    ...original,
    isWidgetSandboxSupported: () => true,
    resolveWidgetTransport: () => 'inline',
    loadWidgetRuntime: () => {
      if(runtime.mode === 'pending') return new Promise(() => {});
      if(runtime.mode === 'reject') return Promise.reject(new Error('no engine'));
      return Promise.resolve({
        prepare: () => Promise.resolve(undefined),
        createHost: (container: HTMLElement, _html: string, init: unknown) => {
          runtime.inits.push(init);
          const element = document.createElement(runtime.frame ? 'iframe' : 'div');
          container.append(element);
          const noop = (): undefined => undefined;
          const host = {
            element,
            watchesPublicData: false,
            resizeAnchor: 'top',
            setVisible: noop,
            destroy: noop,
            rebind: noop,
            setTheme: noop,
            setData: noop,
            setContentSafeArea: noop,
            setBubbleGestures: noop,
            suspend: noop,
            setProtected: vi.fn(),
            setReducedMotion: vi.fn()
          };
          runtime.hosts.push(host);
          return host;
        }
      });
    }
  };
});

// * the animation level as a signal: the real one is kept in the app settings, which live behind the managers
const motion = vi.hoisted(() => ({signal: undefined as undefined | [() => boolean, (value: boolean) => void]}));
vi.mock('@helpers/liteMode', async() => {
  const {createSignal} = await import('solid-js');
  motion.signal = createSignal(true);
  return {default: {isAvailable: () => motion.signal[0](), getAnimationLevel: () => 2}};
});

let WidgetBlock: typeof import('@components/widgetSandbox/widgetBlock').default;
let render: typeof import('solid-js/web').render;
let createSignal: typeof import('solid-js').createSignal;
let rememberWidgetHeight: typeof import('@lib/widgetSandbox/sizing').rememberWidgetHeight;
let Modes: typeof import('@config/modes').default;
let isContentProtected: typeof import('@lib/widgetSandbox/protection').default;
let idleController: typeof import('@helpers/idleController').default;

beforeAll(async() => {
  stubBrowserGlobals();
  WidgetBlock = (await import('@components/widgetSandbox/widgetBlock')).default;
  render = (await import('solid-js/web')).render;
  createSignal = (await import('solid-js')).createSignal;
  rememberWidgetHeight = (await import('@lib/widgetSandbox/sizing')).rememberWidgetHeight;
  Modes = (await import('@config/modes')).default;
  isContentProtected = (await import('@lib/widgetSandbox/protection')).default;
  idleController = (await import('@helpers/idleController')).default;
}, 60_000);

afterEach(() => {
  runtime.mode = 'ready';
  runtime.inits.length = 0;
  runtime.hosts.length = 0;
  runtime.frame = false;
  motion.signal?.[1](true);
  Modes.a11y = false;
  document.body.replaceChildren();
});

async function mountWidgetBlock(block: () => JSX.Element) {
  const attachment = document.createElement('div');
  const dispose = render(block, attachment);
  document.body.append(attachment);
  for(let i = 0; i < 20 && !runtime.inits.length; i++) await pause(0);
  return {attachment, dispose};
}

describe('a widget that enters its chat before its start is prepared', () => {
  it('shows its placeholder at the height it is known to take', async() => {
    runtime.mode = 'pending';
    rememberWidgetHeight('e2e:preparing', 240);
    const loadPromises: Promise<unknown>[] = [];
    const attachment = document.createElement('div');
    const dispose = render(() => WidgetBlock({html: '<div></div>', widgetKey: 'e2e:preparing', loadPromises}), attachment);
    const block = attachment.firstElementChild as HTMLElement;
    expect(loadPromises).toHaveLength(1);
    document.body.append(attachment);
    await Promise.resolve();

    expect(block.getAttribute('aria-busy')).toBe('true');
    expect(block.style.getPropertyValue('--widget-height')).toBe('240px');
    expect(block.childElementCount).toBe(2);
    dispose();
    attachment.remove();
  });
});

describe('a failed widget\'s control to start it again', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    runtime.mode = 'reject';
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  const mountFailed = async() => {
    const attachment = document.createElement('div');
    const dispose = render(() => WidgetBlock({html: '<div></div>', widgetKey: 'e2e:failed'}), attachment);
    document.body.append(attachment);
    for(let i = 0; i < 20 && !attachment.textContent.includes('Widget.Restart'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    const control = [...attachment.querySelectorAll<HTMLElement>('*')].find((element) => {
      return element.childElementCount === 0 ? false : element.textContent === 'Widget.Restart' && element.classList.contains('rp');
    });
    return {control, dispose};
  };

  it('is no button without the layer: it takes no focus', async() => {
    const {control, dispose} = await mountFailed();
    expect(control).toBeDefined();
    expect(control.tagName).not.toBe('BUTTON');
    expect(control.tabIndex).toBe(-1);
    dispose();
  });

  it('is a native button with the layer', async() => {
    Modes.a11y = true;
    const {control, dispose} = await mountFailed();
    expect(control.tagName).toBe('BUTTON');
    expect((control as HTMLButtonElement).type).toBe('button');
    dispose();
  });
});

describe('isContentProtected agrees with the context menu\'s copy rule', () => {
  const message = (pFlags: Record<string, true> = {}, extra: object = {}) => ({_: 'message', pFlags, ...extra}) as any;

  it('protects what cannot be forwarded: a noforwards message or peer', () => {
    expect(isContentProtected(message({noforwards: true}), {canForward: false, chatNoForwards: false})).toBe(true);
    expect(isContentProtected(message(), {canForward: false, chatNoForwards: true})).toBe(true);
    expect(isContentProtected(message(), {canForward: true, chatNoForwards: false})).toBe(false);
  });

  it('never protects a welcome template', () => {
    expect(isContentProtected(message({welcome_template: true}), {canForward: false, chatNoForwards: true})).toBe(false);
  });

  it('protects an anchored message by its own flag or its chat\'s, not by its being unforwardable', () => {
    const anchored = (flags: Record<string, true> = {}) => message({ephemeral_anchored: true, ...flags}, {ephemeral_id: 1});
    expect(isContentProtected(anchored(), {canForward: false, chatNoForwards: false})).toBe(false);
    expect(isContentProtected(anchored({noforwards: true}), {canForward: false, chatNoForwards: false})).toBe(true);
    expect(isContentProtected(anchored(), {canForward: false, chatNoForwards: true})).toBe(true);
  });
});

describe('a widget block', () => {
  const mount = async(props: Partial<Parameters<typeof WidgetBlock>[0]>) => {
    const {dispose} = await mountWidgetBlock(() => WidgetBlock(Object.defineProperties({html: '<div></div>', widgetKey: 'e2e:webA'}, Object.getOwnPropertyDescriptors(props)) as any));
    await pause(0);
    return dispose;
  };

  it('gives the host the protection and the motion level it is made at', async() => {
    motion.signal[1](true);
    const dispose = await mount({isProtected: true});
    expect(runtime.inits[0].isProtected).toBe(true);
    expect(runtime.inits[0].reducedMotion).toBe(false);
    dispose();
  });

  it('calls setProtected when the protection changes, and not for the same value again', async() => {
    const [isProtected, setIsProtected] = createSignal(false);
    const dispose = await mount({get isProtected() { return isProtected(); }});
    expect(runtime.inits[0].isProtected).toBe(false);
    const host = runtime.hosts[0];
    setIsProtected(true);
    expect(host.setProtected).toHaveBeenCalledTimes(1);
    expect(host.setProtected).toHaveBeenCalledWith(true);
    dispose();
  });

  it('calls setReducedMotion as the animation level leaves and returns to full', async() => {
    motion.signal[1](true);
    const dispose = await mount({});
    const host = runtime.hosts[0];
    motion.signal[1](false);
    expect(host.setReducedMotion).toHaveBeenLastCalledWith(true);
    motion.signal[1](true);
    expect(host.setReducedMotion).toHaveBeenLastCalledWith(false);
    expect(host.setReducedMotion).toHaveBeenCalledTimes(2);
    dispose();
  });
});

describe('a widget mounted', () => {
  let previousIsIdle: boolean;

  beforeEach(() => {
    previousIsIdle = idleController.isIdle;
  });

  afterEach(() => {
    idleController.isIdle = previousIsIdle;
  });

  const mount = (props: Partial<Parameters<typeof WidgetBlock>[0]> = {}) =>
    mountWidgetBlock(() => WidgetBlock({html: '<div></div>', widgetKey: 'e2e:mounted', ...props}));

  it('while the window is idle starts as the others are then: paused, nothing it does seen', async() => {
    idleController.isIdle = true;
    const {dispose} = await mount();
    expect(runtime.inits).toHaveLength(1);
    expect(runtime.inits[0].visible).toBe(false);
    dispose();
  });

  it('while the window is in use starts playing', async() => {
    idleController.isIdle = false;
    const {dispose} = await mount();
    expect(runtime.inits[0].visible).toBe(true);
    dispose();
    idleController.isIdle = true;
  });

  it('in a chat kept behind another (a thread open over it) starts paused', async() => {
    idleController.isIdle = false;
    const animationIntersector = (await import('@components/animationIntersector')).default;
    animationIntersector.toggleIntersectionGroup('chat-77', true);
    const {dispose} = await mount({chat: {animationGroup: 'chat-77'} as any});
    expect(runtime.inits[0].visible).toBe(false);
    dispose();
    animationIntersector.toggleIntersectionGroup('chat-77', false);
    idleController.isIdle = true;
  });

  it('that goes while a press of it holds the message\'s selection ends the hold', async() => {
    const release = vi.fn();
    const selection = {holdOn: vi.fn(() => release), isSelecting: false, addEventListener: vi.fn(), removeEventListener: vi.fn()};
    const {attachment, dispose} = await mount({chat: {animationGroup: 'chat-78', selection} as any});
    attachment.classList.add('bubble');
    const init = runtime.inits[0] as any;
    init.onBubbleGesture({action: 'select', gesture: 'hold', x: 0, y: 0, edge: false});
    expect(selection.holdOn).toHaveBeenCalledWith(attachment);
    dispose();
    expect(release).toHaveBeenCalledTimes(1);
    init.onRelease();
    expect(release).toHaveBeenCalledTimes(1);
  });

  const holdIt = async() => {
    const release = vi.fn();
    const selection = {holdOn: vi.fn(() => release), isSelecting: false, addEventListener: vi.fn(), removeEventListener: vi.fn()};
    const {attachment, dispose} = await mount({chat: {animationGroup: 'chat-79', selection} as any});
    attachment.classList.add('bubble');
    const init = runtime.inits[0] as any;
    init.onBubbleGesture({action: 'select', gesture: 'hold', x: 0, y: 0, edge: false});
    return {release, init, dispose};
  };

  it('drawn on a shadow root leaves a finger\'s hold to the page, whose touchend comes after the press\'s release', async() => {
    const {release, init, dispose} = await holdIt();
    init.onRelease();
    expect(release).not.toHaveBeenCalled();
    dispose();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('drawn in a frame ends the hold as the press is let go there: the page sees nothing of it', async() => {
    runtime.frame = true;
    const {release, init, dispose} = await holdIt();
    init.onRelease();
    expect(release).toHaveBeenCalledTimes(1);
    dispose();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('takes its own presses while it runs; a stopped one\'s picture leaves them to the bubble', async() => {
    const {attachment, dispose} = await mount();
    const init = runtime.inits[0] as any;
    init.onLoaded();
    const reached: string[] = [];
    for(const type of ['mousedown', 'click', 'dblclick']) attachment.addEventListener(type, () => reached.push(type));
    const press = () => {
      const target = attachment.querySelector('tweb-widget-slot').firstElementChild.firstElementChild;
      for(const type of ['mousedown', 'click', 'dblclick']) target.dispatchEvent(new MouseEvent(type, {bubbles: true}));
    };
    press();
    expect(reached).toEqual([]);
    init.onDead('crashed');
    press();
    expect(reached).toEqual(['mousedown', 'click', 'dblclick']);
    dispose();
  });

  it('as an inline result\'s preview takes no keyboard stops: its frame is inert', async() => {
    const {attachment, dispose} = await mount({context: {preview: true} as any});
    const slot = attachment.querySelector('tweb-widget-slot') as HTMLElement;
    expect(slot.inert).toBe(true);
    dispose();
  });
});
