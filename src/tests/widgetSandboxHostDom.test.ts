// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import pause from '@helpers/schedulers/pause';
import {Message, MessageMedia} from '@layer';
import {stageInChat} from '@components/widgetSandbox/staging';
import {getSolidMessageBodyStructure} from '@components/chat/bubbleParts/solidMessageShell';
import createWidgetEditHandler, {createPendingWidgetEditHandler} from '@components/chat/bubbleParts/widgetEdit';
import {trackWidgetCarrier} from '@lib/widgetSandbox/publicData';
import type {AppManagers} from '@lib/managers';
import {getCurrentAccount, setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {stubIdleResizeObserver} from '@/tests/helpers/widgetSandboxRenderer';

const hoisted = vi.hoisted(() => ({
  observers: [] as {callback: (entries: any[]) => void, disconnected: boolean}[],
  frameMade: [] as ({colorScheme?: string, reducedMotion?: boolean} | undefined)[],
  selection: undefined as unknown
}));

vi.mock('widget-sandbox/host/validator', async(importOriginal) => {
  const actual = await importOriginal<typeof import('widget-sandbox/host/validator')>();
  return {
    ...actual,
    Validator: class extends actual.Validator {
      constructor(diag: (kind: string, detail: string) => void, env?: {colorScheme?: string, reducedMotion?: boolean}) {
        super(diag);
        hoisted.frameMade.push(env);
        (this as unknown as {env?: object}).env = env;
      }
    }
  };
});
vi.mock('widget-sandbox/host/glue', () => ({createGlue: () => ({receive() {}, kill() {}, destroy() {}})}));
vi.mock('@helpers/appWindow', () => ({getAppWindow: () => ({getSelection: () => hoisted.selection})}));

import {getWidgetSelectedText} from '@lib/widgetSandbox/selection';

describe('the staging layer of a chat', () => {
  let chat: any, block: HTMLElement;

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class {
      private entry: typeof hoisted.observers[number];
      constructor(callback: (entries: any[]) => void) {
        hoisted.observers.push(this.entry = {callback, disconnected: false});
      }

      observe() {}
      disconnect() {
        this.entry.disconnected = true;
      }
    });

    const container = document.createElement('div');
    const scrollable = document.createElement('div');
    container.append(scrollable);
    document.body.append(container);
    chat = {bubbles: {container, scrollable: {container: scrollable}, chatInner: {className: 'bubbles-inner'}}};
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    block = document.createElement('div');
    bubble.append(block);
  });

  afterEach(() => {
    hoisted.observers.length = 0;
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('is let go with a start let go before the chat\'s scrollable has a width', async() => {
    let cancel!: () => void;
    const cancelled = new Promise<void>((resolve) => cancel = resolve);
    const staged = stageInChat(chat, block, undefined, cancelled);
    expect(chat.bubbles.container.childElementCount).toBe(2);
    chat.bubbles.container.remove();
    cancel();
    expect(await staged).toBeUndefined();
    expect(hoisted.observers[0].disconnected).toBe(true);
    expect(chat.bubbles.container.childElementCount).toBe(1);
  });

  it('stages once the width comes, and goes with the last copy', async() => {
    const staged = stageInChat(chat, block, undefined, new Promise(() => {}));
    hoisted.observers[0].callback([{contentRect: {width: 300}}]);
    const stage = (await staged)!;
    expect(stage.container).toBeDefined();
    stage.dispose();
    expect(hoisted.observers[0].disconnected).toBe(true);
    expect(chat.bubbles.container.childElementCount).toBe(1);
  });
});

