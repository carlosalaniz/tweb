// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/langPackKeys';
import '@helpers/peerIdPolyfill';
import type * as StarGiftOffer from '@components/chat/bubbles/starGiftOffer';
import type * as ForgotPassword from '@components/sidebarLeft/tabs/2fa/forgotPasswordLink';
import type {ChatInvite} from '@components/sidebarRight/tabs/chatInviteLinkShared';
import type * as InviteLinks from '@components/sidebarRight/tabs/chatInviteLinkShared';
import type * as StickersContextMenu from '@helpers/dom/createStickersContextMenu';
import type {AccountPassword, MessageAction} from '@layer';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import rootScope from '@lib/rootScope';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {openContextMenu} from '@/tests/helpers/contextMenuCapture';
import {restoreDeviceClock, SERVER_NOW, skewDeviceClock} from '@/tests/helpers/serverClock';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@helpers/dom/createContextMenu', () => import('@/tests/helpers/contextMenuCapture'));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/popups/stickers', () => ({default: vi.fn()}));
vi.mock('@components/popups/newMedia', () => ({default: vi.fn()}));
vi.mock('@components/chat/input', () => ({default: class {}}));
vi.mock('@components/emoticonsDropdown/tabs/emoji', () => ({getEmojiFromElement: vi.fn()}));

let createStickersContextMenu: typeof StickersContextMenu.default;
let showStarGiftOfferButtons: typeof StarGiftOffer.showStarGiftOfferButtons;
let isActiveInvite: typeof InviteLinks.isActiveInvite;
let ForgotPasswordLink: typeof ForgotPassword.ForgotPasswordLink;

beforeAll(async() => {
  stubBrowserGlobals();
  [
    {default: createStickersContextMenu},
    {showStarGiftOfferButtons},
    {isActiveInvite},
    {ForgotPasswordLink}
  ] = await Promise.all([
    import('@helpers/dom/createStickersContextMenu'),
    import('@components/chat/bubbles/starGiftOffer'),
    import('@components/sidebarRight/tabs/chatInviteLinkShared'),
    import('@components/sidebarLeft/tabs/2fa/forgotPasswordLink')
  ]);
}, 60_000);

afterEach(restoreDeviceClock);

describe('emoji status expiry on the server\'s clock', () => {
  test('an emoji status set for an hour ends an hour from now by the server\'s clock, with the device\'s an hour ahead', async() => {
    skewDeviceClock(HOUR);
    const updateEmojiStatus = vi.fn(() => Promise.resolve());
    rootScope.managers = {
      appDocsManager: {getDoc: async(id: string) => ({_: 'document', id})},
      appUsersManager: {updateEmojiStatus}
    } as any;

    createStickersContextMenu({listenTo: document.createElement('div'), isEmojis: true, canHaveEmojiTimer: true});
    const emoji = document.createElement('span');
    emoji.classList.add('custom-emoji');
    emoji.dataset.docId = '5';
    const buttons = await openContextMenu(emoji);
    buttons.find((button) => button.text === 'SetEmojiStatusUntil1Hour')!.onClick();

    expect(updateEmojiStatus).toHaveBeenCalledWith({_: 'emojiStatus', document_id: '5', until: SERVER_NOW + HOUR});
  });
});

describe('an offer to buy a gift', () => {
  const offer = (expires_at: number) => ({
    _: 'messageActionStarGiftPurchaseOffer',
    pFlags: {},
    expires_at
  } as MessageAction.messageActionStarGiftPurchaseOffer);

  test('can be answered until the server\'s clock reaches its end, with the device\'s an hour ahead', () => {
    skewDeviceClock(HOUR);
    expect(showStarGiftOfferButtons(offer(SERVER_NOW + HOUR / 2))).toBe(true);
  });

  test('cannot once the server\'s clock is past it, with the device\'s an hour behind', () => {
    skewDeviceClock(-HOUR);
    expect(showStarGiftOfferButtons(offer(SERVER_NOW - HOUR / 2))).toBe(false);
  });
});

describe('an invite link with an expiry', () => {
  const invite = (expire_date: number): ChatInvite => ({
    _: 'chatInviteExported',
    pFlags: {},
    link: 'https://t.me/+abc',
    admin_id: 1,
    date: SERVER_NOW - HOUR,
    expire_date
  });

  test('still works while the server\'s clock has not reached it, with the device\'s an hour ahead', () => {
    skewDeviceClock(HOUR);
    expect(isActiveInvite(invite(SERVER_NOW + HOUR / 2))).toBe(true);
  });

  test('has expired once the server\'s clock is past it, with the device\'s an hour behind', () => {
    skewDeviceClock(-HOUR);
    expect(isActiveInvite(invite(SERVER_NOW - HOUR / 2))).toBe(false);
  });
});

describe('a requested password reset', () => {
  function shownText(pending_reset_date: number) {
    const link = new ForgotPasswordLink({
      state: {_: 'account.password', pFlags: {has_password: true}, pending_reset_date} as AccountPassword,
      managers: {} as any,
      tab: {} as any,
      allowReset: true,
      forEmail: false
    });
    return (link.container.firstElementChild as HTMLElement).dataset.key;
  }

  test('is pending while the server\'s clock has not reached its date, with the device\'s an hour ahead', () => {
    skewDeviceClock(HOUR);
    expect(shownText(SERVER_NOW + HOUR / 2)).toBe('ResetPassword.RequestPending');
  });

  test('is offered once the server\'s clock is past its date, with the device\'s an hour behind', () => {
    skewDeviceClock(-HOUR);
    expect(shownText(SERVER_NOW - HOUR / 2)).toBe('ResetPassword.Action');
  });
});
