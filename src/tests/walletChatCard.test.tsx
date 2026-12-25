// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {resetDocumentVisibility, setDocumentVisibility} from '@/tests/helpers/documentVisibility';
import createTimerWindow from '@/tests/helpers/timerWindow';
import fakeAppWindowObservers from '@/tests/helpers/fakeAppWindowObservers';
import deferred from '@/tests/helpers/deferred';

const frames = vi.hoisted(() => [] as FrameRequestCallback[]);
const level = vi.hoisted(() => ({motion: true}));
const prepare = vi.hoisted(() => vi.fn());

vi.mock('@helpers/liteMode', () => ({default: {isAvailable: (key: string) => key === 'motion' ? level.motion : true}}));
vi.mock('@components/wallet/frameLoop', () => ({
  requestWalletFrame: (callback: FrameRequestCallback) => {
    frames.push(callback);
    return () => {};
  }
}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({default: (text: string) => text}));
vi.mock('@helpers/dom/createAppWindowIntersectionObserver', () => ({
  default: (...args: Parameters<typeof fakes.create>) => fakes.create(...args)
}));
vi.mock('@components/wallet/transferComment', () => ({prepareTransferCommentInSight: prepare}));

const fakes = fakeAppWindowObservers();
const {observers, live} = fakes;

import {bumpDuration, bumpShape, GEM_COMPLETION, gemTransferPresentation, joinReadLine, READ_PRESS, READ_ROLL_DURATION, READ_ROLL_FIRST, READ_SPACING, readRollLands, readRollSteps, SETTLE_BUMP} from '@components/wallet/chatCard/motion';
import {liftAt, LIFT_DURATION, riseAt, RISE_DURATION} from '@components/wallet/chatCard/arrival';
import {BURST_DURATION, playWalletCardBurst} from '@components/wallet/chatCard/burst';
import WalletCommentText from '@components/wallet/commentReveal';
import {setAppWindow} from '@helpers/appWindow';

describe('wallet chat card motion', () => {
  test('a read rolls every digit a cycle and up to its value, leading zeros stand', () => {
    expect(readRollSteps('0.05')).toEqual({steps: [0, -1, 0, 15], rolling: 1});
    expect(readRollSteps('1,250.5')).toEqual({steps: [11, -1, 12, 15, 10, -1, 15], rolling: 5});
  });

  test('the first rolling digit lands first, the last one at the end of the roll', () => {
    expect(readRollLands(0, 5)).toBe(READ_ROLL_FIRST);
    expect(readRollLands(4, 5)).toBe(READ_ROLL_DURATION);
    expect(readRollLands(0, 1)).toBe(READ_ROLL_DURATION);
  });

  test('a bump rises, falls past rest and settles back to it', () => {
    expect(bumpShape(SETTLE_BUMP, 0)).toBe(0);
    expect(bumpShape(SETTLE_BUMP, SETTLE_BUMP.rise)).toBe(1);
    const undershoot = bumpShape(SETTLE_BUMP, SETTLE_BUMP.rise + SETTLE_BUMP.hold + SETTLE_BUMP.fall + SETTLE_BUMP.settle / 2);
    expect(undershoot).toBeCloseTo(-SETTLE_BUMP.undershoot);
    expect(bumpShape(SETTLE_BUMP, bumpDuration(SETTLE_BUMP))).toBe(0);
    expect(bumpShape(READ_PRESS, -10)).toBe(0);
  });

  test('cards read together take turns 0.9 s apart, a later read starts at once', () => {
    expect(READ_SPACING).toBe(900);
    const first = joinReadLine(10000);
    const second = joinReadLine(10100);
    expect(first.at).toBe(10000);
    expect(second.at).toBe(10900);
    expect(joinReadLine(20000).at).toBe(20000);
  });

  test('a fresh card rises from 70 px lower at .86 of its size, its bottom edge in place, and shows at once', () => {
    expect(riseAt(0, 100)).toEqual({y: 70 + .14 * 50, scale: .86, opacity: 0});
    expect(riseAt(120, 100).opacity).toBe(1);
    expect(riseAt(RISE_DURATION, 100)).toEqual({y: 0, scale: 1, opacity: 1});
  });

  test('a glyph lifts after the sheen crossed it, dips past rest and is still in 0.8 s', () => {
    expect(liftAt(0)).toBe(0);
    expect(liftAt(100)).toBeGreaterThan(.5);
    expect(liftAt(400)).toBeLessThan(0);
    expect(liftAt(LIFT_DURATION)).toBe(0);
  });

  test('the gem gathers energy while its transfer goes and lets it go when it completes', () => {
    const start = gemTransferPresentation('sending', 0);
    expect([start.energy, start.scale, start.offset + 0]).toEqual([0, 1, 0]);
    expect(gemTransferPresentation('receiving', 0).scale).toBe(1);
    expect(gemTransferPresentation('sending', .45).energy).toBe(1);
    expect(gemTransferPresentation('receiving', 3).energy).toBe(1);
    expect(gemTransferPresentation('sending', .21).scale).toBeGreaterThan(gemTransferPresentation('receiving', .21).scale + .25);
    expect(gemTransferPresentation('sending', 1).scale).toBe(gemTransferPresentation('receiving', 1).scale);

    expect(gemTransferPresentation('completion', 0)).toEqual({energy: 1, scale: 1, offset: 0});
    expect(gemTransferPresentation('completion', .7).energy).toBe(0);
    expect(gemTransferPresentation('completion', .9)).toEqual({energy: 0, scale: 1, offset: 0});
    expect(GEM_COMPLETION).toBe(1.8);
  });

  test('a card that goes before its turn leaves the line, one whose turn came keeps spacing it', () => {
    const first = joinReadLine(30000);
    const second = joinReadLine(30100);
    second.leave(30200);
    expect(joinReadLine(30300).at).toBe(30900);
    first.leave(30400);
    expect(joinReadLine(30500).at).toBe(31800);
  });
});

describe('wallet chat card stars', () => {
  test('a burst in a Document PiP window runs by one clock: its frames count from the window\'s own opening', async() => {
    let realm = 100000;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => realm);
    const OwnPath2D = globalThis.Path2D;
    globalThis.Path2D ??= class {} as typeof Path2D;
    let filled = 0;
    const ctx = {setTransform() {}, clearRect() {}, fill: () => ++filled, fillStyle: '', globalAlpha: 1};
    const canvas = {width: 0, height: 0, isConnected: true, getContext: () => ctx} as any as HTMLCanvasElement;
    try {
      frames.length = 0;
      let done = false;
      playWalletCardBurst({canvas, width: 200, height: 120, originX: 100, originY: 40, emitter: 30}).then(() => done = true);
      for(let i = 0; i < BURST_DURATION / 16 + 4 && frames.length; ++i) {
        realm += 16;
        frames.shift()!(realm - 90000);
      }

      await Promise.resolve();
      expect(filled).toBeGreaterThan(0);
      expect(done).toBe(true);
      expect(frames.length).toBe(0);
    } finally {
      now.mockRestore();
      globalThis.Path2D = OwnPath2D;
    }
  });
});

