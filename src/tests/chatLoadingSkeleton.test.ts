// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, describe, expect, it, vi} from 'vitest';
import deferred from '@/tests/helpers/deferred';
import ChatLoadingSkeleton, {
  buildBubblePath,
  buildSkeletonMasks,
  ChatSkeletonVariant,
  computeChatSkeletonLayout,
  getTopPaginationHeight,
  SKELETON_PAD_X,
  SkeletonGradientSource
} from '@components/chat/loadingSkeleton';
import SuperIntersectionObserver from '@helpers/dom/superIntersectionObserver';
import liteMode from '@helpers/liteMode';
import I18n from '@lib/langPack';

describe('computeChatSkeletonLayout', () => {
  it('returns empty list for non-positive dimensions', () => {
    expect(computeChatSkeletonLayout({
      width: 0,
      height: 600,
      variant: 'dm',
      hasAvatar: false,
      bubbleless: false,
      bottomPadding: 72
    })).toEqual([]);

    expect(computeChatSkeletonLayout({
      width: 500,
      height: 0,
      variant: 'dm',
      hasAvatar: false,
      bubbleless: false,
      bottomPadding: 72
    })).toEqual([]);
  });

  it('lays out channel posts bottom-to-top as wide incoming bubbles without avatars', () => {
    const items = computeChatSkeletonLayout({
      width: 680,
      height: 800,
      variant: 'channel',
      hasAvatar: false,
      bubbleless: false,
      bottomPadding: 72
    });

    expect(items.length).toBeGreaterThanOrEqual(5);
    expect(items.every((item) => !item.isOut && item.hasTail && !item.avatar && item.x === 0)).toBe(true);
    expect(items[0].y + items[0].height).toBe(800 - 72);
    for(let i = 1; i < items.length; ++i) {
      expect(items[i].y + items[i].height).toBeLessThan(items[i - 1].y);
    }
    expect(items.some((item) => item.width > 480)).toBe(true);

    const signedChannel = computeChatSkeletonLayout({
      width: 680,
      height: 800,
      variant: 'channel',
      hasAvatar: true,
      bubbleless: false,
      bottomPadding: 72
    });
    expect(signedChannel.every((item) => !item.isOut && !!item.avatar && item.x === 46 && item.x + item.width <= 680)).toBe(true);
  });

  it('lays out group bubbles inset for bottom-aligned 40px avatars', () => {
    const items = computeChatSkeletonLayout({
      width: 680,
      height: 700,
      variant: 'group',
      hasAvatar: true,
      bubbleless: false,
      bottomPadding: 64
    });

    expect(items.length).toBeGreaterThanOrEqual(7);
    for(const item of items) {
      expect(item.isOut).toBe(false);
      expect(item.x).toBe(46);
      expect(item.width).toBeLessThanOrEqual(480);
      expect(item.avatar).toEqual({cx: 20, cy: item.y + item.height - 20, r: 20});
    }
  });

  it('alternates incoming and outgoing DM bubbles with tight intra-group spacing', () => {
    const items = computeChatSkeletonLayout({
      width: 680,
      height: 800,
      variant: 'dm',
      hasAvatar: false,
      bubbleless: false,
      bottomPadding: 64
    });

    expect(items.some((item) => item.isOut)).toBe(true);
    expect(items.some((item) => !item.isOut)).toBe(true);
    for(const item of items) {
      if(item.isOut) {
        expect(item.x + item.width).toBe(680);
      } else {
        expect(item.x).toBe(0);
      }
    }

    // Rows 1 and 2 are consecutive incoming messages: lower has tail, upper drops tail and uses 3px gap.
    expect(items[1].isOut).toBe(false);
    expect(items[2].isOut).toBe(false);
    expect(items[1].hasTail).toBe(true);
    expect(items[2].hasTail).toBe(false);
    expect(items[1].y - (items[2].y + items[2].height)).toBe(3);
  });

  it('renders bubbleless incoming rows as pill bars with top-aligned avatars and outgoing rows as 18px pills', () => {
    const items = computeChatSkeletonLayout({
      width: 640,
      height: 720,
      variant: 'dm',
      hasAvatar: true,
      bubbleless: true,
      bottomPadding: 64
    });

    const outgoing = items.find((item) => item.isOut);
    expect(outgoing).toBeDefined();
    expect(outgoing!.bars).toBeUndefined();
    expect(outgoing!.hasTail).toBe(false);
    expect(outgoing!.outerRadius).toBe(18);
    expect(outgoing!.avatar).toBeUndefined();

    const incomingWithAuthor = items.find((item) => !item.isOut && item.avatar);
    expect(incomingWithAuthor).toBeDefined();
    expect(incomingWithAuthor!.bars?.length).toBeGreaterThanOrEqual(3);
    expect(incomingWithAuthor!.avatar).toEqual({cx: 20, cy: incomingWithAuthor!.y + 20, r: 20});
    expect(incomingWithAuthor!.x).toBe(50);
  });

  it('caps top pagination items to match getTopPaginationHeight', () => {
    const height = getTopPaginationHeight('dm', false);
    const items = computeChatSkeletonLayout({
      width: 600,
      height,
      variant: 'dm',
      hasAvatar: false,
      bubbleless: false,
      bottomPadding: 12,
      maxItems: 3
    });

    expect(items).toHaveLength(3);
    expect(items[items.length - 1].y).toBe(12);
  });
});

