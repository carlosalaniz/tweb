import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {openStarsReceipt, openStory, preparePopupSandbox, trackBrowserErrors} from './popupSandbox.helpers';

test.describe('star reaction privacy and send-as', () => {
  type Remembered = 'byName' | 'anonymous' | 'channel';
  type Mine = 'anonymous' | 'byName' | 'none';

  async function openPopup(page: Page, mine: Mine, remembered: Remembered) {
    await preparePopupSandbox(page, true);
    await page.evaluate(async({mine, remembered}) => {
      const [{getMockManagers}, fixtures] = await Promise.all([
        window.e2eImport('/src/components/popupSandbox/environment.ts'),
        window.e2eImport('/src/components/popupSandbox/fixtures.ts')
      ]);
      const {SELF_USER_ID, CHANNEL_PEER_ID, chatStub, makeMessage} = fixtures;
      const channelId = CHANNEL_PEER_ID.toChatId();
      const sent: PeerId[] = (window as any).sentAs = [];
      chatStub.sendReaction = (options: {sendAsPeerId: PeerId}) => {
        sent.push(options.sendAsPeerId);
        return Promise.resolve();
      };

      const self = {_: 'peerUser', user_id: SELF_USER_ID};
      const reactors = mine === 'none' ? [] : [{
        _: 'messageReactor',
        pFlags: {my: true, anonymous: mine === 'anonymous' || undefined},
        peer_id: self,
        count: 5
      }];
      getMockManagers().override({
        appMessagesManager: {
          getMessageByPeer: (peerId: PeerId, mid: number) => makeMessage({
            peerId,
            mid,
            reactions: {_: 'messageReactions', pFlags: {}, results: [], top_reactors: reactors}
          })
        },
        appReactionsManager: {
          getPaidReactionPrivacy: () => remembered === 'byName' ? {_: 'paidReactionPrivacyDefault'} :
            remembered === 'anonymous' ? {_: 'paidReactionPrivacyAnonymous'} :
              {_: 'paidReactionPrivacyPeer', peer: {_: 'inputPeerChannel', channel_id: channelId, access_hash: '0'}},
          togglePaidReactionPrivacy: (): void => undefined
        },
        appPeersManager: {isChannel: () => true, isMonoforum: () => false},
        appChatsManager: {
          getSendAs: () => [{_: 'sendAsPeer', pFlags: {}, peer: {_: 'peerChannel', channel_id: channelId}}]
        }
      });
    }, {mine, remembered});

    expect(await openStory(page, 'starReaction')).toBeNull();
    const popup = page.locator('.popup').filter({hasText: 'Show me in Top Senders'});
    await expect(popup).toBeVisible();
    return popup;
  }

  const getToggles = (page: Page) => page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    return getMockManagers().calls
    .filter((call: {method: string}) => call.method === 'togglePaidReactionPrivacy')
    .length;
  });

  async function send(page: Page, popup: ReturnType<Page['locator']>) {
    await popup.getByRole('button', {name: /^Send \d/}).click();
    await expect.poll(() => page.evaluate(() => (window as any).sentAs.length)).toBe(1);
    return page.evaluate(() => (window as any).sentAs[0] as PeerId);
  }

  const getAnonymous = (page: Page) => page.evaluate(async() => {
    const {SEND_PAID_REACTION_ANONYMOUS_PEER_ID} = await window.e2eImport('/src/lib/appManagers/constants.ts');
    return SEND_PAID_REACTION_ANONYMOUS_PEER_ID;
  });

  for(const remembered of ['byName', 'channel'] as const) {
    test(`a post the user reacted to anonymously stays anonymous, whatever the account remembers (${remembered})`, async({page}) => {
      const popup = await openPopup(page, 'anonymous', remembered);
      await expect(popup.getByRole('checkbox')).not.toBeChecked();
      await expect(popup.locator('.new-message-send-as-avatar').first()).toBeAttached();
      expect(await getToggles(page)).toBe(0);

      expect(await send(page, popup)).toBe(await getAnonymous(page));
      expect(await getToggles(page)).toBe(0);
    });
  }

  test('a post the user has not reacted to goes as the channel the account remembers, and the user is one to choose', async({page}) => {
    const popup = await openPopup(page, 'none', 'channel');
    await expect(popup.getByRole('checkbox')).toBeChecked();
    await expect(popup.locator('.new-message-send-as-avatar').first()).toBeAttached();

    await popup.locator('.popup-stars-send-as').click();
    const menu = page.locator('.new-message-send-as-menu');
    const senders = menu.locator('.btn-menu-item:not(.btn-menu-item-header)');
    await expect(senders).toHaveCount(2);
    await expect(senders.filter({hasText: 'Sandbox Channel'})).toHaveCount(1);
    await expect(senders.filter({hasNotText: 'Channel'})).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    const sentAs = await send(page, popup);
    const channelPeerId = await page.evaluate(async() => {
      const {CHANNEL_PEER_ID} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
      return CHANNEL_PEER_ID;
    });
    expect(sentAs).toBe(channelPeerId);
  });
});