describe('WalletCommentText', () => {
  let dispose: (() => void) | undefined;
  afterEach(() => {
    dispose?.();
    dispose = undefined;
    frames.length = 0;
    document.body.replaceChildren();
    setAppWindow(window);
    level.motion = true;
  });

  const open = () => {
    const host = document.createElement('div');
    const cover = document.createElement('span');
    host.append(cover);
    document.body.append(host);
    const onUncovered = vi.fn();
    dispose = render(() => (
      <WalletCommentText text="Thanks!" from="center" cover={() => cover} onUncovered={onUncovered} />
    ), host);
    return {cover, onUncovered};
  };

  test('the wave, with no frames to go on, ends when the app moves to another window', () => {
    const {onUncovered} = open();
    expect(onUncovered).not.toHaveBeenCalled();

    setAppWindow({document} as Window);
    expect(onUncovered).toHaveBeenCalledTimes(1);
  });

  test('scrolled in a scroller of its own meanwhile, its circle goes with the text to stay where the cover\'s is', () => {
    const host = document.createElement('div');
    const cover = document.createElement('span');
    const scroller = document.createElement('div');
    scroller.className = 'scrollable';
    host.append(cover, scroller);
    document.body.append(host);
    dispose = render(() => <WalletCommentText text="Thanks!" from="center" cover={() => cover} />, scroller);
    const text = scroller.firstElementChild as HTMLElement;
    expect(text.style.getPropertyValue('--reveal-y')).toBe('0px');

    Object.defineProperty(scroller, 'scrollTop', {configurable: true, value: 40});
    scroller.dispatchEvent(new Event('scroll'));
    expect(text.style.getPropertyValue('--reveal-y')).toBe('40px');
    expect(cover.style.getPropertyValue('--reveal-y')).toBe('0px');
  });

  test('the fade of the reduced level ends there too', async() => {
    level.motion = false;
    // * WAAPI, which jsdom has not: an animation that ends only when it is told to
    (Element.prototype as any).animate = () => {
      const {promise: finished, resolve: finish} = deferred();
      return {finished, finish, cancel: () => {}};
    };

    try {
      const {onUncovered} = open();
      await Promise.resolve();
      expect(onUncovered).not.toHaveBeenCalled();

      setAppWindow({document} as Window);
      await new Promise((r) => setTimeout(r));
      expect(onUncovered).toHaveBeenCalledTimes(1);
    } finally {
      delete (Element.prototype as any).animate;
    }
  });
});