describe('buildBubblePath & buildSkeletonMasks', () => {
  it('produces single closed SVG paths with concave tail for incoming and outgoing bubbles', () => {
    const [outItem, inItem] = computeChatSkeletonLayout({
      width: 500,
      height: 400,
      variant: 'dm',
      hasAvatar: false,
      bubbleless: false,
      bottomPadding: 0,
      maxItems: 2
    });

    const outPath = buildBubblePath(outItem);
    const inPath = buildBubblePath(inItem);
    expect(outPath.startsWith('M') && outPath.endsWith('Z')).toBe(true);
    expect(inPath.startsWith('M') && inPath.endsWith('Z')).toBe(true);
    expect(inPath).toContain('c-.193 2.84');
    expect(outPath).toContain('c.193 2.84');
  });

  it('mirrors SVG masks in RTL and embeds top fade gradient when topFadeHeight > 0', () => {
    const items = computeChatSkeletonLayout({
      width: 500,
      height: 400,
      variant: 'group',
      hasAvatar: true,
      bubbleless: false,
      bottomPadding: 64
    });

    const ltr = buildSkeletonMasks({items, width: 500, height: 400, rtl: false, bubbleless: false, topFadeHeight: 72});
    const rtl = buildSkeletonMasks({items, width: 500, height: 400, rtl: true, bubbleless: false, topFadeHeight: 72});

    const decodedLtr = decodeURIComponent(ltr.fillMask);
    const decodedRtl = decodeURIComponent(rtl.fillMask);
    expect(ltr.borderMask).toBeDefined();
    expect(decodedLtr).toContain(`<linearGradient id='g'`);
    expect(decodedLtr).toContain('<circle ');
    expect(decodedLtr).not.toContain('scale(-1 1)');
    expect(decodedRtl).toContain(`translate(${500 + SKELETON_PAD_X * 2} 0) scale(-1 1)`);
  });

  it('omits borderMask in bubbleless mode', () => {
    const items = computeChatSkeletonLayout({
      width: 500,
      height: 400,
      variant: 'group',
      hasAvatar: true,
      bubbleless: true,
      bottomPadding: 64
    });

    const masks = buildSkeletonMasks({items, width: 500, height: 400, rtl: false, bubbleless: true});
    expect(masks.borderMask).toBeUndefined();
    expect(decodeURIComponent(masks.fillMask)).toContain('<rect ');
  });
});

function makeDomFixture(
  variant: ChatSkeletonVariant = 'dm',
  withBusyTarget = true,
  gradientSource?: SkeletonGradientSource
) {
  const container = document.createElement('div');
  const scrollable = document.createElement('div');
  container.append(scrollable);
  document.body.append(container);
  const skeleton = new ChatLoadingSkeleton(gradientSource);

  const show = (getBottomPadding = () => 64, bubbleless = false) => skeleton.show(
    container,
    scrollable,
    {
      variant,
      hasAvatar: false,
      bubbleless,
      getTopPadding: () => 72,
      getBottomPadding
    },
    withBusyTarget ? scrollable : undefined
  );

  return {container, scrollable, skeleton, show};
}

