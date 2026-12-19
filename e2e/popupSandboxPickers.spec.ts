import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {openStory, popupSettled, preparePopupSandbox} from './popupSandbox.helpers';

declare global {
  interface Window {
    pickerOldRows: HTMLElement[];
    releasePickerSearch: () => void;
  }
}

test.describe('forward recipients', () => {
  type Keys = {alice: string, bob: string, forum: string, topic: string};

  const LIST = '.popup-forward .selector.active';
  const row = (page: Page, key: string) => page.locator(`${LIST} .row[data-peer-id="${key}"]`);
  const chips = (page: Page) => page.locator(`${LIST} .selector-user`).evaluateAll((chips) => {
    return chips.map((chip) => (chip as HTMLElement).dataset.key);
  });

  async function openForwardPopup(page: Page): Promise<Keys> {
    await preparePopupSandbox(page, false);
    const keys = await page.evaluate(async() => {
      const [{CONTACT_PEER_ID, PREMIUM_PEER_ID, MEGAGROUP_PEER_ID, megagroupChat, dialogs}, {seedMirror}, {getMockManagers}] = await Promise.all([
        window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
        window.e2eImport('/src/components/popupSandbox/bootstrapState.ts'),
        window.e2eImport('/src/components/popupSandbox/environment.ts')
      ]);
      seedMirror('peers', '' + MEGAGROUP_PEER_ID, {...megagroupChat, pFlags: {...megagroupChat.pFlags, forum: true}});
      const topic = {_: 'forumTopic', pFlags: {}, id: 2 ** 32 + 5, title: 'Plans', icon_color: 0x6FB9F0, index_0: 1};
      getMockManagers().override({
        dialogsStorage: {
          getDialogs: ({filterId, query}: {filterId?: number, query?: string} = {}) => ({
            dialogs: filterId === MEGAGROUP_PEER_ID ? [topic] : query ? [] : dialogs.slice(),
            isEnd: true
          }),
          getForumTopic: () => topic
        },
        appMessagesManager: {forwardMessages: (): void => undefined}
      });
      return {
        alice: '' + CONTACT_PEER_ID,
        bob: '' + PREMIUM_PEER_ID,
        forum: '' + MEGAGROUP_PEER_ID,
        topic: MEGAGROUP_PEER_ID + '_' + topic.id
      };
    });
    expect(await openStory(page, 'forward')).toBeNull();
    await expect(row(page, keys.alice)).toBeVisible();
    await page.locator('.popup-forward .popup-forward-multiselect').click();
    return keys;
  }

  async function openTopics(page: Page, keys: Keys) {
    await row(page, keys.forum).click();
    await expect(row(page, keys.topic)).toBeVisible();
  }

  async function send(page: Page) {
    await page.locator('.popup-forward .simple-message-input-confirm').click();
    await expect(page.locator('.popup-forward')).toHaveCount(0);
    return page.evaluate(() => window.popupSandbox.calls()
    .filter((call) => call.manager === 'appMessagesManager' && call.method === 'forwardMessages')
    .map((call) => {
      const {peerId, threadId} = call.args[0] as {peerId: number, threadId?: number};
      return threadId ? peerId + '_' + threadId : '' + peerId;
    }));
  }

  test('a chat unticked after a forum\'s topics were looked into is not forwarded to', async({page}) => {
    const keys = await openForwardPopup(page);
    await row(page, keys.alice).click();
    await row(page, keys.bob).click();
    await openTopics(page, keys);
    await page.locator('.popup-forward .popup-close').click();
    await expect(row(page, keys.forum)).toBeVisible();
    await row(page, keys.alice).click();

    await expect.poll(() => chips(page)).toEqual([keys.bob]);
    expect(await send(page)).toEqual([keys.bob]);
  });

  test('a chat unticked by its chip among a forum\'s topics is not forwarded to', async({page}) => {
    const keys = await openForwardPopup(page);
    await row(page, keys.alice).click();
    await openTopics(page, keys);
    await row(page, keys.topic).click();
    await page.locator(`${LIST} .selector-user[data-key="${keys.alice}"]`).click();

    await expect.poll(() => chips(page)).toEqual([keys.topic]);
    expect(await send(page)).toEqual([keys.topic]);
  });

  test('a chat ticked before a forum\'s topic is forwarded to once', async({page}) => {
    const keys = await openForwardPopup(page);
    await row(page, keys.alice).click();
    await openTopics(page, keys);
    await row(page, keys.topic).click();

    await expect.poll(() => chips(page)).toEqual([keys.alice, keys.topic]);
    expect(await send(page)).toEqual([keys.alice, keys.topic]);
  });
});

