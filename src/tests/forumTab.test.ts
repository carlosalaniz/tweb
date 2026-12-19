// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/workersAndSidebars';
import '@helpers/peerIdPolyfill';

// * the tab's base is not what is tested, and it pulls the whole sidebar in
vi.mock('@components/forumTab/forumTab', () => ({ForumTab: class {}}));

import findForumTabByPeerId from '@components/forumTab/findForumTabByPeerId';
import {ForumTab} from '@components/forumTab/forumTab';
import I18n from '@lib/langPack';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

describe('Forum tab navigation', () => {
  function makeForumTab(peerId: PeerId) {
    const tab = Object.create(ForumTab.prototype) as ForumTab;
    tab.peerId = peerId;
    return tab;
  }

  it('finds a same-peer ForumTab even when another tab is above it', () => {
    const peerId = 100 as PeerId;
    const existing = makeForumTab(peerId);
    const other = makeForumTab(200 as PeerId);
    const editTab = {peerId};

    expect(findForumTabByPeerId(
      [other, existing, editTab],
      peerId
    )).toBe(existing);
  });

  it('does not mistake another peer-aware tab for a ForumTab', () => {
    const peerId = 100 as PeerId;

    expect(findForumTabByPeerId([{peerId}], peerId)).toBeUndefined();
  });
});

describe('monoforum tab: the count of chats in the header', () => {
  const parentPeerId = (1000 as ChatId).toPeerId(true);

  test('follows every change of the count', async() => {
    stubBrowserGlobals();
    // * the plural forms need the language's rules, which nothing here sets
    I18n.strings.set('ChannelDirectMessages.ThreadsCount', {_: 'langPackString', key: 'ChannelDirectMessages.ThreadsCount', value: '%d Chats'});
    const {MonoforumTab} = await import('@components/forumTab/monoforumTab');

    const counts = [5, 4, 3];
    const tab = Object.create(MonoforumTab.prototype);
    tab.peerId = parentPeerId;
    tab.managers = {monoforumDialogsStorage: {getDialogs: () => Promise.resolve({count: counts.shift()})}};

    const subtitle = document.createElement('div');
    subtitle.append(tab.dialogsCountI18nEl = document.createElement('span'));

    for(const expected of ['5', '4', '3']) {
      await tab.updateDialogsCount();
      expect(subtitle.childElementCount).toBe(1);
      expect(subtitle.textContent).toContain(expected);
    }
  }, 60e3);
});
