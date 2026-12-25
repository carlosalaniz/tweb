// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {URL as NodeURL} from 'node:url';
import {createRoot} from 'solid-js';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {checkLink} from 'widget-sandbox/shared/sdk-policy';
import {splitWidgetEmoji} from '@lib/widgetSandbox/emoji';
import {measureContentSafeArea, NO_CONTENT_SAFE_AREA} from '@lib/widgetSandbox/safeArea';
import {
  forgetWidgetHeights,
  getRememberedWidgetHeight,
  getStoredWidgetHeights,
  getWidgetFixedHeight,
  getWidgetHeightAtLeast,
  getWidgetKey,
  onWidgetHeightRemembered,
  rememberWidgetHeight,
  restoreWidgetHeights,
  WIDGET_MAX_HEIGHT,
  WIDGET_MIN_HEIGHT
} from '@lib/widgetSandbox/sizing';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {makeDeletingMessagesManager} from '@/tests/helpers/deletingMessagesManager';
import {makeWidgetMedia} from '@/tests/helpers/widgetFixtures';

const FIXTURE_MS = 30;
const benchState = vi.hoisted(() => ({
  events: [] as string[],
  prepareBlocksMs: 0
}));

vi.mock('@lib/widgetSandbox/messageWidget', () => ({getWidgetData: () => ({chatData: null as string | null, publicData: null as string | null})}));
vi.mock('@lib/widgetSandbox/fixtures', () => ({
  loadWidgetFixture: async(name: string) => {
    await new Promise((resolve) => setTimeout(resolve, FIXTURE_MS));
    benchState.events.push('loaded ' + name);
    return `<p>${name}</p>`;
  }
}));
vi.mock('@lib/widgetSandbox/runtime', () => ({
  applyWidgetEngineOptions: async() => {},
  startWidgetEnginesCold: async() => {},
  resolveWidgetTransport: (choice: string) => choice,
  loadWidgetRuntime: async() => ({
    prepare: async(): Promise<void> => {
      await null;
      const end = performance.now() + benchState.prepareBlocksMs;
      while(performance.now() < end);
    },
    createHost: (_container: HTMLElement, html: string, options: {onResize: (height: number) => void, onLoaded: () => void}) => {
      benchState.events.push('started ' + html);
      setTimeout(() => {
        options.onResize(100);
        options.onLoaded();
      }, 0);
      return {destroy() {}};
    }
  })
}));

import {createMockWidget, setMockWidgetShared} from '@lib/widgetSandbox/mockBot';
import {listBenchModes, runWidgetBench} from '@lib/widgetSandbox/bench';

describe('a widget\'s emoji', () => {
  it('splits a text into its plain parts and the emoji the client draws', () => {
    const runs = splitWidgetEmoji('a😀b')!;
    expect(runs).toHaveLength(3);
    expect(runs[0]).toBe('a');
    expect(runs[1]).toMatchObject({emoji: '😀'});
    expect(runs[2]).toBe('b');
    expect(splitWidgetEmoji('plain text')).toBeUndefined();
  });

  it('stops looking once the text has more emoji than the renderer takes', () => {
    expect(splitWidgetEmoji('😀'.repeat(4), 4)).toHaveLength(4);
    expect(splitWidgetEmoji('😀'.repeat(5), 4)).toBeUndefined();
    expect(splitWidgetEmoji('©'.repeat(32768), 1024)).toBeUndefined();
  });
});