describe('the engine frame before its init', () => {
  const CONFIG = {theme: 'light', reducedMotion: false, policy: 'compat'};

  async function openFrame() {
    stubIdleResizeObserver();
    vi.stubGlobal('matchMedia', () => ({matches: false, addEventListener() {}, removeEventListener() {}}));
    const posted = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    await import('widget-sandbox/renderer/frame-runtime');
    const ready = posted.mock.calls.find((call) => (call[0] as {type?: string})?.type === 'tw-renderer-ready') as unknown as [unknown, string, MessagePort[]];
    const port = ready[2][0];
    return {
      port,
      send: (msg: object) => port.postMessage({type: 'tw-engine', msg}),
      sendToRenderer: (msg: object) => port.postMessage(msg)
    };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
    hoisted.frameMade.length = 0;
  });

  it('makes the validator from the theme and reduced motion the host sent while the engine\'s files loaded', async() => {
    const {port, send} = await openFrame();
    send({type: 'reducedMotion', reduced: true});
    send({type: 'theme', theme: 'dark'});
    send({type: 'init', html: '', transport: 'frame', config: CONFIG});
    await pause(20);
    expect(hoisted.frameMade).toEqual([{colorScheme: 'dark', reducedMotion: true, scope: 'document'}]);
    port.close();
  });

  it('makes it from the config alone when the host sent nothing before', async() => {
    const {port, send} = await openFrame();
    send({type: 'init', html: '', transport: 'frame', config: {...CONFIG, theme: 'dark', reducedMotion: true}});
    await pause(20);
    expect(hoisted.frameMade).toEqual([{colorScheme: 'dark', reducedMotion: true, scope: 'document'}]);
    port.close();
  });

  it('keeps the latest of several updates', async() => {
    const {port, send} = await openFrame();
    send({type: 'reducedMotion', reduced: true});
    send({type: 'reducedMotion', reduced: false});
    send({type: 'init', html: '', transport: 'frame', config: {...CONFIG, reducedMotion: true}});
    await pause(20);
    expect(hoisted.frameMade).toEqual([{colorScheme: 'light', reducedMotion: false, scope: 'document'}]);
    port.close();
  });
});

