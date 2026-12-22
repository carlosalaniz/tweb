import {expect, Page, test} from '@playwright/test';
import {findMessage, MESSAGE_MEDIA, openMessage, PAGE_MEDIA, Point} from './chatMedia.helpers';

/*
 * Needs a signed-in account with photos in its recent chats; skips without an authorized preview rather than reporting a pass it never made:
 *
 *   bash scripts/start-preview.sh --detach    # prints the URL, say http://localhost:9001
 *   PLAYWRIGHT_BASE_URL=http://localhost:9001 pnpm test:peek:app
 */

const PEEK = 'div[aria-hidden="true"][class*="_MediaPeek_"]';
const PEEK_ITEM = '[class*="_MediaPeekItem_"]';
const VIEWER = '.media-viewer-whole.active';
const GIF_MEDIA = '.attachment.media-gif-wrapper';
const FLOATINGS = '.video-time, .time.is-floating, .video-play';

test.describe('the media peek', () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');

  // A desktop-sized window: the right column floats beside the chat only there.
  test.use({viewport: {width: 1280, height: 800}});

  let found: {peerId: number, mid: number} | null;

  test.beforeEach(async({page}) => {
    test.setTimeout(4 * 60_000);
    await page.goto('/?noSharedWorker=1');
    await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});
    if(found === undefined) found = await findMessage(page, 'photo') ?? null;
    test.skip(!found, 'no photo in the recent chats of this account');
  });

  test('opens on a held photo in a chat, and a click still opens the viewer', async({page}) => {
    const photo = await openMessage(page, found!);
    await page.waitForFunction(({x, y}) => {
      const image = document.elementFromPoint(x, y)?.closest('.attachment, .album-item')?.querySelector<HTMLImageElement>('img.media-photo');
      return !!image?.complete && image.naturalWidth > 0;
    }, photo, {timeout: 60_000});
    const thumbnail = await page.evaluate(({x, y}) => {
      const rect = document.elementFromPoint(x, y)!.closest('.attachment, .album-item')!.getBoundingClientRect();
      return {width: rect.width, height: rect.height};
    }, photo);

    await page.mouse.move(photo.x, photo.y);
    await page.mouse.down();
    await page.mouse.move(photo.x + 600, photo.y, {steps: 4});
    await page.waitForTimeout(600);
    await expect(page.locator(PEEK)).toHaveCount(0);
    await page.mouse.up();

    // The cache letting the downloaded sizes go (the chat still draws them) leaves the peek its stripped thumbnail.
    await page.evaluate(() => (window as any).apiManagerProxy.mirrors.thumbs = {});
    await page.mouse.move(photo.x, photo.y);
    await page.mouse.down();
    await expect(page.locator(PEEK)).toHaveClass(/_visible_/);
    await expect(page.locator(PEEK_ITEM)).toHaveCount(1);
    const startedFrom = await page.locator(PEEK_ITEM).evaluate((item) => {
      const first = item.querySelector('[class*="_MediaPeekMedia_"] > img, [class*="_MediaPeekMedia_"] > canvas') as HTMLImageElement | HTMLCanvasElement;
      return {
        width: first instanceof HTMLImageElement ? first.naturalWidth : first?.width,
        element: first && `${first.tagName}.${first.className} ${(first as HTMLImageElement).src || ''}`
      };
    });
    expect(startedFrom.width, `the peek starts from a blurred thumbnail, not from the picture the chat shows: ${startedFrom.element}`).toBeGreaterThan(thumbnail.width / 2);
    await page.waitForTimeout(400);
    const peeked = await page.locator(PEEK_ITEM).boundingBox();
    expect(peeked!.width * peeked!.height, 'the peek is not bigger than the photo it shows').toBeGreaterThan(thumbnail.width * thumbnail.height);
    await releasePeek(page);

    await page.mouse.click(photo.x, photo.y);
    await expect(page.locator(VIEWER)).toHaveCount(1);
    await expect(page.locator(PEEK)).toHaveCount(0);
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape');
    await expect(page.locator(VIEWER)).toHaveCount(0);
  });

  test('takes the time the bubble floats over its media away, and fades it back', async({page}) => {
    await openMessage(page, found!);
    const target = await page.evaluate(({mediaSelector, floatings}) => {
      const bubbles = (window as any).appImManager.chat.bubbles;
      const bubble = Array.from(document.querySelectorAll<HTMLElement>('#column-center .bubble'))
      .find((bubble) => {
        const media = bubble.querySelector<HTMLElement>(mediaSelector);
        return media && bubble.querySelector(floatings) && bubble.querySelectorAll('.album-item').length < 2 &&
          !bubble.querySelector('.media-spoiler-container') && !!bubbles.getMediaPeekSource(media);
      });
      const media = bubble?.querySelector(mediaSelector);
      if(!bubble || !media) return;
      media.scrollIntoView({block: 'center'});
      const rect = media.getBoundingClientRect();
      return {mid: bubble.dataset.mid, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, {mediaSelector: MESSAGE_MEDIA, floatings: FLOATINGS});
    test.skip(!target, 'no bubble floating its time over a photo or video in this chat');
    if(!target) return;

    const opacities = () => page.evaluate(({mid, floatings}) => Array.from(
      document.querySelector(`#column-center .bubble[data-mid="${mid}"]`)?.querySelectorAll<HTMLElement>(floatings) || [],
      (el) => getComputedStyle(el).opacity
    ), {mid: target.mid, floatings: FLOATINGS});
    const lit = await opacities();
    expect(lit.length, 'the bubble lost its floating overlays before the peek').toBeGreaterThan(0);
    const shown = lit.map(() => '1');
    expect(lit, 'they are not lit to begin with').toEqual(shown);

    await holdPeek(page, target);
    expect(await opacities(), 'they stay lit over the dimmed bubble while the peek has the media')
    .toEqual(lit.map(() => '0'));

    const fades = await page.evaluate(() => (window as any).liteMode.isAvailable('animations'));
    await page.evaluate(({mid, floatings}) => {
      const el = document.querySelector(`#column-center .bubble[data-mid="${mid}"]`)!.querySelector(floatings)!;
      (window as any).__peekFade = [];
      el.addEventListener('transitionend', (e) => (window as any).__peekFade.push((e as TransitionEvent).propertyName));
    }, {mid: target.mid, floatings: FLOATINGS});
    await page.mouse.up();
    await expect.poll(opacities, {timeout: 5000}).toEqual(shown);
    if(fades) {
      expect(await page.evaluate(() => (window as any).__peekFade), 'they came back without a fade').toContain('opacity');
    }
  });

  // At its own size a small GIF came out no bigger than in the chat.
  test('grows a small GIF', async({page}) => {
    const gif = await findMessage(page, 'gif');
    test.skip(!gif, 'no small GIF in the recent chats of this account');
    if(!gif) return;

    const media = await openMessage(page, gif, GIF_MEDIA);
    const inChat = await page.evaluate(({x, y}) => {
      const attachment = document.elementFromPoint(x, y)!.closest('.attachment')!;
      const picture = attachment.querySelector(':scope > .media-container-aspecter') || attachment;
      const {width, height} = picture.getBoundingClientRect();
      return {width, height};
    }, media);
    await holdPeek(page, media);
    const shown = (await page.locator(PEEK_ITEM).locator('[class*="_MediaPeekMedia_"]').boundingBox())!;
    await releasePeek(page);

    expect(Math.max(shown.width, shown.height), 'the GIF is not grown').toBeGreaterThanOrEqual(479);
    expect(shown.width, 'the GIF is no bigger than in the chat').toBeGreaterThan(inChat.width);
  });

  test('shows a large GIF about as big as the viewer does', async({page}) => {
    const gif = await findMessage(page, 'largeGif');
    test.skip(!gif, 'no large GIF in the recent chats of this account');
    if(!gif) return;

    const media = await openMessage(page, gif, GIF_MEDIA);
    await holdPeek(page, media);
    const peeked = (await page.locator(PEEK_ITEM).boundingBox())!;
    await releasePeek(page);

    await page.mouse.click(media.x, media.y);
    await expect(page.locator(VIEWER)).toHaveCount(1);
    await page.waitForTimeout(800);
    const viewed = (await page.locator(`${VIEWER} .media-viewer-mover`).boundingBox())!;
    const margins = 2 * 48;
    expect(peeked.width, 'the peek is narrower than the viewer').toBeGreaterThanOrEqual(viewed.width - margins);
    expect(peeked.height, 'the peek is lower than the viewer').toBeGreaterThanOrEqual(viewed.height - margins);
  });

  test('opens on a video without a thumbnail', async({page}) => {
    const video = await findMessage(page, 'bareVideo');
    test.skip(!video, 'no link to a video without a thumbnail in the recent chats of this account');
    if(!video) return;

    const media = await openMessage(page, video, '.webpage-preview');
    await holdPeek(page, media);
    await releasePeek(page);
  });

  test('opens on the media of a rich message', async({page}) => {
    const rich = await findMessage(page, 'rich');
    test.skip(!rich, 'no rich message with a photo or video in the recent chats of this account');
    if(!rich) return;

    const media = await openMessage(page, rich, PAGE_MEDIA);
    await holdPeek(page, media);
    await releasePeek(page);
  });

  test('switches between the tiles of shared media', async({page}) => {
    await openMessage(page, found!);
    await page.locator('#column-center .chat-info').first().click();
    await page.waitForFunction(() => !!(window as any).appSidebarRight?.sharedMediaTab?.searchSuper, null, {timeout: 30_000});
    await page.evaluate(() => {
      const searchSuper = (window as any).appSidebarRight.sharedMediaTab.searchSuper;
      searchSuper.selectTab(searchSuper.mediaTabs.findIndex((tab: any) => tab.type === 'media'));
    });
    await expect.poll(() => getMediaTiles(page), {timeout: 60_000}).not.toHaveLength(0);
    await page.waitForTimeout(2000);
    const tiles = await getMediaTiles(page);
    test.skip(tiles.length < 2, 'fewer than two photos or videos in shared media');

    const [first, second] = tiles;
    await holdPeek(page, first);
    const before = await shownMedia(page);

    await page.mouse.move(second.x, second.y, {steps: 4});
    await expect.poll(() => shownMedia(page), {timeout: 10_000}).not.toEqual(before);
    await expect(page.locator(PEEK_ITEM)).toHaveCount(1);

    await releasePeek(page);
  });
});