describe('widget link policy', () => {
  const browserHref = (url: string) => {
    try {
      return new NodeURL(url).href;
    } catch{
      return null;
    }
  };

  it('puts a Unicode host in its xn-- form and percent-encodes the rest', () => {
    expect(checkLink('openLink', 'https://пример.испытание/путь?q=1')).toBe('https://xn--e1afmkfd.xn--80akhbyknj4f/%D0%BF%D1%83%D1%82%D1%8C?q=1');
    expect(checkLink('openLink', 'https://Bücher.example/')).toBe('https://xn--bcher-kva.example/');
    expect(checkLink('openLink', 'https://xn--e1afmkfd.xn--80akhbyknj4f/')).toBe('https://xn--e1afmkfd.xn--80akhbyknj4f/');
  });

  it('refuses a Unicode label that would pass for an ASCII one, or that is not letters and digits', () => {
    expect(checkLink('openLink', 'https://Kexample.org/')).toBeNull();
    expect(checkLink('openLink', 'https://a☃.org/')).toBeNull();
    expect(checkLink('openLink', 'https://a b.org/')).toBeNull();
  });

  it('maps a Unicode host as the browser does: each code point lowercased alone, compatibility forms, the deviations kept', () => {
    for(const url of [
      'https://ΟΣ.gr/',
      'https://ΣΊΣΥΦΟΣ.gr/',
      'https://Σίσυφος.gr/',
      'https://Straße.de/',
      'https://ẞδ.de/',
      'https://\u2126δ.gr/',
      'https://ﬁnança.br/',
      'https://ＡΒΓ.gr/',
      'https://ǅδ.com/',
      'https://δϲ.gr/',
      'https://δ𝛓.gr/',
      'https://İδ.tr/'
    ]) {
      expect(checkLink('openLink', url), url).toBe(browserHref(url));
    }
    for(const [from, to] of [[0x80, 0x52f], [0x1e00, 0x1fff], [0x2100, 0x218f], [0xfb00, 0xfb4f], [0xff00, 0xffef], [0x1d400, 0x1d7ff]]) {
      for(let cp = from; cp <= to; cp++) {
        for(const url of [`https://δ${String.fromCodePoint(cp)}.gr/`, `https://${String.fromCodePoint(cp)}Σ.gr/`]) {
          const href = checkLink('openLink', url), browser = browserHref(url);
          if(href !== null && browser !== null) expect(href, url).toBe(browser);
        }
      }
    }
  });

  it('refuses what the browser maps otherwise than lowercasing does, rather than send another host', () => {
    for(const url of ['https://ᾳδ.gr/', 'https://ꭰᏸ.com/', 'https://пример\ufe0f.рф/', 'https://ｇｏｏｇｌｅ.com/']) {
      expect(browserHref(url), url).not.toBeNull();
      expect(checkLink('openLink', url), url).toBeNull();
    }
    expect(browserHref('https://\u0301δ.gr/')).toBeNull();
    expect(checkLink('openLink', 'https://\u0301δ.gr/')).toBeNull();
  });

  it('keeps the rest of the rules', () => {
    expect(checkLink('openLink', 'https://Example.ORG/Path')).toBe('https://example.org/Path');
    expect(checkLink('openLink', 'http://example.org/')).toBeNull();
    expect(checkLink('openLink', 'https://user:pw@example.org/')).toBeNull();
    expect(checkLink('openLink', 'https://t.me/telegram')).toBeNull();
    expect(checkLink('openTelegramLink', 'https://t.me/telegram')).toBe('https://t.me/telegram');
    expect(checkLink('openTelegramLink', 'https://тест.t.me/x')).toBe('https://xn--e1aybc.t.me/x');
    expect(checkLink('openLink', 'https://example.org/' + 'a'.repeat(236))).toHaveLength(256);
    expect(checkLink('openLink', 'https://example.org/' + 'a'.repeat(237))).toBeNull();
  });
});

