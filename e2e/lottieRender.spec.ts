import {test, expect, type Page, type Locator} from '@playwright/test';
import {readdirSync} from 'fs';
import {LOTTIE_ASSETS_DIR, lottieAssetUrl, nonBackgroundFraction, openLottiePage, SCREENSHOT_HOST_Z_INDEX} from './lottie.helpers';

// ReactionGeneric renders fully transparent until the reactions UI applies a tint.
const SKIP = new Set(['ReactionGeneric.json']);
const STICKERS = readdirSync(LOTTIE_ASSETS_DIR).filter((f) => f.endsWith('.json') && !SKIP.has(f)).sort();

const SIZE = 140;
// A transferControlToOffscreen placeholder canvas cannot be read back: rendering is detected by counting screenshot
// pixels that differ from the opaque magenta background.
const BG = {r: 255, g: 0, b: 255};
const BG_CSS = `rgb(${BG.r},${BG.g},${BG.b})`;
const RENDERED_FRACTION = 0.005;

// The moment the element shows rendered pixels on screen, unlike the player's firstFrame event (the worker drew into its
// offscreen buffer). Returns the page-clock timestamp, or null if it never appears.
async function waitUntilOnScreen(page: Page, locator: Locator, timeoutMs: number): Promise<number | null> {
  const deadline = Date.now() + timeoutMs;
  while(Date.now() < deadline) {
    const at = await page.evaluate(() => performance.now());
    if(nonBackgroundFraction(await locator.screenshot(), BG, 40) >= RENDERED_FRACTION) {
      return at;
    }
  }
  return null;
}

test('renders every lottie asset on screen', async({page}) => {
  test.setTimeout(5 * 60_000);
  await openLottiePage(page);

  for(const file of STICKERS) {
    await test.step(file, async() => {
      const url = lottieAssetUrl(file);

      await page.evaluate(async({url, bg, size, zIndex}) => {
        const w = window as any;
        const container = document.createElement('div');
        container.id = 'lottie-under-test';
        container.style.cssText =
          `position:fixed;top:0;left:0;width:${size}px;height:${size}px;z-index:${zIndex};background:${bg};`;
        document.body.append(container);

        w.__t0 = performance.now();
        w.__firstFrameAt = undefined;
        const player = w.__player = await w.lottieLoader.loadAnimationFromURL(
          {container, width: size, height: size, group: 'none', loop: true, autoplay: true, name: url},
          url
        );
        if(player.hasRenderedFirstFrame) w.__firstFrameAt = performance.now();
        else player.addEventListener('firstFrame', () => { w.__firstFrameAt = performance.now(); });
      }, {url, bg: BG_CSS, size: SIZE, zIndex: SCREENSHOT_HOST_Z_INDEX});

      let onScreenAt: number | null;
      let t0: number;
      let firstFrameAt: number | undefined;
      try {
        onScreenAt = await waitUntilOnScreen(page, page.locator('#lottie-under-test'), 20_000);
        ({t0, firstFrameAt} = await page.evaluate(() => ({
          t0: (window as any).__t0 as number,
          firstFrameAt: (window as any).__firstFrameAt as number | undefined
        })));
      } finally {
        await page.evaluate(() => {
          const w = window as any;
          w.__player?.remove();
          w.__player = undefined;
          document.getElementById('lottie-under-test')?.remove();
        });
      }

      expect(onScreenAt, `${file} never produced pixels on screen`).not.toBeNull();

      const onScreenMs = (onScreenAt! - t0).toFixed(0);
      const firstFrameMs = firstFrameAt != null ? (firstFrameAt - t0).toFixed(0) : '?';
      const gapMs = firstFrameAt != null ? (onScreenAt! - firstFrameAt).toFixed(0) : '?';
      console.log(`[lottie] ${file.padEnd(40)} firstFrame=+${firstFrameMs}ms  onScreen=+${onScreenMs}ms  gap=${gapMs}ms`);
    });
  }
});