describe('the text selected in a widget', () => {
  const TEXT = 'Selectable widget text';

  const makeSelection = (range: AbstractRange, composed?: (root: ShadowRoot) => StaticRange[]) => ({
    rangeCount: 1,
    toString: () => TEXT,
    getRangeAt: () => range,
    ...(composed && {getComposedRanges: ({shadowRoots: [root]}: {shadowRoots: ShadowRoot[]}) => composed(root)})
  });

  const collapsedAt = (node: Node, offset: number) => {
    const range = document.createRange();
    range.setStart(node, offset);
    return range;
  };

  let bubble: HTMLElement, caption: HTMLElement, frame: HTMLElement, host: HTMLElement, text: Text;

  beforeEach(() => {
    bubble = document.createElement('div');
    caption = document.createElement('div');
    caption.textContent = 'caption';
    frame = document.createElement('div');
    host = document.createElement('div');
    host.className = 'widget-shadow';
    text = document.createTextNode(TEXT);
    host.attachShadow({mode: 'open'}).append(text);
    frame.append(host);
    bubble.append(frame, caption);
    document.body.append(bubble);
  });

  afterEach(() => {
    bubble.remove();
    hoisted.selection = undefined;
  });

  it('is found by the composed ranges', () => {
    const inRoot = new StaticRange({startContainer: text, startOffset: 0, endContainer: text, endOffset: 10});
    hoisted.selection = makeSelection(collapsedAt(frame, 0), () => [inRoot]);
    expect(getWidgetSelectedText(bubble)).toBe(TEXT);
  });

  it('is not the caption\'s, which the composed ranges put outside the widget', () => {
    const inCaption = new StaticRange({startContainer: caption.firstChild!, startOffset: 0, endContainer: caption.firstChild!, endOffset: 3});
    hoisted.selection = makeSelection(collapsedAt(caption.firstChild!, 0), () => [inCaption]);
    expect(getWidgetSelectedText(bubble)).toBe('');
  });

  it('is found without composed ranges by the document\'s range collapsed at the widget (Chromium, WebKit)', () => {
    hoisted.selection = makeSelection(collapsedAt(frame, 0));
    expect(getWidgetSelectedText(bubble)).toBe(TEXT);
  });

  it('is found where the composed ranges take the shadow roots only as arguments', () => {
    hoisted.selection = makeSelection(collapsedAt(frame, 1), () => {
      throw new TypeError('not a ShadowRoot');
    });
    expect(getWidgetSelectedText(bubble)).toBe(TEXT);
  });

  it('is found without composed ranges by the document\'s range in the shadow root (Firefox)', () => {
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 10);
    hoisted.selection = makeSelection(range);
    expect(getWidgetSelectedText(bubble)).toBe(TEXT);
  });

  describe('reaching into it from a caption above it (a caption shown above)', () => {
    let above: HTMLElement;
    beforeEach(() => {
      above = document.createElement('div');
      above.textContent = 'above';
      bubble.prepend(above);
    });

    it('is found by the composed ranges', () => {
      const into = new StaticRange({startContainer: above.firstChild!, startOffset: 2, endContainer: text, endOffset: 5});
      hoisted.selection = makeSelection(collapsedAt(above.firstChild!, 2), () => [into]);
      expect(getWidgetSelectedText(bubble)).toBe(TEXT);
      const captionRange = new StaticRange({startContainer: above.firstChild!, startOffset: 0, endContainer: above.firstChild!, endOffset: 5});
      hoisted.selection = makeSelection(collapsedAt(above.firstChild!, 0), () => [captionRange]);
      expect(getWidgetSelectedText(bubble)).toBe('');
    });

    it('is found without composed ranges by the document\'s range ending at the widget (Chromium, WebKit)', () => {
      const range = document.createRange();
      range.setStart(above.firstChild!, 2);
      range.setEnd(frame, 0);
      hoisted.selection = makeSelection(range);
      expect(getWidgetSelectedText(bubble)).toBe(TEXT);
    });

    it('is found without composed ranges by the document\'s range ending in the shadow root (Firefox)', () => {
      const range = {startContainer: above.firstChild, startOffset: 2, endContainer: text, endOffset: 5, collapsed: false};
      hoisted.selection = makeSelection(range as unknown as AbstractRange);
      expect(getWidgetSelectedText(bubble)).toBe(TEXT);
    });

    it('is found where the selection goes over all of it, from the caption above to the one below', () => {
      const range = document.createRange();
      range.setStart(above.firstChild!, 2);
      range.setEnd(caption.firstChild!, 3);
      hoisted.selection = makeSelection(range);
      expect(getWidgetSelectedText(bubble)).toBe(TEXT);
    });
  });

  it('is none for a selection elsewhere, without composed ranges', () => {
    const range = document.createRange();
    range.selectNodeContents(caption);
    hoisted.selection = makeSelection(range);
    expect(getWidgetSelectedText(bubble)).toBe('');
    hoisted.selection = makeSelection(collapsedAt(caption.firstChild!, 2));
    expect(getWidgetSelectedText(bubble)).toBe('');
  });
});