describe('widget heights known before the widget runs', () => {
  it('keeps the bot\'s height within the bounds of every client', () => {
    expect(getWidgetFixedHeight(0)).toBeUndefined();
    expect(getWidgetFixedHeight(10)).toBe(WIDGET_MIN_HEIGHT);
    expect(getWidgetFixedHeight(320)).toBe(320);
    expect(getWidgetFixedHeight(5000)).toBe(WIDGET_MAX_HEIGHT);
  });

  it('keys a message by its account too', () => {
    expect(getWidgetKey(1, -100, 5)).not.toBe(getWidgetKey(2, -100, 5));
  });

  it('keys a message out of the chat\'s history by its store, whose ids are its own, and keeps its height off the disk', () => {
    const history = getWidgetKey(11, -100, 5), scheduled = getWidgetKey(11, -100, 5, 'scheduled');
    expect(history).toBe('11_-100_5');
    expect(scheduled).not.toBe(history);
    expect(scheduled).not.toBe(getWidgetKey(11, -100, 5, 'logs'));
    rememberWidgetHeight(history, 200, '904_16');
    rememberWidgetHeight(scheduled, 300, '904_16');
    expect(getRememberedWidgetHeight(history)).toBe(200);
    expect(getRememberedWidgetHeight(scheduled)).toBe(300);
    expect(getStoredWidgetHeights(11)).toEqual([['-100_5', 200, '904_16']]);
  });

  it('counts an auto height by the one remembered at the same layout, else as the lowest a widget is', () => {
    const key = getWidgetKey(1, -100, 1);
    expect(getWidgetHeightAtLeast(makeWidgetMedia(), key, '904_16')).toBe(WIDGET_MIN_HEIGHT);
    rememberWidgetHeight(key, 280, '904_16');
    expect(getWidgetHeightAtLeast(makeWidgetMedia(), key, '904_16')).toBe(280);
    expect(getWidgetHeightAtLeast(makeWidgetMedia(), key, '600_16')).toBe(WIDGET_MIN_HEIGHT);
    expect(getWidgetHeightAtLeast(makeWidgetMedia(), key, '904_20')).toBe(WIDGET_MIN_HEIGHT);
    expect(getRememberedWidgetHeight(key)).toBe(280);
    expect(getWidgetHeightAtLeast(makeWidgetMedia({height: 120}), key, '904_16')).toBe(120);
  });

  it('tells its listeners of every height remembered, until they stop listening', () => {
    const listener = vi.fn();
    const stop = onWidgetHeightRemembered(listener);
    rememberWidgetHeight(getWidgetKey(1, -100, 2), 100, '904_16');
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    rememberWidgetHeight(getWidgetKey(1, -100, 2), 120, '904_16');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps an account\'s heights on disk as it remembers them, the page\'s own winning over the disk\'s', () => {
    rememberWidgetHeight(getWidgetKey(7, -200, 5), 310, '904_16');
    restoreWidgetHeights(7, [['-200_5', 150, '904_16'], ['-200_6', 90, '904_16']]);
    expect(getRememberedWidgetHeight(getWidgetKey(7, -200, 5))).toBe(310);
    expect(getRememberedWidgetHeight(getWidgetKey(7, -200, 6), '904_16')).toBe(90);
    expect(getStoredWidgetHeights(7)).toEqual([['-200_6', 90, '904_16'], ['-200_5', 310, '904_16']]);
    expect(getStoredWidgetHeights(8)).toEqual([]);
  });

  it('forgets the heights of the messages that go', () => {
    rememberWidgetHeight(getWidgetKey(9, -300, 1), 100, '904_16');
    rememberWidgetHeight(getWidgetKey(9, -300, 2), 120, '904_16');
    const listener = vi.fn();
    const stop = onWidgetHeightRemembered(listener);
    forgetWidgetHeights((key) => key === getWidgetKey(9, -300, 1));
    expect(listener).toHaveBeenCalledWith(getWidgetKey(9, -300, 1));
    forgetWidgetHeights((key) => key === getWidgetKey(9, -300, 1));
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    expect(getStoredWidgetHeights(9)).toEqual([['-300_2', 120, '904_16']]);
  });
});

describe('the content safe area (widget-sandbox docs/sdk-v1.md §2.17)', () => {
  function laidOut(offsetParent: Element | null, [left, top, width, height]: number[], parent: Element = document.body) {
    const element = document.createElement('div');
    parent.append(element);
    for(const [name, value] of Object.entries({offsetParent, offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height, clientLeft: 0, clientTop: 0})) {
      Object.defineProperty(element, name, {value});
    }

    return element;
  }

  afterEach(() => {
    document.body.replaceChildren();
  });

  const bubble = () => laidOut(null, [0, 0, 480, 280]);
  const setup = (block: number[], time: number[]) => {
    const content = bubble();
    return [laidOut(content, block, content), laidOut(content, time, content)] as const;
  };

  it('is the band and the corner the time takes over the widget, with its margins, on the interface\'s side', () => {
    expect(measureContentSafeArea(...setup([0, 0, 480, 280], [437, 259, 40, 18]), false)).toEqual({...NO_CONTENT_SAFE_AREA, bottom: 24, cornerRight: 46});
    expect(measureContentSafeArea(...setup([0, 0, 480, 280], [3, 259, 40, 18]), true)).toEqual({...NO_CONTENT_SAFE_AREA, bottom: 24, cornerLeft: 46});
  });

  it('takes its margin from the side, whatever the time stands on: a block with no height yet, a footer it is lifted over', () => {
    expect(measureContentSafeArea(...setup([0, 0, 480, 0], [437, -21, 40, 18]), false)).toEqual({...NO_CONTENT_SAFE_AREA, bottom: 24, cornerRight: 46});
    expect(measureContentSafeArea(...setup([0, 0, 480, 280], [437, 209, 40, 18]), false)).toEqual({...NO_CONTENT_SAFE_AREA, bottom: 24, cornerRight: 46});
  });

  it('reads the layout, not the screen: a block in an attachment of its own, moved or scaled by a transform or not', () => {
    const content = bubble();
    const attachment = laidOut(content, [0, 40, 480, 240], content);
    const block = laidOut(attachment, [0, 0, 480, 240], attachment);
    block.getBoundingClientRect = () => ({left: 0, top: -500, right: 240, bottom: -380, width: 240, height: 120} as DOMRect);
    expect(measureContentSafeArea(block, laidOut(content, [437, 259, 40, 18], content), false)).toEqual({...NO_CONTENT_SAFE_AREA, bottom: 24, cornerRight: 46});
  });

  it('is none for a time that is not on the widget\'s bottom edge, or not there', () => {
    expect(measureContentSafeArea(...setup([0, 0, 480, 280], [437, 290, 40, 18]), false)).toEqual(NO_CONTENT_SAFE_AREA);
    const [block] = setup([0, 0, 480, 280], [437, 259, 40, 18]);
    expect(measureContentSafeArea(block, undefined, false)).toEqual(NO_CONTENT_SAFE_AREA);
    expect(measureContentSafeArea(block, document.createElement('div'), false)).toEqual(NO_CONTENT_SAFE_AREA);
    expect(measureContentSafeArea(block, laidOut(bubble(), [437, 259, 40, 18]), false)).toEqual(NO_CONTENT_SAFE_AREA);
  });

  it('stays within what the framework takes', () => {
    expect(measureContentSafeArea(...setup([0, 0, 480, 280], [267, 259, 210, 18]), false)).toEqual({...NO_CONTENT_SAFE_AREA, bottom: 24, cornerRight: 200});
  });
});

describe('the mock server\'s shared state of a widget', () => {
  const HTML = '<p>shared</p>';

  beforeEach(() => setMockWidgetShared(true));
  afterEach(() => setMockWidgetShared(true));

  it('is one for the widgets of a widget_id: a poll through any brings the bot\'s edit to all', () => createRoot(async(dispose) => {
    const below = createMockWidget('e2e/shared', HTML);
    const above = createMockWidget('e2e/shared', HTML);
    expect(above.publicData()!.widgetId).toBe(below.publicData()!.widgetId);

    above.editShared('v2');
    expect(above.data().publicData).toBe(null);
    await below.publicData()!.managers.appWidgetsManager.pollWidgetPublicData(0, 0, []);
    expect(below.data().publicData).toBe('v2');
    expect(above.data().publicData).toBe('v2');
    dispose();
  }));

  it('is each message\'s own for a static widget (no widget_id): a vote in one is not counted in the other', () => createRoot(async(dispose) => {
    setMockWidgetShared(false);
    vi.useFakeTimers();
    try {
      const html = '<meta name="tw-bot" content="vote"><p>poll</p>';
      const below = createMockWidget('e2e/static-poll', html);
      const above = createMockWidget('e2e/static-poll', html);
      expect(above.publicData()).toBeUndefined();
      const votes = async(mock: typeof below) => {
        const pending = mock.onRequest({data: 'vote:0'} as any);
        await vi.advanceTimersByTimeAsync(500);
        await pending;
        return JSON.parse(mock.data().publicData!).v[0];
      };
      expect(await votes(below)).toBe(4);
      expect(await votes(above)).toBe(4);
    } finally {
      vi.useRealTimers();
      dispose();
    }
  }));

  it('starts again from the bot\'s once no widget of it is left', () => createRoot(async(dispose) => {
    createRoot((disposeFirst) => {
      createMockWidget('e2e/again', HTML).editShared('v2');
      disposeFirst();
    });
    expect(createMockWidget('e2e/again', HTML).data().publicData).toBe(null);
    dispose();
  }));
});

describe('the widget bench', () => {
  const requestAnimationFrame = window.requestAnimationFrame;

  beforeEach(() => {
    benchState.events.length = 0;
    benchState.prepareBlocksMs = 0;
  });

  afterEach(() => {
    window.requestAnimationFrame = requestAnimationFrame;
    benchState.events.length = 0;
    benchState.prepareBlocksMs = 0;
  });

  it('loads every widget\'s source before it times anything, so that no mode pays for it', async() => {
    const modes = listBenchModes().map(({id}) => id).slice(0, 2);
    expect(modes).toHaveLength(2);
    const container = document.createElement('div');
    document.body.append(container);
    const result = await runWidgetBench({container, modes, scenarios: ['first']});
    container.remove();

    const lastLoaded = benchState.events.reduce((last, event, index) => event.startsWith('loaded') ? index : last, -1);
    expect(benchState.events.findIndex((event) => event.startsWith('started'))).toBeGreaterThan(lastLoaded);
    const drawn = result.rows.find((row) => row.scenario === 'first' && row.metric === 'drawn')!;
    for(const id of modes) expect(drawn.values[id]).toBeLessThan(FIXTURE_MS);
  });

  it('counts what the engine\'s preparation held the page for in a start\'s page time', async() => {
    benchState.prepareBlocksMs = 20;
    const [mode] = listBenchModes().map(({id}) => id);
    const container = document.createElement('div');
    document.body.append(container);
    const result = await runWidgetBench({container, modes: [mode], scenarios: ['first']});
    container.remove();

    const held = result.rows.find((row) => row.scenario === 'first' && row.metric === 'page held by the start')!.values[mode];
    expect(held).toBeGreaterThanOrEqual(15);
    const drawn = result.rows.find((row) => row.scenario === 'first' && row.metric === 'drawn')!.values[mode];
    expect(drawn).toBeGreaterThanOrEqual(20);
  });

  it('counts a frame slow against the display\'s refresh, not the mode\'s own: missing every other one is all slow', async() => {
    const yieldMacrotask = () => new Promise<void>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(0);
    });
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance']});
    const container = document.createElement('div');
    document.body.append(container);
    try {
      let clock = 0, interval = 1000 / 60;
      window.requestAnimationFrame = (callback) => window.setTimeout(() => callback(clock += interval), 4);
      const [mode] = listBenchModes().map(({id}) => id);
      let done = false;
      const running = runWidgetBench({container, modes: [mode], scenarios: ['anim']}).finally(() => {
        done = true;
      });
      while(!done) {
        if(benchState.events.some((event) => event.startsWith('started'))) interval = 2000 / 60;
        await vi.advanceTimersByTimeAsync(200);
        await yieldMacrotask();
      }
      const result = await running;

      const row = (metric: string) => result.rows.find((row) => row.scenario === 'anim' && row.metric === metric)!.values[mode];
      expect(row('page frames')).toBe(30);
      expect(row('slow page frames')).toBe(100);
    } finally {
      vi.useRealTimers();
      container.remove();
    }
  }, 30_000);
});