describe('watchCommentSight', () => {
  const SIGHT = 1000;
  const setVisibility = (state: DocumentVisibilityState) => setDocumentVisibility(state, true);

  let watchCommentSight: typeof import('@components/wallet/chatCard/commentSight').default;
  const stops: (() => void)[] = [];
  const watch = (element: Element) => stops.push(watchCommentSight(element));
  const see = (target: Element, intersectionRatio: number) => live()[0].callback([{target, intersectionRatio}]);
  type FakeChat = {bubbles: {chatInner: HTMLElement}};
  const fakeAppImManager = async(chat: FakeChat) => {
    const {default: EventListenerBase} = await import('@helpers/eventListenerBase');
    return Object.assign(new EventListenerBase<{chat_changing: (details: {to: FakeChat}) => void}>(), {chat});
  };

  beforeEach(async() => {
    vi.resetModules();
    prepare.mockClear();
    observers.length = 0;
    ({default: watchCommentSight} = await import('@components/wallet/chatCard/commentSight'));
    vi.useFakeTimers();
    setVisibility('visible');
  });

  afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
    vi.useRealTimers();
    resetDocumentVisibility();
  });

  test('one observer watches every comment, and the first one half in sight a second gets it ready, once', () => {
    const [a, b] = [document.createElement('div'), document.createElement('div')];
    watch(a);
    watch(b);
    expect(observers).toHaveLength(1);

    see(a, .6);
    vi.advanceTimersByTime(SIGHT - 1);
    expect(prepare).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(live()).toHaveLength(0);

    vi.advanceTimersByTime(SIGHT * 5);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  test('a sliver at the edge counts for nothing, and going below half stops the count', () => {
    const element = document.createElement('div');
    watch(element);
    see(element, .2);
    vi.advanceTimersByTime(SIGHT * 2);
    expect(prepare).not.toHaveBeenCalled();

    see(element, .6);
    vi.advanceTimersByTime(SIGHT / 2);
    see(element, .4);
    vi.advanceTimersByTime(SIGHT * 2);
    expect(prepare).not.toHaveBeenCalled();
  });

  test('a hidden tab stops the count, and a whole second starts anew once it is seen', () => {
    const element = document.createElement('div');
    watch(element);
    see(element, 1);
    vi.advanceTimersByTime(SIGHT / 2);
    setVisibility('hidden');
    vi.advanceTimersByTime(SIGHT * 10);
    expect(prepare).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    setVisibility('visible');
    vi.advanceTimersByTime(SIGHT - 1);
    expect(prepare).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  test('something over the chat (the media viewer, a popup) stops the count, and a whole second starts anew once it goes', async() => {
    const {default: overlayCounter} = await import('@helpers/overlayCounter');
    const element = document.createElement('div');
    watch(element);
    see(element, 1);
    vi.advanceTimersByTime(SIGHT / 2);
    overlayCounter.isOverlayActive = true;
    try {
      vi.advanceTimersByTime(SIGHT * 10);
      expect(prepare).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      overlayCounter.isOverlayActive = false;
    }

    vi.advanceTimersByTime(SIGHT - 1);
    expect(prepare).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  test('the app moving to another window drops the count: what the observer made there says what is in sight', async() => {
    const {setAppWindow: setFreshAppWindow} = await import('@helpers/appWindow');
    const element = document.createElement('div');
    watch(element);
    see(element, 1);
    vi.advanceTimersByTime(SIGHT / 2);
    try {
      setFreshAppWindow({document} as Window);
      setFreshAppWindow(window);
      vi.advanceTimersByTime(SIGHT * 2);
      expect(prepare).not.toHaveBeenCalled();

      see(element, 1);
      vi.advanceTimersByTime(SIGHT);
      expect(prepare).toHaveBeenCalledTimes(1);
    } finally {
      setFreshAppWindow(window);
    }
  });

  test('a card of a chat being left (still in sight as it slides out) gets nothing ready', async() => {
    const {hotReloadGuard, registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
    const before = hotReloadGuard.appImManager;
    const [shown, left] = [document.createElement('div'), document.createElement('div')];
    const element = document.createElement('div');
    left.append(element);
    registerHotReloadGuard({appImManager: await fakeAppImManager({bubbles: {chatInner: shown}}) as any});
    try {
      watch(element);
      see(element, 1);
      vi.advanceTimersByTime(SIGHT * 2);
      expect(prepare).not.toHaveBeenCalled();
    } finally {
      registerHotReloadGuard({appImManager: before});
    }
  });

  test('time in another chat counts for nothing: back in its chat, a whole second starts anew', async() => {
    const {hotReloadGuard, registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
    const before = hotReloadGuard.appImManager;
    const [inner, other] = [document.createElement('div'), document.createElement('div')];
    const element = document.createElement('div');
    inner.append(element);
    const [its, another]: FakeChat[] = [{bubbles: {chatInner: inner}}, {bubbles: {chatInner: other}}];
    const appImManager = await fakeAppImManager(its);
    const switchTo = (to: FakeChat) => {
      appImManager.chat = to;
      appImManager.dispatchEvent('chat_changing', {to});
    };
    registerHotReloadGuard({appImManager: appImManager as any});
    try {
      watch(element);
      see(element, 1);
      vi.advanceTimersByTime(SIGHT / 2);
      switchTo(another);
      vi.advanceTimersByTime(SIGHT / 4);
      switchTo(its);
      vi.advanceTimersByTime(SIGHT - 1);
      expect(prepare).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(prepare).toHaveBeenCalledTimes(1);
    } finally {
      registerHotReloadGuard({appImManager: before});
    }
  });

  test('its timer runs on the window the app is in: Document PiP has timers of its own', async() => {
    const {setAppWindow: setFreshAppWindow} = await import('@helpers/appWindow');
    const {win, timers} = createTimerWindow(document);
    const element = document.createElement('div');
    watch(element);
    try {
      setFreshAppWindow(win);
      see(element, 1);
      vi.advanceTimersByTime(SIGHT * 2);
      expect(prepare).not.toHaveBeenCalled();

      timers[0]();
      expect(prepare).toHaveBeenCalledTimes(1);
    } finally {
      setFreshAppWindow(window);
    }
  });

  test('a comment let go of says nothing, even with an answer for it still on its way; the last one takes the observer', () => {
    const element = document.createElement('div');
    watch(element);
    const observer = live()[0];
    stops.pop()!();
    expect(observer.disconnected).toBe(true);

    observer.callback([{target: element, intersectionRatio: 1}]);
    vi.advanceTimersByTime(SIGHT * 2);
    expect(prepare).not.toHaveBeenCalled();
  });
});