describe('widget message shell and edit handling', () => {
  const peerId = 10 as PeerId;

  const widget = (fields: Partial<MessageMedia.messageMediaWidget> = {}): MessageMedia.messageMediaWidget => ({
    _: 'messageMediaWidget',
    pFlags: {can_query: true},
    width: 300,
    height: 0,
    payload: new Uint8Array([1, 2, 3]),
    widget_id: 5,
    ...fields
  });

  const message = (overrides: Partial<Message.message> = {}): Message.message => ({
    _: 'message',
    id: 1,
    mid: 1,
    peer_id: {_: 'peerChannel', channel_id: 2},
    peerId,
    pFlags: {post: true},
    date: 1,
    message: '',
    media: widget(),
    views: 1,
    ...overrides
  });

  const factcheck: Message.message['factcheck'] = {
    _: 'factCheck',
    pFlags: {},
    hash: 1,
    country: 'US',
    text: {_: 'textWithEntities', text: 'checked', entities: []}
  };

  describe('a widget message\'s shell, what an edit in place keeps (the body\'s structure)', () => {
    const before = message();
    const shell = getSolidMessageBodyStructure(before);

    test('leaves out the widget\'s source and state, and what the time and the counters take in their own ways', () => {
      const after = message({
        media: widget({payload: new Uint8Array([4]), chat_data: '{"a":1}', public_data: '{"b":2}', public_data_hash: 7, flags: 3}),
        edit_date: 5,
        pFlags: {post: true, edit_hide: true, pinned: true},
        views: 10,
        forwards: 2,
        reactions: {_: 'messageReactions', pFlags: {}, results: []}
      });
      expect(getSolidMessageBodyStructure(after)).toEqual(shell);
    });

    test.each<[string, Partial<Message.message>]>([
      ['a fact check added', {factcheck}],
      ['buttons', {reply_markup: {_: 'replyInlineMarkup', pFlags: {}, rows: []}}],
      ['the caption shown above', {pFlags: {post: true, invert_media: true}}],
      ['the widget\'s width', {media: widget({width: 400})}],
      ['the widget\'s height', {media: widget({height: 200})}],
      ['the widget\'s flags', {media: widget({pFlags: {}})}],
      ['a shared widget\'s id', {media: widget({widget_id: 6})}],
      ['a restriction', {restriction_reason: [{_: 'restrictionReason', platform: 'all', reason: 'x', text: 'x'}]}],
      ['a lifetime', {ttl_period: 60}],
      ['a forward', {fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: 1}}]
    ])('takes in %s', (_, overrides) => {
      expect(getSolidMessageBodyStructure(message(overrides))).not.toEqual(shell);
    });

    test('leaves out the caption\'s text, which the body takes, not whether there is one', () => {
      const captioned = getSolidMessageBodyStructure(message({message: 'one'}));
      expect(getSolidMessageBodyStructure(message({message: 'two', entities: [{_: 'messageEntityBold', offset: 0, length: 3}]}))).toEqual(captioned);
      expect(shell).not.toEqual(captioned);
    });

    test('takes in a fact check changed or gone', () => {
      const checked = getSolidMessageBodyStructure(message({factcheck}));
      expect(getSolidMessageBodyStructure(message({factcheck: {...factcheck, hash: 2}}))).not.toEqual(checked);
      expect(getSolidMessageBodyStructure(message())).not.toEqual(checked);
    });
  });

  describe('a widget\'s bubble taking an edit', () => {
    const stateA = '{"step":"a"}', stateB = '{"step":"b"}';
    const make = (first: Message.message) => {
      const on = {data: vi.fn(), source: vi.fn(), dated: vi.fn()};
      return {on, take: createWidgetEditHandler(first, on)};
    };

    test('gives a new state to the running widget, new HTML to a new one, and says in the time it was edited', () => {
      const {on, take} = make(message({media: widget({chat_data: stateA})}));
      expect(take(message({media: widget({chat_data: stateB})}))).toBeUndefined();
      expect(on.data).toHaveBeenLastCalledWith(expect.objectContaining({chat_data: stateB}));
      expect(on.source).not.toHaveBeenCalled();
      expect(on.dated).not.toHaveBeenCalled();

      expect(take(message({media: widget({chat_data: stateB, payload: new Uint8Array([9])}), edit_date: 3}))).toBeUndefined();
      expect(on.source).toHaveBeenCalledTimes(1);
      expect(on.dated).toHaveBeenCalledTimes(1);
    });

    test('takes a caption changed with the state put back, the caption left to its body', () => {
      const {on, take} = make(message({message: 'one', media: widget({chat_data: stateA})}));
      take(message({message: 'one', media: widget({chat_data: stateB})}));
      expect(take(message({message: 'two', media: widget({chat_data: stateA}), edit_date: 3}))).toBeUndefined();
      expect(on.data).toHaveBeenLastCalledWith(expect.objectContaining({chat_data: stateA}));
    });

    test('has the bubble made anew for a caption coming or going, its shell, or its id', () => {
      expect(make(message()).take(message({message: 'now a caption'}))).toBe(false);
      expect(make(message({message: 'one'})).take(message())).toBe(false);
      expect(make(message()).take(message({factcheck}))).toBe(false);
      expect(make(message()).take(message({mid: 7}))).toBe(false);
      expect(make(message()).take(message({media: undefined}))).toBe(false);
    });
  });

  describe('a widget\'s bubble taking an edit before its widget runs (loading, or failed to load)', () => {
    const stateA = '{"step":"a"}', stateB = '{"step":"b"}';

    test.each<[string, Partial<Message.message>]>([
      ['a new state', {media: widget({chat_data: stateB})}],
      ['new HTML (one that loads now, say)', {media: widget({chat_data: stateA, payload: new Uint8Array([7])})}],
      ['the caption\'s text', {message: 'two'}],
      ['an edit\'s date', {edit_date: 3}],
      ['the id a sent message gets', {mid: 8}],
      ['a fact check', {factcheck}]
    ])('has the bubble made anew for %s', (_, overrides) => {
      const take = createPendingWidgetEditHandler(message({message: 'one', media: widget({chat_data: stateA})}));
      expect(take(message({message: 'one', media: widget({chat_data: stateA}), ...overrides}))).toBe(false);
    });

    test('takes what changes none of it: a reaction, views', () => {
      const take = createPendingWidgetEditHandler(message({message: 'one', media: widget({chat_data: stateA})}));
      expect(take(message({
        message: 'one',
        media: widget({chat_data: stateA}),
        views: 9,
        reactions: {_: 'messageReactions', pFlags: {}, results: []}
      }))).toBeUndefined();
    });
  });
});

