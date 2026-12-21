import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

test.describe('sensitive media spoiler', () => {
  type Settings = {canChange: boolean, needAgeVerification: boolean, markedVerified?: boolean};

  async function clickSensitiveSpoiler(page: Page, settings: Settings) {
    await page.evaluate(async({canChange, needAgeVerification, markedVerified}) => {
      const statePath = '/src/stores/appState.ts';
      const spoilerPath = '/src/components/wrappers/mediaSpoiler.ts';
      const {appState, setAppStateSilent} = await window.e2eImport(statePath);
      const {onMediaSpoilerClick} = await window.e2eImport(spoilerPath);
      setAppStateSilent({
        appConfig: {...JSON.parse(JSON.stringify(appState.appConfig ?? {})), need_age_video_verification: needAgeVerification},
        accountContentSettings: {
          value: {_: 'account.contentSettings', pFlags: canChange ? {sensitive_can_change: true} : {}},
          timestamp: Date.now()
        },
        ageVerification: markedVerified ? {date: new Date().toISOString(), layer: 0, clientVersion: ''} : undefined
      });

      const spoiler = document.createElement('div');
      spoiler.className = 'media-spoiler-container';
      spoiler.dataset.isSensitive = 'true';
      spoiler.style.cssText = 'position:absolute;left:0;top:0;width:100px;height:100px;';
      document.body.append(spoiler);
      (window as any).sensitiveSpoiler = spoiler;
      onMediaSpoilerClick({mediaSpoiler: spoiler, event: new MouseEvent('click')});
    }, settings);
  }

  const isSpoilerShown = (page: Page) => page.evaluate(() => (window as any).sensitiveSpoiler.isConnected as boolean);

  test.beforeEach(async({page}) => {
    await preparePopupSandbox(page, false);
  });

  test('an account that may not turn the filter off opens one media, with nothing to remember', async({page}) => {
    await clickSensitiveSpoiler(page, {canChange: false, needAgeVerification: false});
    const popup = page.locator('.popup-confirmation.active');
    await expect(popup.getByText('18+', {exact: true})).toBeVisible();
    await expect(popup.getByRole('checkbox')).toHaveCount(0);

    await popup.getByRole('button', {name: /view anyway/i}).click();
    await expect.poll(() => isSpoilerShown(page)).toBe(false);
  });

  test('an account that may turn it off is offered to always show them', async({page}) => {
    await clickSensitiveSpoiler(page, {canChange: true, needAgeVerification: false});
    const popup = page.locator('.popup-confirmation.active');
    await expect(popup.getByRole('checkbox', {name: 'Always show 18+ media'})).toBeVisible();
  });

  test('an unverified age stops an account that may not turn the filter off', async({page}) => {
    await clickSensitiveSpoiler(page, {canChange: false, needAgeVerification: true});
    await expect(page.locator('.toast').getByText(/not available in your country/)).toBeVisible();
    await expect(page.locator('.popup.active')).toHaveCount(0);
    expect(await isSpoilerShown(page)).toBe(true);
  });

  test('an unverified age is asked for first from an account that may turn it off', async({page}) => {
    await clickSensitiveSpoiler(page, {canChange: true, needAgeVerification: true});
    await expect(page.locator('.popup.active').getByText('Age Verification', {exact: true})).toBeVisible();
    await expect(page.locator('.popup-confirmation.active')).toHaveCount(0);
  });

  test('a verified age marked only on this device counts for nothing', async({page}) => {
    await clickSensitiveSpoiler(page, {canChange: false, needAgeVerification: true, markedVerified: true});
    await expect(page.locator('.toast').getByText(/not available in your country/)).toBeVisible();
    await expect(page.locator('.popup.active')).toHaveCount(0);
    expect(await isSpoilerShown(page)).toBe(true);
  });
});

