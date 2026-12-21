import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {TLottieItem} from '@lib/lottie/tlottie.worker';
import type {TLottieWasm} from '@lib/lottie/tlottieWasm';

vi.mock('@helpers/listenMessagePort', () => ({default: vi.fn()}));
vi.mock('@lib/lottie/lottieMessagePort', () => ({default: {addMultipleEventsListeners: vi.fn()}}));
vi.mock('@environment/imageBitmapSupport', () => ({default: true}));

const items: TLottieItem[] = [];
const play = {curFrame: 0, frInterval: 20, skipDelta: 1, direction: 1, minFrame: 0, maxFrame: 3, loop: true};

function sticker(id: number, cacheName: string, cachingDelta = 2, compositorDelivery = false) {
  const render = vi.fn(() => new Uint8Array(4));
  const item = new TLottieItem(id, 1024, 1024, 'test');
  items.push(item);
  item.initOffscreen({cacheName, cachingDelta, canvases: [], compositorDelivery});
  item.init('{}', {
    createAnimation: () => ({handle: id, frameCount: 4, frameRate: 50}),
    destroyAnimation: vi.fn(),
    render
  } as unknown as TLottieWasm, 0, new Blob());
  return {item, render};
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ImageData', class {data = new Uint8ClampedArray(4)});
  vi.stubGlobal('createImageBitmap', async() => ({width: 1024, height: 1024, close: vi.fn()}));
});

afterEach(() => {
  for(const item of items.splice(0)) item.destroy();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('reuses the missing frame only after a wrap, and releases replay space with the last copy', async() => {
  const first = sticker(1, 'a'), copy = sticker(2, 'a');
  const second = sticker(3, 'b'), third = sticker(4, 'c');
  for(const {item, render} of [first, second, third]) {
    item.playFreeRun(play);
    await vi.advanceTimersByTimeAsync(240);
    item.pauseFreeRun();
    expect(render).toHaveBeenCalledTimes(item === third.item ? 6 : 5);
  }

  first.item.clearFramesCache();
  await copy.item.renderOffscreen(2);
  expect(copy.render).not.toHaveBeenCalled();
  items.shift()!.destroy();
  copy.item.clearFramesCache();
  third.render.mockClear();
  third.item.playFreeRun(play);
  await vi.advanceTimersByTimeAsync(240);
  expect(third.render).toHaveBeenCalledTimes(2);
});

it('keeps no frame of a compositor-delivered sticker once its cache is cleared, a replay frame included', async() => {
  const bitmaps: {close: ReturnType<typeof vi.fn>}[] = [];
  vi.stubGlobal('createImageBitmap', async() => {
    const bitmap = {width: 1024, height: 1024, close: vi.fn()};
    bitmaps.push(bitmap);
    return bitmap;
  });
  const {item, render} = sticker(7, 'e', 2, true);
  item.playFreeRun(play);
  // Ten steps: the second lap ends on frame 2, kept only for the replay.
  await vi.advanceTimersByTimeAsync(200);
  expect(item.pauseFreeRun()).toEqual({curFrame: 2});
  expect(render).toHaveBeenCalledTimes(5);
  expect(bitmaps).toHaveLength(5);
  item.clearFramesCache();
  expect(bitmaps.filter((bitmap) => !bitmap.close.mock.calls.length)).toHaveLength(0);
});

it('honours noCache on every lap', async() => {
  const {item, render} = sticker(5, 'd', 0);
  item.playFreeRun(play);
  await vi.advanceTimersByTimeAsync(240);
  expect(render).toHaveBeenCalledTimes(12);
});

it('closes a bitmap that arrives after its last owner was destroyed', async() => {
  const {item} = sticker(6, 'late');
  const bitmap = {width: 1024, height: 1024, close: vi.fn()};
  vi.stubGlobal('createImageBitmap', async() => bitmap);
  const pending = item.renderOffscreen(0);
  items.pop()!.destroy();
  await expect(pending).rejects.toMatchObject({type: 'ITEM_DESTROYED'});
  expect(bitmap.close).toHaveBeenCalledOnce();
});