describe('ChatLoadingSkeleton DOM lifecycle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    I18n.forceRTL(undefined);
    document.body.replaceChildren();
  });

  it('mounts before scrollable, sets aria-busy, and removes after fade-out', () => {
    vi.useFakeTimers();
    vi.spyOn(liteMode, 'isAvailable').mockReturnValue(true);

    const {container, scrollable, skeleton, show} = makeDomFixture('dm', true);
    show();

    expect(skeleton.isVisible).toBe(true);
    expect(scrollable.getAttribute('aria-busy')).toBe('true');
    expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    expect(container.firstElementChild?.nextElementSibling).toBe(scrollable);

    skeleton.hide(true);
    expect(skeleton.isVisible).toBe(false);
    expect(scrollable.hasAttribute('aria-busy')).toBe(false);
    expect(container.children).toHaveLength(2);

    vi.advanceTimersByTime(250);
    expect(container.children).toHaveLength(1);
    expect(container.firstElementChild).toBe(scrollable);

    skeleton.destroy();
  });

  it('starts hidden before layout and releases SVG masks when detached', () => {
    const {container, skeleton, show} = makeDomFixture('dm', false);
    show();

    const surface = container.querySelector<HTMLElement>('[class*="surface"]');
    expect(surface?.hidden).toBe(true);

    (skeleton as any).renderOverlay(500, 500);
    expect(surface?.hidden).toBe(false);
    expect(surface?.style.getPropertyValue('--fill-mask')).not.toBe('');

    skeleton.hide(false);
    expect(surface?.hidden).toBe(true);
    expect(surface?.style.getPropertyValue('--fill-mask')).toBe('');
    expect(surface?.style.getPropertyValue('--border-mask')).toBe('');

    skeleton.destroy();
  });

  it('mirrors gradient renderer lazily, aligns to background viewport, and clears classes on bubbleless switch and hide', () => {
    const detachMirror = vi.fn();
    const attachMirror = vi.fn(() => detachMirror);
    const unsubscribe = vi.fn();
    const subscribe = vi.fn((listener: any) => {
      listener({attachMirror}, {isDarkMaskPattern: true});
      return unsubscribe;
    });
    const bgWrapper = document.createElement('div');
    const bgLayer = document.createElement('div');
    bgWrapper.append(bgLayer);
    // `appChatBackground.element` is a zero-height wrapper around its positioned `.Layer` child.
    vi.spyOn(bgWrapper, 'getBoundingClientRect').mockReturnValue({left: 0, top: 0, width: 0, height: 0} as DOMRect);
    vi.spyOn(bgLayer, 'getBoundingClientRect').mockReturnValue({left: 0, top: 0, width: 1440, height: 900} as DOMRect);

    const {container, skeleton, show} = makeDomFixture('dm', false, {
      element: bgWrapper,
      onActiveGradientRendererChange: subscribe
    });
    expect(subscribe).not.toHaveBeenCalled();

    show();
    const column = container.querySelector<HTMLElement>('[class*="column"]')!;
    const surface = container.querySelector<HTMLElement>('[class*="surface"]')!;
    // Surface starts `hidden` (`display: none`, zero rect); gradient alignment must measure the visible column.
    expect(surface?.hidden).toBe(true);
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue({left: 0, top: 0, width: 0, height: 0} as DOMRect);
    vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({left: 370, top: 0, width: 700, height: 900} as DOMRect);
    (skeleton as any).renderOverlay(700, 900);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(attachMirror).toHaveBeenCalledTimes(1);
    expect(surface?.className).toContain('hasGradient');
    expect(surface?.className).toContain('isDarkPattern');
    expect(surface?.style.getPropertyValue('--skeleton-bg-left')).toBe('-360px');
    expect(surface?.style.getPropertyValue('--skeleton-bg-top')).toBe('-225px');
    expect(surface?.style.getPropertyValue('--skeleton-bg-width')).toBe('1440px');
    expect(surface?.style.getPropertyValue('--skeleton-bg-height')).toBe('1350px');

    // Off-screen mobile column (`left >= bgRect.right`) clears inline offsets until navigation settles.
    vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({left: 1440, top: 0, width: 390, height: 900} as DOMRect);
    (skeleton as any).renderOverlay(390, 900);
    expect(surface?.style.getPropertyValue('--skeleton-bg-left')).toBe('');
    vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({left: 370, top: 0, width: 700, height: 900} as DOMRect);
    (skeleton as any).renderOverlay(700, 900);
    expect(surface?.style.getPropertyValue('--skeleton-bg-left')).toBe('-360px');

    // Switching the reused overlay to bubbleless must tear down the mirror AND clear gradient classes.
    show(undefined, true);
    expect(detachMirror).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(surface?.className).not.toContain('hasGradient');
    expect(surface?.className).not.toContain('isDarkPattern');

    // Switching back to bubbles re-subscribes cleanly and detaches on hide.
    show(undefined, false);
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(surface?.className).toContain('hasGradient');

    skeleton.hide(false);
    expect(detachMirror).toHaveBeenCalledTimes(2);
    expect(unsubscribe).toHaveBeenCalledTimes(2);
    expect(surface?.className).not.toContain('hasGradient');

    // Top pagination starts scrolled above the viewport; its gradient must align to the revealed `scrollTop = 0` position.
    const topScrollContainer = document.createElement('div');
    const topPadding = document.createElement('div');
    topScrollContainer.append(topPadding);
    document.body.append(topScrollContainer);
    const topScrollable = {
      container: topScrollContainer,
      scrollPosition: 374,
      setScrollPositionSilently: vi.fn(),
      updateThumb: vi.fn()
    } as any;
    skeleton.showTopPagination(
      topScrollable,
      topPadding,
      {variant: 'dm', hasAvatar: false, bubbleless: false},
      topScrollContainer,
      false
    );
    const topHost = topScrollContainer.querySelector<HTMLElement>('[class*="topPagination"]')!;
    const topSurface = topHost.querySelector<HTMLElement>('[class*="surface"]');
    vi.spyOn(topHost, 'getBoundingClientRect').mockReturnValue({left: 370, top: -310, width: 700, height: 224} as DOMRect);
    (skeleton as any).renderTopPagination(700, 224);
    expect(topSurface?.style.getPropertyValue('--skeleton-bg-left')).toBe('-360px');
    expect(topSurface?.style.getPropertyValue('--skeleton-bg-top')).toBe('-289px');
    skeleton.hideTopPagination(false);
    topScrollContainer.remove();

    skeleton.destroy();
  });

  it('keeps overlay mounted until a slowed fade-out animation finishes', async() => {
    vi.useFakeTimers();
    vi.spyOn(liteMode, 'isAvailable').mockReturnValue(true);

    const {container, skeleton, show} = makeDomFixture('dm', false);
    show();

    const anim = deferred<void>();
    const fillLayer = container.querySelector<HTMLElement>('[class*="fillLayer"]')!;
    fillLayer.getAnimations = () => [{
      playState: 'running',
      effect: {getTiming: () => ({iterations: 1})},
      finished: anim.promise
    } as any];

    skeleton.hide(true);
    vi.advanceTimersByTime(250);
    expect(container.children).toHaveLength(2);

    anim.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(container.children).toHaveLength(1);

    skeleton.destroy();
  });

  it('removes immediately when animations are off', () => {
    vi.spyOn(liteMode, 'isAvailable').mockReturnValue(false);

    const {container, skeleton, show} = makeDomFixture('channel', false);
    show();
    expect(container.children).toHaveLength(2);

    skeleton.hide(true);
    expect(container.children).toHaveLength(1);

    skeleton.destroy();
  });

  it('hides the surface when bottomPadding leaves no room for shapes', () => {
    const {container, skeleton, show} = makeDomFixture('dm', false);
    show(() => 600);

    (skeleton as any).renderOverlay(500, 500);
    const surface = container.querySelector<HTMLElement>('[class*="surface"]');
    expect(surface?.hidden).toBe(true);

    skeleton.destroy();
  });

  it('adjusts scroll silently on top pagination hide without calling onSizeChange or onScroll', () => {
    const scrollContainer = document.createElement('div');
    const paddingTop = document.createElement('div');
    const chatInner = document.createElement('div');
    scrollContainer.append(paddingTop, chatInner);
    document.body.append(scrollContainer);

    let scrollPosition = 120;
    const setScrollPositionSilently = vi.fn((value: number) => {
      scrollPosition = value;
    });
    const updateThumb = vi.fn(() => {
      expect(scrollContainer.style.overflowAnchor).toBe('');
    });
    const onSizeChange = vi.fn();
    const onScroll = vi.fn();

    const scrollable = {
      container: scrollContainer,
      get scrollPosition() { return scrollPosition; },
      scrollSize: 2000,
      clientSize: 600,
      setScrollPositionSilently,
      updateThumb,
      onSizeChange,
      onScroll
    } as any;

    const skeleton = new ChatLoadingSkeleton();
    const expectedHeight = getTopPaginationHeight('dm', false);
    const token = skeleton.showTopPagination(
      scrollable,
      paddingTop,
      {variant: 'dm', hasAvatar: false, bubbleless: false},
      scrollContainer
    );

    expect(skeleton.hasTopPagination).toBe(true);
    expect(scrollContainer.getAttribute('aria-busy')).toBe('true');
    expect(scrollPosition).toBe(120 + expectedHeight);
    expect(onSizeChange).not.toHaveBeenCalled();
    expect(onScroll).not.toHaveBeenCalled();

    expect(skeleton.hideTopPagination(true, token - 1)).toBe(false);
    expect(skeleton.hasTopPagination).toBe(true);

    expect(skeleton.hideTopPagination(true, token)).toBe(true);
    expect(skeleton.hideTopPagination(true, token)).toBe(false);
    expect(skeleton.hasTopPagination).toBe(false);
    expect(scrollContainer.hasAttribute('aria-busy')).toBe(false);
    expect(scrollPosition).toBe(120);
    expect(updateThumb).toHaveBeenCalledTimes(2);
    expect(onSizeChange).not.toHaveBeenCalled();
    expect(onScroll).not.toHaveBeenCalled();

    const noShiftToken = skeleton.showTopPagination(
      scrollable,
      paddingTop,
      {variant: 'dm', hasAvatar: false, bubbleless: false},
      scrollContainer,
      false
    );
    expect(scrollPosition).toBe(120);
    expect(updateThumb).toHaveBeenCalledTimes(2);
    expect(skeleton.hideTopPagination(false, noShiftToken)).toBe(true);

    skeleton.destroy();
  });

  it('keeps SuperIntersectionObserver frozen until every independent freeze key releases', () => {
    const observe = vi.fn();
    const unobserve = vi.fn();
    const disconnect = vi.fn();
    const origIO = globalThis.IntersectionObserver;
    (globalThis as any).IntersectionObserver = class {
      observe = observe;
      unobserve = unobserve;
      disconnect = disconnect;
    };

    try {
      const sio = new SuperIntersectionObserver();
      const target = document.createElement('div');
      const cb = vi.fn();
      const sandboxKey = Symbol('sandbox');

      sio.toggleObservingNew(true, sandboxKey);
      sio.observe(target, cb);
      expect(observe).not.toHaveBeenCalled();

      // Default tab-visibility unfreeze must not release the sandbox hold.
      sio.toggleObservingNew(false);
      expect(observe).not.toHaveBeenCalled();

      // Mobile offscreen freeze combined with sandbox release must keep the observer frozen.
      sio.toggleObservingNew(true);
      sio.toggleObservingNew(false, sandboxKey);
      expect(observe).not.toHaveBeenCalled();

      // Releasing the last remaining hold drains the queued observation.
      sio.toggleObservingNew(false);
      expect(observe).toHaveBeenCalledTimes(1);
      expect(observe).toHaveBeenCalledWith(target);
      sio.disconnect();
    } finally {
      globalThis.IntersectionObserver = origIO;
    }
  });
});