test.describe('spoiler clipping', () => {
  type Line = {top: number, height: number};

  async function measure(page: Page, clipHeight?: number): Promise<Line[]> {
    return page.evaluate(async(clipHeight) => {
      const path = '/src/components/messageSpoilerOverlay/utils.ts';
      const {getCustomDOMRectsForSpoilerSpan} = await window.e2eImport(path);
      const message = document.createElement('div');
      message.style.cssText = 'position:absolute;left:0;top:0;width:200px;font:16px/20px sans-serif;background:white;z-index:2;';
      const box = document.createElement('div');
      if(clipHeight !== undefined) box.style.cssText = `overflow:hidden;height:${clipHeight}px;`;
      const span = document.createElement('span');
      span.textContent = 'a spoiler long enough to wrap over three lines of its message, at least';
      box.append(span);
      message.append(box);
      document.body.append(message);
      const lines = getCustomDOMRectsForSpoilerSpan(span, message.getBoundingClientRect(), message);
      message.remove();
      return lines.map(({top, height}: Line) => ({top, height}));
    }, clipHeight);
  }

  test.beforeEach(async({page}) => {
    await preparePopupSandbox(page, true);
  });

  test('a spoiler that nothing clips is drawn over every line it takes', async({page}) => {
    const lines = await measure(page);
    expect(lines.length).toBeGreaterThanOrEqual(3);
    lines.slice(1).forEach((line, index) => expect(line.top - lines[index].top).toBe(20));
  });

  test('a clipping box keeps a spoiler\'s dots to what it shows, and a closed one to nothing', async({page}) => {
    const [first, second] = await measure(page);
    const clipped = await measure(page, 30);
    expect(clipped).toHaveLength(2);
    // a glyph box may stick out of its line by a pixel (Firefox's does), which the box cuts too
    expect(clipped[0].top).toBeGreaterThanOrEqual(0);
    expect(Math.abs(clipped[0].top - first.top)).toBeLessThanOrEqual(1);
    expect(clipped[1].top).toBe(second.top);
    expect(clipped[1].height).toBeLessThan(second.height);
    // the overlay rounds a rect out by a pixel
    expect(clipped[1].top + clipped[1].height).toBeLessThanOrEqual(31);

    expect(await measure(page, 0)).toEqual([]);
  });
});

test.describe('spoiler press handling', () => {
  type Press = {type: string, button: number, followed: boolean};
  type RecordedPress = {e: MouseEvent, followed: boolean};

  const COVER = '.can-show-spoiler-text .message-spoiler-overlay__canvas:not(.message-spoiler-overlay__canvas--hidden)';
  const LINK = 'a.anchor-url';

  test.beforeEach(async({page, browserName}) => {
    test.skip(browserName === 'firefox', 'the chat puts no overlay over a spoiler in Firefox (mountMessageSpoilerOverlay)');
    await preparePopupSandbox(page, false);

    await page.evaluate(async() => {
      const {createMessageSpoilerOverlay} = await window.e2eImport('/src/components/messageSpoilerOverlay/index.tsx');
      const {default: HotReloadGuardProvider} = await window.e2eImport('/src/lib/solidjs/hotReloadGuardProvider.tsx');
      const {default: wrapRichText} = await window.e2eImport('/src/lib/richTextProcessor/wrapRichText.ts');

      const text = 'The ending: https://example.com/covered';
      const host = document.createElement('div');
      host.style.cssText = 'position: fixed; left: 100px; top: 100px; width: 420px; z-index: 10000';
      host.innerHTML = '<div class="bubble is-in is-group-first"><div class="bubble-content"><div class="message spoilers-container"></div></div></div>';
      const message = host.querySelector<HTMLDivElement>('.message')!;
      message.append(wrapRichText(text, {entities: [
        {_: 'messageEntitySpoiler', offset: 0, length: text.length},
        {_: 'messageEntityUrl', offset: 12, length: text.length - 12}
      ]}));
      document.body.append(host);

      const presses: RecordedPress[] = (window as any).spoilerPresses = [];
      for(const type of ['click', 'auxclick'] as const) {
        window.addEventListener(type, (e) => presses.push({e, followed: false}), true);
        window.addEventListener(type, (e) => {
          presses.find((press) => press.e === e)!.followed = !e.defaultPrevented;
          e.preventDefault();
        });
      }

      const overlay = createMessageSpoilerOverlay({mid: 1, messageElement: message, animationGroup: 'chat'}, HotReloadGuardProvider);
      message.append(overlay.element);
    });

    await page.locator(COVER).waitFor();
  });

  function readPresses(page: Page): Promise<Press[]> {
    return page.evaluate(() => (window as any).spoilerPresses.splice(0).map(({e, followed}: RecordedPress) => {
      return {type: e.type, button: e.button, followed};
    }));
  }

  async function pressLink(page: Page, press: 'left' | 'middle' | 'right' | 'Enter') {
    const link = page.locator(LINK);
    if(press === 'Enter') {
      await link.focus();
      await page.keyboard.press('Enter');
    } else {
      const box = (await link.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {button: press});
    }

    return readPresses(page);
  }

  for(const press of ['left', 'middle', 'Enter'] as const) {
    test(`a closed spoiler takes a press on the link under it: ${press}`, async({page}) => {
      const type = press === 'middle' ? 'auxclick' : 'click', button = press === 'middle' ? 1 : 0;
      expect(await pressLink(page, press)).toEqual([{type, button, followed: false}]);
      await expect(page.locator(COVER)).toHaveCount(0);

      expect(await pressLink(page, press)).toEqual([{type, button, followed: true}]);
    });
  }

  test('a closed spoiler leaves the right button to its menu', async({page}) => {
    expect(await pressLink(page, 'right')).toEqual([{type: 'auxclick', button: 2, followed: true}]);
    await expect(page.locator(COVER)).toHaveCount(1);
  });
});
