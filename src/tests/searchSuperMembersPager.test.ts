// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appSearchSuperUi';
import {describe, it, expect, vi} from 'vitest';
import noop from '@helpers/noop';
import '@helpers/peerIdPolyfill';

const stub = vi.hoisted(() => () => ({default: {}}));
vi.mock('@components/searchGroup', () => ({}));
vi.mock('@components/lazyLoadQueue', stub);
vi.mock('@components/searchWebPageRow', () => ({}));
vi.mock('@components/wrappers/webPageDescription', stub);
vi.mock('@components/wrappers/webPageTitle', stub);
vi.mock('@components/wrappers/sentTime', stub);
vi.mock('@lib/richTextProcessor/wrapRichText', stub);
vi.mock('@lib/apiManagerProxy', stub);
vi.mock('@lib/rootScope', stub);
vi.mock('@lib/langPack', () => ({default: {}, i18n: noop, join: noop}));

import AppSearchSuper from '@components/appSearchSuper';

const CHAT_ID = 777;
const PAGE = 200;

async function loadTwoPages(options: {renderedRows: number, offsetBefore: number}) {
  const itemsTab = document.createElement('div');
  const list = document.createElement('ul');
  for(let i = 0; i < options.renderedRows; ++i) list.append(document.createElement('li'));
  itemsTab.append(list);

  const getChannelParticipants = vi.fn();
  const participants = Array.from({length: PAGE}, (_, i) => ({_: 'channelParticipant', user_id: i + 1}));
  const self: any = {
    managers: {
      appChatsManager: {isChannel: async() => true},
      appProfileManager: {
        getChannelParticipants: getChannelParticipants.mockResolvedValue({count: 1000, participants})
      }
    },
    searchContext: {peerId: CHAT_ID.toPeerId(true)},
    middleware: {get: () => {
      let calls = 0;
      return () => ++calls === 1;
    }},
    membersList: {},
    loadMutex: Promise.resolve(),
    nextRates: {members: options.offsetBefore},
    loaded: {},
    counters: {},
    setCounter: noop
  };

  const proto = AppSearchSuper.prototype as any;
  await proto.loadMembers.call(self, {mediaTab: {type: 'members', itemsTab}});
  await proto.loadMembers.call(self, {mediaTab: {type: 'members', itemsTab}});
  return getChannelParticipants.mock.calls.map(([{offset}]) => offset);
}

describe('a channel members tab pages by what the server returned', () => {
  it('the next page starts after the participants already received, not after the rows drawn', async() => {
    const offsets = await loadTwoPages({renderedRows: 198, offsetBefore: 50});
    expect(offsets).toEqual([50, 50 + PAGE]);
  });
});