test.describe('Stars subscriptions', () => {
  test('subscription receipts show product, actual billing period and cancellation state', async({page}) => {
    const {pageErrors} = trackBrowserErrors(page);
    await preparePopupSandbox(page, true);
    for(const [id, state] of [
      ['minute', 'Renews'], ['five-minutes', 'Renews'], ['cancelled', 'Expires'],
      ['expired', 'Expired'], ['bot-cancelled', 'Canceled by the bot'],
      ['business-cancelled', 'Canceled by the business'], ['missing-balance', 'Insufficient Stars']
    ]) {
      const popup = await openStarsReceipt(page, `transaction/subscription-${id}`);
      await expect(popup.locator('[data-popup-title]')).toHaveText(`Subscription product ${id}`);
      await expect(popup.locator('.popup-stars-pay-avatar .popup-stars-pay-item')).toHaveCount(1);
      await expect(popup.locator('table')).toContainText(state);
      if(id === 'minute' || id === 'five-minutes') {
        await expect(popup.locator('.popup-stars-intro > [class*="_subtitle_"]')).toContainText(id === 'minute' ? '1 minute' : '5 minutes');
        await expect(popup.locator('.popup-stars-intro > [class*="_subtitle_"]')).not.toContainText('month');
      }
      if(id.includes('cancelled') || id === 'expired') await expect(popup.locator('table')).not.toContainText('Renews');
      if(id === 'bot-cancelled' || id === 'business-cancelled') {
        await expect(popup.locator('.popup-footer button').filter({hasText: /^OK$/})).toBeVisible();
        await expect(popup.locator('.popup-footer')).not.toContainText('Cancel Subscription');
      }
      if(id === 'missing-balance') await expect(popup.locator('.popup-stars-pay-tos2')).toContainText('not have enough Stars');
      await page.evaluate(() => window.popupSandbox.closePopups());
      await expect(popup).toHaveCount(0);
    }
    expect(pageErrors).toEqual([]);
  });

  test('subscription history rows show invoice names, billing periods and terminal statuses', async({page}) => {
    await preparePopupSandbox(page, true);
    expect(await openStory(page, 'transaction/subscription-list')).toBeNull();
    const section = page.locator('.popup-stars-subscriptions-section');
    await expect(section).toContainText('Subscription product minute');
    await expect(section).toContainText('per 1 minute');
    await expect(section).toContainText('per 5 minutes');
    await expect(section).toContainText('Canceled by the bot');
    await expect(section).toContainText('Canceled by the business');
    await expect(section).toContainText('Insufficient Stars');
    await expect(section).toContainText('expired on');
    const media = section.locator('.row-media');
    await expect(media).toHaveCount(9);
    const oversized = await media.evaluateAll((elements) => elements.map((element) => ({
      container: element.getBoundingClientRect().width,
      image: element.firstElementChild?.getBoundingClientRect().width || 0
    })).filter(({container, image}) => image > container + 1));
    expect(oversized).toEqual([]);
  });

  test('already-paid bot and channel subscriptions restore through the existing manager', async({page}) => {
    await preparePopupSandbox(page, true);
    await page.evaluate(() => {
      (window as any).appImManager.setInnerPeer = (params: unknown) => (window as any).restoredSubscriptionPeer = params;
    });
    for(const kind of ['bot', 'channel']) {
      const popup = await openStarsReceipt(page, `transaction/subscription-restore-${kind}`);
      await expect(popup.locator('.popup-stars-pay-tos2')).toContainText('already paid');
      await popup.getByRole('button', {name: kind === 'bot' ? 'RESUME SUBSCRIPTION' : 'SUBSCRIBE TO CHANNEL', exact: true}).click();
      await expect.poll(() => page.evaluate(() => {
        return window.popupSandbox.calls()
        .filter((call) => call.manager === 'appPaymentsManager' && call.method === 'fulfillStarsSubscription')
        .map((call) => call.args[0]);
      })).toContain(`sandbox-subscription-restore-${kind}`);
      await expect(popup).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => (window as any).restoredSubscriptionPeer?.peerId)).toBe(kind === 'bot' ? 777004 : -888002);
    }
  });

  test('mobile subscription statuses and product names stay within the popup', async({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'transaction/subscription-list')).toBeNull();
    const section = page.locator('.popup-stars-subscriptions-section');
    const rows = section.locator('.transaction-row');
    await expect(rows).toHaveCount(9);
    await expect(section).toContainText('Canceled by the business');
    const overflow = await rows.evaluateAll((elements) => elements.map((element) => ({
      right: element.getBoundingClientRect().right,
      scroll: element.scrollWidth,
      width: element.clientWidth
    })).filter((row) => row.right > window.innerWidth || row.scroll > row.width + 1));
    expect(overflow).toEqual([]);
  });
});