describe('AppMessagesManager.setMessagesWidgetData', () => {
  function setup(media: any) {
    const manager = new AppMessagesManager() as any;
    const message = {_: 'message', id: 7, media};
    const edits: any[] = [];
    Object.assign(manager, {
      getMessageByPeer: (peerId: PeerId, mid: number) => peerId === 100 && mid === 7 ? message : undefined,
      onUpdateEditMessage: (update: any) => edits.push(update)
    });
    return {manager: manager as AppMessagesManager, message, edits};
  }

  it('a field not given stays, an empty string clears it, and the edit path runs', () => {
    const {manager, message, edits} = setup({_: 'messageMediaWidget', pFlags: {}, chat_data: 'c1', public_data: 'p1', public_data_hash: '1'});
    manager.setMessagesWidgetData([{peerId: 100 as PeerId, mid: 7}], {chat_data: 'c2'});
    expect(message.media).toMatchObject({chat_data: 'c2', public_data: 'p1', public_data_hash: '1'});

    manager.setMessagesWidgetData([{peerId: 100 as PeerId, mid: 7}], {public_data: 'p2', public_data_hash: '2', chat_data: ''});
    expect(message.media).toEqual({_: 'messageMediaWidget', pFlags: {}, public_data: 'p2', public_data_hash: '2'});

    // An empty shared state still carries the hash the next poll must send.
    manager.setMessagesWidgetData([{peerId: 100 as PeerId, mid: 7}], {public_data: '', public_data_hash: '3'});
    expect(message.media).toEqual({_: 'messageMediaWidget', pFlags: {}, public_data_hash: '3'});
    manager.setMessagesWidgetData([{peerId: 100 as PeerId, mid: 7}], {public_data: ''});
    expect(message.media).toEqual({_: 'messageMediaWidget', pFlags: {}});
    expect(edits.map((update) => update.message)).toEqual([message, message, message, message]);
  });

  it('a message that is not loaded, or not a widget, is left alone', () => {
    const {manager, edits} = setup({_: 'messageMediaPhoto', pFlags: {}});
    manager.setMessagesWidgetData([{peerId: 100 as PeerId, mid: 7}, {peerId: 100 as PeerId, mid: 8}], {chat_data: 'c'});
    expect(edits).toEqual([]);
  });

  it('under an anchored ephemeral message standing in for it, it goes into the message Revert puts back', () => {
    const {manager, message, edits} = setup({_: 'messageMediaPhoto', pFlags: {}});
    Object.assign(message, {pFlags: {ephemeral_anchored: true}});
    const widget = {_: 'messageMediaWidget', pFlags: {}, chat_data: 'c1'};
    const anchored = {ephemeralId: 3, mid: 7, receiverId: 1, backup: {message: '', media: widget}, content: {message: 'instead'}};
    (manager as any).anchoredEphemerals = new Map([[100, new Map([[3, anchored]])]]);

    manager.setMessagesWidgetData([{peerId: 100 as PeerId, mid: 7}], {chat_data: 'c2'});
    expect(message.media).toEqual({_: 'messageMediaPhoto', pFlags: {}});
    expect(edits).toEqual([]);

    let restored: any;
    vi.spyOn(manager as any, 'replaceMessageContentInPlace').mockImplementation((target: any, content: any) => restored = content);
    (manager as any).revertAnchoredEphemeral(100, 3);
    expect(restored.media).toEqual({_: 'messageMediaWidget', pFlags: {}, chat_data: 'c2'});
  });
});