describe('polling a shared widget\'s shared state (docs/integration.md)', () => {
  function createManagers(delay = 5e3) {
    const polls: number[] = [];
    const managers = {
      appWidgetsManager: {
        pollWidgetPublicData: async(peerId: PeerId, mid: number) => (polls.push(mid), Date.now() + delay)
      }
    } as any as AppManagers;
    return {managers, polls};
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('goes through a message the server knows, not one still being sent', async() => {
    const {managers, polls} = createManagers();
    const sending = trackWidgetCarrier('w1', {peerId: 1 as PeerId, mid: 7.0001, managers});
    const sent = trackWidgetCarrier('w1', {peerId: 1 as PeerId, mid: 8, managers});
    sending.setActive(true);
    sent.setActive(true);
    await vi.advanceTimersByTimeAsync(30e3);
    expect(polls).toEqual([8]);
    sending.dispose();
    sent.dispose();
  });

  test('a chat reopened before the next poll would go does not poll again before then', async() => {
    const {managers, polls} = createManagers(5e3);
    const first = trackWidgetCarrier('w2', {peerId: 1 as PeerId, mid: 9, managers});
    first.setActive(true);
    await vi.advanceTimersByTimeAsync(30e3);
    expect(polls).toEqual([9]);
    first.dispose();

    const again = trackWidgetCarrier('w2', {peerId: 1 as PeerId, mid: 9, managers});
    again.setActive(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(polls).toEqual([9]);
    await vi.advanceTimersByTimeAsync(4500);
    expect(polls).toEqual([9, 9]);
    again.dispose();
  });

  test('the first poll waits the default period: the message came with the shared state current then', async() => {
    const {managers, polls} = createManagers(5e3);
    const carrier = trackWidgetCarrier('w3', {peerId: 1 as PeerId, mid: 10, managers});
    await vi.advanceTimersByTimeAsync(60e3);
    carrier.setActive(true);
    await vi.advanceTimersByTimeAsync(29e3);
    expect(polls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1e3);
    expect(polls).toEqual([10]);
    carrier.dispose();
  });

  test('the next poll goes when the worker says — whatever it waits for (a period, a flood wait, a failure) — and not while no carrier of it is seen', async() => {
    const polls: number[] = [];
    let delay = 30e3;
    const managers = {
      appWidgetsManager: {
        pollWidgetPublicData: async(peerId: PeerId, mid: number) => (polls.push(mid), Date.now() + delay)
      }
    } as any as AppManagers;
    const carrier = trackWidgetCarrier('w5', {peerId: 1 as PeerId, mid: 12, managers});
    carrier.setActive(true);
    await vi.advanceTimersByTimeAsync(30e3);
    expect(polls).toEqual([12]);
    await vi.advanceTimersByTimeAsync(29e3);
    expect(polls).toEqual([12]);
    carrier.setActive(false);
    await vi.advanceTimersByTimeAsync(60e3);
    expect(polls).toEqual([12]);
    delay = 4e3;
    carrier.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(polls).toEqual([12, 12]);
    await vi.advanceTimersByTimeAsync(3.9e3);
    expect(polls).toEqual([12, 12]);
    await vi.advanceTimersByTimeAsync(0.1e3);
    expect(polls).toEqual([12, 12, 12]);
    carrier.dispose();
  });

  test('a poll the worker does not answer is asked again the default period later', async() => {
    const polls: number[] = [];
    let answers = false;
    const managers = {
      appWidgetsManager: {
        pollWidgetPublicData: async(peerId: PeerId, mid: number) => {
          polls.push(mid);
          if(!answers) throw {type: 'MIDDLEWARE'};
          return Date.now() + 5e3;
        }
      }
    } as any as AppManagers;
    const carrier = trackWidgetCarrier('w8', {peerId: 1 as PeerId, mid: 17, managers});
    carrier.setActive(true);
    await vi.advanceTimersByTimeAsync(30e3);
    answers = true;
    await vi.advanceTimersByTimeAsync(29e3);
    expect(polls).toEqual([17]);
    await vi.advanceTimersByTimeAsync(1e3);
    expect(polls).toEqual([17, 17]);
    carrier.dispose();
  });

  test('each account polls on its own: when one\'s worker says to wait, or one\'s poll is still out, holds nothing of another\'s after a switch in place', async() => {
    const account = getCurrentAccount();
    const other = (account === 1 ? 2 : 1) as ActiveAccountNumber;
    const polls: string[] = [];
    const first = {
      appWidgetsManager: {
        pollWidgetPublicData: (peerId: PeerId, mid: number) => {
          polls.push('first ' + mid);
          return mid === 13 ? Promise.resolve(Date.now() + 3600e3) : new Promise(() => {});
        }
      }
    } as any as AppManagers;
    const waits = trackWidgetCarrier('w6', {peerId: 1 as PeerId, mid: 13, managers: first});
    const out = trackWidgetCarrier('w7', {peerId: 1 as PeerId, mid: 14, managers: first});
    waits.setActive(true);
    out.setActive(true);
    await vi.advanceTimersByTimeAsync(30e3);
    expect(polls).toEqual(['first 13', 'first 14']);
    waits.dispose();
    out.dispose();

    setCurrentAccount(other);
    try {
      const {managers, polls: secondPolls} = createManagers(5e3);
      const same = [trackWidgetCarrier('w6', {peerId: 2 as PeerId, mid: 15, managers}), trackWidgetCarrier('w7', {peerId: 2 as PeerId, mid: 16, managers})];
      same.forEach((carrier) => carrier.setActive(true));
      await vi.advanceTimersByTimeAsync(30e3);
      expect(secondPolls).toEqual([15, 16]);
      same.forEach((carrier) => carrier.dispose());
    } finally {
      setCurrentAccount(account);
    }
  });
});