test.describe('Stars top-up', () => {
  async function hideOneKeepOne(page: Page, purchaseBlocked: boolean) {
    await preparePopupSandbox(page);
    await page.evaluate((purchaseBlocked) => {
      const cancels = (window as any).topupCancels = [] as string[];
      Promise.all([
        window.e2eImport('/src/components/popups/stars.tsx'),
        window.e2eImport('/src/components/popupSandbox/mockManagers.ts')
      ]).then(([{default: showStarsPopup}, {mockAppConfig}]) => {
        mockAppConfig.stars_purchase_blocked = purchaseBlocked;
        showStarsPopup({itemPrice: 500, onCancel: () => cancels.push('hidden')}).hide();
        showStarsPopup({itemPrice: 500, onCancel: () => cancels.push('kept')});
      });
    }, purchaseBlocked);
  }

  test('a Stars top-up hidden while it loads never opens', async({page}) => {
    await hideOneKeepOne(page, false);

    await expect(page.locator('.popup-stars.active')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => (window as any).topupCancels)).toEqual(['hidden']);
    await expect(page.locator('.popup-stars')).toHaveCount(1);
  });

  test('a Stars top-up hidden while it loads does not say that Stars cannot be bought', async({page}) => {
    await hideOneKeepOne(page, true);

    await expect.poll(() => page.evaluate(() => (window as any).topupCancels.slice().sort())).toEqual(['hidden', 'kept']);
    await expect(page.locator('.popup-confirmation').filter({hasText: 'Not Available'})).toHaveCount(1);
  });

  for(const hidden of [false, true]) {
    test(`a Stars top-up whose packages cannot be loaded ${hidden ? 'once taken back says nothing' : 'says so'}, and is cancelled`, async({page}) => {
      await preparePopupSandbox(page);
      const heard = page.waitForEvent('console', (message) => message.text().includes('stars popup'));
      await page.evaluate((hidden) => {
        const cancels = (window as any).topupCancels = [] as string[];
        Promise.all([
          window.e2eImport('/src/components/popups/stars.tsx'),
          window.e2eImport('/src/components/popupSandbox/environment.ts')
        ]).then(([{default: showStarsPopup}, {getMockManagers}]) => {
          getMockManagers().override({appPaymentsManager: {getStarsTopupOptions: () => Promise.reject({type: 'STARS_TOPUP_FAILED'})}});
          const topup = showStarsPopup({itemPrice: 500, onCancel: () => cancels.push('cancelled')});
          if(hidden) topup.hide();
        });
      }, hidden);

      await heard;
      expect(await page.locator('.toast.is-visible').count()).toBe(hidden ? 0 : 1);
      expect(await page.evaluate(() => (window as any).topupCancels)).toEqual(['cancelled']);
      await expect(page.locator('.popup-stars')).toHaveCount(0);
    });
  }

  const CASES = [
    ['Escape', 'on its way'],
    ['caller', 'on its way'],
    ['caller', 'refused on its way'],
    ['caller', 'put on the page'],
    ['its Gift Stars button', 'put on the page']
  ] as const;
  for(const [closeBy, when] of CASES) {
    test(`a Stars package picked in a window closed meanwhile (${closeBy}, its checkout ${when}) opens no checkout`, async({page}) => {
      await preparePopupSandbox(page);
      const byButton = closeBy === 'its Gift Stars button';
      const openTopup = () => page.evaluate((byButton) => {
        window.e2eImport('/src/components/popups/stars.tsx').then(({default: showStarsPopup}) => {
          (window as any).topup = showStarsPopup({itemPrice: byButton ? undefined : 500, onTopup: () => {}});
        });
      }, byButton);
      await page.evaluate(() => {
        Promise.all([
          window.e2eImport('/src/components/popupSandbox/environment.ts'),
          window.e2eImport('/src/components/popupSandbox/fixtures.ts')
        ]).then(([{getMockManagers}, {starsPaymentForm}]) => {
          getMockManagers().override({appPaymentsManager: {getPaymentForm: () => (window as any).answerForm ?
            starsPaymentForm :
            new Promise((resolve, reject) => {
              (window as any).answerForm = () => resolve(starsPaymentForm);
              (window as any).refuseForm = () => reject({type: 'STARS_INVOICE_INVALID'});
            })}});
        });
      });

      const firstPackage = page.locator('.popup-stars.active .popup-stars-option').first();
      await openTopup();
      await firstPackage.click();
      await expect.poll(() => page.evaluate(() => typeof (window as any).answerForm)).toBe('function');
      if(closeBy === 'Escape') {
        await page.keyboard.press('Escape');
        await expect(page.locator('.popup-stars.active')).toHaveCount(0);
        await page.evaluate(() => (window as any).answerForm());
      } else if(when !== 'put on the page') {
        const refused = when === 'refused on its way';
        const heard = refused && page.waitForEvent('console', (message) => message.text().includes('stars error'));
        await page.evaluate((refused) => {
          (window as any).topup.hide();
          (window as any)[refused ? 'refuseForm' : 'answerForm']();
        }, refused);
        if(heard) {
          await heard;
          expect(await page.locator('.toast.is-visible').count()).toBe(0);
        }
      } else {
        await page.evaluate((byButton) => new Promise<void>((resolve) => {
          const observer = new MutationObserver(() => {
            if(!document.querySelector('.popup-stars-pay')) return;
            observer.disconnect();
            if(byButton) {
              Array.from(document.querySelectorAll<HTMLElement>('.popup-stars.active button'))
              .find((button) => button.textContent.includes('Gift Stars'))!.click();
            } else {
              document.querySelectorAll<HTMLElement>('.popup-stars.active .popup-stars-option')[1].click();
              (window as any).topup.hide();
            }
            resolve();
          });
          observer.observe(document.body, {childList: true, subtree: true});
          (window as any).answerForm();
        }), byButton);
        expect(await page.evaluate(() => window.popupSandbox.calls().filter(({manager, method}) => (
          manager === 'appPaymentsManager' && method === 'getPaymentForm'
        )).length)).toBe(1);
        if(byButton) {
          await expect(page.locator('.popup-stars-pay')).toHaveCount(0);
          await page.keyboard.press('Escape');
          await expect(page.locator('.popup.active')).toHaveCount(0);
        }
      }

      await openTopup();
      await firstPackage.click();
      await expect(page.locator('.popup-stars-pay.active')).toHaveCount(1);
      await expect(page.locator('.popup-stars-pay')).toHaveCount(1);
    });
  }
});