async function holdPeek(page: Page, {x, y}: Point) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  // a GIF is shown only once its whole file is there
  await expect(page.locator(PEEK)).toHaveClass(/_visible_/, {timeout: 60_000});
  await page.waitForTimeout(400);
}

async function releasePeek(page: Page) {
  await page.mouse.up();
  await expect(page.locator(PEEK)).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(page.locator(VIEWER), 'releasing the peek opened the viewer as well').toHaveCount(0);
}

async function getMediaTiles(page: Page): Promise<Point[]> {
  return page.evaluate(() => {
    const itemsTab: HTMLElement = (window as any).appSidebarRight.sharedMediaTab.searchSuper.mediaTabsMap.get('media').itemsTab;
    return Array.from(itemsTab.querySelectorAll<HTMLElement>('.search-super-item.grid-item'))
    .filter((tile) => !tile.querySelector('.media-spoiler-container'))
    .slice(0, 2)
    .map((tile) => {
      const rect = tile.getBoundingClientRect();
      return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    });
  });
}

async function shownMedia(page: Page) {
  return page.evaluate((itemSelector) => {
    const items = Array.from(document.querySelectorAll(itemSelector)).filter((item) => !/_(entering|leaving)_/.test(item.className));
    return items.map((item) => Array.from(item.querySelectorAll('img, video')).map((media) => (media as HTMLImageElement).src).join(' ')).join('|');
  }, PEEK_ITEM);
}
