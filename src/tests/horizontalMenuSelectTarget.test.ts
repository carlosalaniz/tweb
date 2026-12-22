// @vitest-environment ./src/tests/domEnv.ts
vi.mock('@helpers/fastSmoothScroll', () => ({
  default: vi.fn(),
  FocusDirection: {Up: 0, Down: 1, Static: 2}
}));

import fastSmoothScroll from '@helpers/fastSmoothScroll';
import liteMode from '@helpers/liteMode';
import {selectTarget} from '@components/horizontalMenu';
import {drawnByHand} from '@/tests/helpers/animationFrames';

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(fastSmoothScroll).mockClear();
  document.body.replaceChildren();
});

function createOverflowingStrip() {
  const container = document.createElement('div');
  const tabs = document.createElement('div');
  const first = document.createElement('div');
  const second = document.createElement('div');
  tabs.append(first, second);
  container.append(tabs);
  document.body.append(container);

  Object.defineProperties(container, {
    scrollWidth: {configurable: true, value: 400},
    clientWidth: {configurable: true, value: 200}
  });
  return {container, tabs, first, second};
}

test.each([false, true])('selectTarget aborts when target is detached during async onClick (animate: %s)', async(animate) => {
  vi.spyOn(liteMode, 'isAvailable').mockReturnValue(true);
  const flush = drawnByHand();
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const {container, tabs, first, second} = createOverflowingStrip();
  first.classList.add('active');
  const selectTab = vi.fn();

  await expect(selectTarget({
    target: second,
    id: 1,
    animate,
    prevId: 0,
    tabs,
    scrollableX: {container} as any,
    selectTab,
    onClick: async() => {
      second.remove();
    }
  })).resolves.toBe(false);

  expect(flush.asked()).toBe(0);
  flush();
  expect(errors).not.toHaveBeenCalled();
  expect(first.classList.contains('active')).toBe(true);
  expect(second.classList.contains('active')).toBe(false);
  expect(fastSmoothScroll).not.toHaveBeenCalled();
  expect(selectTab).not.toHaveBeenCalled();
});

test('selectTarget skips stripe animation cleanly if target is detached before the next frame', async() => {
  vi.spyOn(liteMode, 'isAvailable').mockReturnValue(true);
  const flush = drawnByHand();
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const {tabs, first, second} = createOverflowingStrip();
  const firstIndicator = document.createElement('div');
  const secondIndicator = document.createElement('div');
  firstIndicator.className = 'menu-horizontal-div-item-background';
  secondIndicator.className = 'menu-horizontal-div-item-background';
  first.append(firstIndicator);
  second.append(secondIndicator);
  first.classList.add('active');
  const selectTab = vi.fn();

  await expect(selectTarget({
    target: second,
    id: 1,
    animate: true,
    prevId: 0,
    tabs,
    selectTab
  })).resolves.toBeUndefined();

  expect(flush.asked()).toBe(1);
  second.remove();
  flush();

  expect(flush.asked()).toBe(0);
  expect(errors).not.toHaveBeenCalled();
  expect(selectTab).toHaveBeenCalledWith(1, true);
});

test('selectTarget skips scrolling when the tab element has zero width', async() => {
  const {container, tabs, second} = createOverflowingStrip();

  await selectTarget({
    target: second,
    id: 1,
    animate: false,
    tabs,
    scrollableX: {container} as any
  });

  expect(fastSmoothScroll).not.toHaveBeenCalled();
  expect(second.classList.contains('active')).toBe(true);
});

test('selectTarget scrolls when the tab element is visible in an overflowing strip', async() => {
  const {container, tabs, second} = createOverflowingStrip();
  Object.defineProperty(second, 'offsetWidth', {configurable: true, value: 120});

  await selectTarget({
    target: second,
    id: 1,
    animate: false,
    tabs,
    scrollableX: {container} as any
  });

  expect(fastSmoothScroll).toHaveBeenCalledOnce();
});