describe('AppMessagesManager.onUpdateDeleteMessages and widget storage', () => {
  function setup() {
    const handleDeletedMessages = vi.fn(() => ({count: 0, unread: 0, unreadMentions: 0, unreadReactions: 0, msgs: new Set(), byThreadKey: new Map()}));
    const {manager, appWidgetsManager} = makeDeletingMessagesManager({handleDeletedMessages});
    return {manager, appWidgetsManager, handleDeletedMessages};
  }

  it('a channel\'s batch: once, with every message of it', () => {
    const {manager, appWidgetsManager, handleDeletedMessages} = setup();
    manager.onUpdateDeleteMessages({_: 'updateDeleteChannelMessages', channel_id: 5, messages: [1, 2, 3], pts: 1, pts_count: 3});
    expect(handleDeletedMessages).toHaveBeenCalledOnce();
    expect(appWidgetsManager.deleteWidgetStorage).toHaveBeenCalledOnce();
    expect(appWidgetsManager.deleteWidgetStorage).toHaveBeenCalledWith((5 as ChatId).toPeerId(true), [1, 2, 3]);
    expect(appWidgetsManager.deleteWidgetStorageByLegacyMids).not.toHaveBeenCalled();
  });

  it('private chats\' and basic groups\' batch: once, by the account-wide ids, whichever chats they are of', () => {
    const {manager, appWidgetsManager} = setup();
    manager.onUpdateDeleteMessages({_: 'updateDeleteMessages', messages: [4, 5, 6], pts: 1, pts_count: 3, peerId: 100 as PeerId});
    expect(appWidgetsManager.deleteWidgetStorageByLegacyMids).toHaveBeenCalledOnce();
    expect(appWidgetsManager.deleteWidgetStorageByLegacyMids).toHaveBeenCalledWith([4, 5, 6], 100);
    expect(appWidgetsManager.deleteWidgetStorage).not.toHaveBeenCalled();
  });
});