test.describe('picker search', () => {
  test('a picker\'s rows keep their layout while a search is on its way', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'forward')).toBeNull();

    const rowsSelector = '.popup-forward .selector-list-section-content .chatlist a.row';
    await expect.poll(() => page.locator(`${rowsSelector} .row-media`).count()).toBeGreaterThan(1);

    await page.evaluate(async(rowsSelector) => {
      window.pickerOldRows = [...document.querySelectorAll<HTMLElement>(rowsSelector)];
      const path = '/src/components/popupSandbox/environment.ts';
      const {getMockManagers} = await window.e2eImport(path);
      let release: () => void;
      const held = new Promise<void>((resolve) => release = resolve);
      window.releasePickerSearch = release;
      getMockManagers().override({dialogsStorage: {
        getDialogs: () => held.then(() => ({dialogs: [] as any[], count: 0, isEnd: true}))
      }});
    }, rowsSelector);

    await page.locator('.popup-forward .input-search input').fill('zz');
    await expect.poll(() => page.evaluate(() => window.popupSandbox.calls().some((call) => (
      call.manager === 'dialogsStorage' && call.method === 'getDialogs' && (call.args[0] as {query?: string})?.query === 'zz'
    )))).toBe(true);
    await page.waitForTimeout(100);

    const shown = () => page.evaluate(() => {
      const rows = window.pickerOldRows.filter((row) => row.isConnected);
      return {
        connected: rows.length,
        intact: rows.filter((row) => row.querySelector(':scope > .row-media')).length
      };
    });
    const whileWaiting = await shown();
    expect(whileWaiting.connected).toBeGreaterThan(1);
    expect(whileWaiting.intact).toBe(whileWaiting.connected);

    await page.evaluate(() => window.releasePickerSearch());
    await expect.poll(async() => (await shown()).connected).toBe(0);
  });

  test('a picker\'s search leaves no gap where the top peers were', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'forward')).toBeNull();
    await expect(page.locator('.popup-forward-top-peers .chatlist-chat').first()).toBeVisible();

    await page.locator('.popup-forward .input-search input').fill('a');
    await expect.poll(() => page.evaluate(() => {
      const selector = document.querySelector('.popup-forward .selector.active');
      const search = selector.querySelector('.selector-search-section-container').getBoundingClientRect();
      const list = selector.querySelector('.selector-list-section-container').getBoundingClientRect();
      return Math.round(list.top - search.bottom);
    })).toBe(0);
  });
});

test.describe('delete megagroup messages', () => {
  const POPUP = '.popup-delete-megagroup-messages';

  for(const direction of ['ltr', 'rtl'] as const) {
    for(const height of [720, 420]) {
      test(`moderation options are not clipped (${direction}, ${height}px)`, async({page}) => {
        await page.setViewportSize({width: 800, height});
        await preparePopupSandbox(page, false, {a11y: true});
        await page.evaluate((dir) => window.popupSandbox.setDirection(dir), direction);
        expect(await openStory(page, 'deleteMegagroupMessages')).toBeNull();
        await popupSettled(page, POPUP);

        const popup = page.locator(POPUP);
        const permissions = popup.locator(`${POPUP}-permissions`);
        expect((await permissions.boundingBox()).height).toBe(0);
        const ban = popup.locator('.row').filter({hasText: /^Ban Alice$/});
        await ban.click();
        const toggle = popup.locator(`${POPUP}-expand-row`);
        await toggle.scrollIntoViewIfNeeded();
        const toggleBox = await toggle.boundingBox();
        const scrollBox = await popup.locator('.popup-scrollable').boundingBox();
        const buttonsBox = await popup.locator('.popup-buttons').boundingBox();
        expect(toggleBox.y).toBeGreaterThanOrEqual(scrollBox.y);
        expect(toggleBox.y + toggleBox.height).toBeLessThanOrEqual(scrollBox.y + scrollBox.height);
        expect(scrollBox.y + scrollBox.height).toBeLessThanOrEqual(buttonsBox.y);

        await toggle.click();
        await popupSettled(page, POPUP);
        expect((await permissions.boundingBox()).height).toBeGreaterThan(0);
        await toggle.scrollIntoViewIfNeeded();
        await toggle.click();
        await popupSettled(page, POPUP);
        expect((await permissions.boundingBox()).height).toBe(0);
        await page.keyboard.press('Escape');
        await expect(popup).toHaveCount(0);
      });
    }
  }
});
