// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, beforeEach, describe, expect, test, vi} from 'vitest';

vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew: vi.fn(), hideToast: vi.fn()}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@components/emojiDocumentIcon', () => ({default: vi.fn(() => document.createElement('span'))}));
vi.mock('@components/popups/aiEditorPopup', () => ({openAiEditorPopup: vi.fn()}));
vi.mock('@components/chat/reactionsMenu', () => ({ChatReactionsMenu: class {}}));
vi.mock('@components/chat/contextMenu', () => ({default: class {}}));

import type {AiComposeTone, TextWithEntities} from '@layer';
import EnhanceController, {
  ENHANCE_MIN_BUSY,
  ENHANCE_TIMEOUT,
  EnhanceApplyExtra,
  EnhanceTarget
} from '@components/chat/dictation/enhance/controller';
import {getEnhanceStyleOfRequest} from '@components/chat/dictation/enhance/styles';
import getEnhanceTranslateLanguages from '@components/chat/dictation/enhance/translateLanguages';
import type {ChatInputRichMessage} from '@components/chat/inputEditor/types';
import {toast, toastNew} from '@components/toast';
import {CLICK_EVENT_NAME, simulateClickEvent} from '@helpers/dom/clickEvent';
import {getMiddleware} from '@helpers/middleware';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {installLocalStrings} from '@/tests/helpers/localLangPack';

const text = (value: string, entities: any[] = []): TextWithEntities.textWithEntities => ({_: 'textWithEntities', text: value, entities});
const ok = (value: string) => ({ok: true, data: {resultText: text(value)}});

const formal: AiComposeTone = {_: 'aiComposeTone', pFlags: {}, id: 7, access_hash: 1, slug: 'formal', title: 'Formal'};

describe('Enhance after a dictation (Telegram for Android\'s styles island)', () => {
  function makeTarget(initial: TextWithEntities, rich?: ChatInputRichMessage) {
    let current = initial;
    let revision = 0;
    const extras: EnhanceApplyExtra[] = [];
    const compose = vi.fn<(args: any) => Promise<any>>();
    const busy: Array<[boolean, string?]> = [];
    const applied: Array<[string, string]> = [];
    let refuse = false;
    const target: EnhanceTarget = {
      getText: () => current,
      getRichMessage: () => rich,
      capture: () => {
        const at = revision;
        return () => at === revision;
      },
      applyText: vi.fn(async(next: TextWithEntities, how, _source, extra) => {
        if(refuse || extra?.isUnchanged?.() === false) return false;
        applied.push([next.text, how]);
        extras.push(extra);
        current = next;
      }),
      setBusy: (on, label) => busy.push(label === undefined ? [on] : [on, label]),
      peerId: 1 as PeerId,
      managers: {aiTonesManager: {composeMessageWithAi: compose}} as any
    };
    const failures: string[] = [];
    const controller = new EnhanceController({target, onFailure: (failure) => failures.push(failure), onChange: () => {}});
    return {
      target,
      controller,
      compose,
      busy,
      applied,
      failures,
      extras,
      setText: (value: TextWithEntities) => current = value,
      edit: (value: string) => {
        current = text(value);
        ++revision;
      },
      refuse: (on: boolean) => refuse = on
    };
  }

  async function settle(promise: Promise<unknown>) {
    await vi.advanceTimersByTimeAsync(ENHANCE_MIN_BUSY);
    await promise;
  }

  beforeAll(() => {
    installLocalStrings();
  });

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('the main button at first makes Enhance: the server\'s "voice" tone on the whole text, entities included', async() => {
    const draft = text('so um I will be late', [{_: 'messageEntityBold', offset: 0, length: 2}]);
    const {controller, compose, busy, applied} = makeTarget(draft);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});

    compose.mockResolvedValue(ok('So, I will be late.'));
    const done = controller.apply(controller.lastStyle);
    expect(compose).toHaveBeenCalledWith({text: draft, defaultTone: 'voice'});
    expect(busy).toEqual([[true, 'Enhancing…']]);
    expect(controller.isBusy).toBe(true);
    await settle(done);

    expect(busy).toEqual([[true, 'Enhancing…'], [false]]);
    expect(applied).toEqual([['So, I will be late.', 'enhance']]);
    expect(controller.canRevert).toBe(true);
  });

  test('the busy state lasts 1.2 s at least: a quick answer waits before the new text is written', async() => {
    const {controller, compose, applied} = makeTarget(text('hello'));
    compose.mockResolvedValue(ok('Hello.'));
    const done = controller.apply(controller.lastStyle);
    await vi.advanceTimersByTimeAsync(ENHANCE_MIN_BUSY - 1);
    expect(applied).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(applied).toEqual([['Hello.', 'enhance']]);
  });

  test('a tone says "Title…" while it works, then the main button repeats it, checked as the applied one', async() => {
    const {controller, compose, busy} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    const style = {kind: 'tone', tone: formal} as const;
    const done = controller.apply(style);
    expect(compose).toHaveBeenCalledWith({text: text('hello there'), toneNameOrId: '7'});
    expect(busy[0]).toEqual([true, 'Formal…']);
    await settle(done);
    expect(controller.lastStyle).toEqual(style);
    expect(controller.isApplied).toBe(true);
  });

  test('styles replace each other: every one is made on the text before the first, not on the last result', async() => {
    const {controller, compose, applied} = makeTarget(text('hello there'));
    compose.mockResolvedValueOnce(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    compose.mockResolvedValueOnce(ok('Hola.'));
    await settle(controller.apply({kind: 'translate', lang: 'es'}));
    expect(compose.mock.calls[1][0]).toEqual({text: text('hello there'), translateTo: 'es'});
    expect(applied.map(([value]) => value)).toEqual(['Good day.', 'Hola.']);
  });

  test('revert writes the text before the first style back, and the main button is Enhance again', async() => {
    const {controller, compose, applied} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['hello there', 'revert']);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
    expect(controller.canRevert).toBe(false);
  });

  test('while the owner refuses the text (a medium of the draft still uploading): no style is asked for, no Revert', async() => {
    const {target, controller, compose, applied, busy, failures} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    compose.mockClear();
    busy.length = 0;
    let refusing = true;
    target.refuses = vi.fn(() => refusing);

    await settle(controller.apply(controller.lastStyle));
    expect(compose).not.toHaveBeenCalled();
    expect(busy).toEqual([]);
    await controller.revert();
    expect(applied).toEqual([['Good day.', 'enhance']]);
    expect(controller.canRevert).toBe(true);
    expect(target.refuses).toHaveBeenCalledTimes(2);
    expect(failures).toEqual([]);

    refusing = false;
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['hello there', 'revert']);
  });

  test('the daily limit: the text stays, the button says what it said before, and the limit is reported', async() => {
    const {controller, compose, applied, failures, busy} = makeTarget(text('hello'));
    compose.mockResolvedValue({ok: false, isPremiumFlood: true});
    await controller.apply({kind: 'tone', tone: formal});
    expect(failures).toEqual(['limit']);
    expect(applied).toEqual([]);
    expect(busy[busy.length - 1]).toEqual([false]);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
    expect(controller.canRevert).toBe(false);
  });

  test('any other failure, a blank answer or no answer in 25 s is the generic error; a style applied before stays revertible', async() => {
    const {controller, compose, failures} = makeTarget(text('hello'));
    compose.mockResolvedValueOnce(ok('Hello.'));
    await settle(controller.apply(controller.lastStyle));

    compose.mockResolvedValueOnce({ok: false, isPremiumFlood: false});
    await controller.apply({kind: 'tone', tone: formal});
    compose.mockResolvedValueOnce(ok('   '));
    await controller.apply({kind: 'tone', tone: formal});
    compose.mockReturnValueOnce(new Promise(() => {}));
    const hanging = controller.apply({kind: 'tone', tone: formal});
    await vi.advanceTimersByTimeAsync(ENHANCE_TIMEOUT);
    await hanging;

    expect(failures).toEqual(['error', 'error', 'error']);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
    expect(controller.canRevert).toBe(true);
  });

  test('All Styles\' Apply is written like a style, keeps the last style, and can be reverted; the same text changes nothing', async() => {
    const {controller, applied} = makeTarget(text('hello'));
    expect(await controller.applyExternal(text('hello'))).toBe(true);
    expect(applied).toEqual([]);

    expect(await controller.applyExternal(text('Greetings.'))).toBe(true);
    expect(applied).toEqual([['Greetings.', 'enhance']]);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['hello', 'revert']);
  });

  test('a text the owner could not write (it changed meanwhile) leaves nothing to revert', async() => {
    const {controller, compose, refuse} = makeTarget(text('hello'));
    refuse(true);
    compose.mockResolvedValue(ok('Hello.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    expect(controller.canRevert).toBe(false);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
  });

  test('reset drops the answer under way and ends the busy state', async() => {
    const {controller, compose, busy, applied} = makeTarget(text('hello'));
    let answer!: (value: any) => void;
    compose.mockReturnValue(new Promise((resolve) => answer = resolve));
    const done = controller.apply(controller.lastStyle);
    controller.reset();
    expect(busy[busy.length - 1]).toEqual([false]);
    answer(ok('Hello.'));
    await settle(done);
    expect(applied).toEqual([]);
    expect(controller.isBusy).toBe(false);
  });

  test('a style made for a text edited meanwhile is dropped: the edit stays, nothing is said, nothing to revert', async() => {
    const {controller, compose, applied, failures, edit, busy} = makeTarget(text('hello there'));
    let answer!: (value: any) => void;
    compose.mockReturnValue(new Promise((resolve) => answer = resolve));
    const done = controller.apply({kind: 'tone', tone: formal});
    edit('hello there, friend');
    answer(ok('Good day.'));
    await settle(done);
    expect(applied).toEqual([]);
    expect(failures).toEqual([]);
    expect(busy[busy.length - 1]).toEqual([false]);
    expect(controller.canRevert).toBe(false);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
  });

  test('an edit during the busy beat after the answer: dropped all the same, right before it would be written', async() => {
    const {controller, compose, applied, edit} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    const done = controller.apply({kind: 'tone', tone: formal});
    await vi.advanceTimersByTimeAsync(ENHANCE_MIN_BUSY / 2);
    edit('hello');
    await settle(done);
    expect(applied).toEqual([]);
    expect(controller.canRevert).toBe(false);
  });

  test('a rich text is asked of the structured path, written back as the rich answer, and Revert restores it whole', async() => {
    const input = {_: 'inputRichMessage'} as unknown as ChatInputRichMessage['input'];
    const output = {_: 'richMessage', blocks: ['photo', 'hello there']} as unknown as ChatInputRichMessage['output'];
    const {controller, compose, applied, extras} = makeTarget(text('Photo hello there'), {input, output});
    const answer = {_: 'richMessage', blocks: ['photo', 'Good day.']};
    compose.mockResolvedValue({ok: true, data: {resultText: text('Photo Good day.'), resultRichMessage: answer}});
    await settle(controller.apply({kind: 'tone', tone: formal}));
    expect(compose).toHaveBeenCalledWith({text: text('Photo hello there'), toneNameOrId: '7', richMessage: input});
    expect(extras[0].richMessage).toBe(answer);

    compose.mockResolvedValue({ok: true, data: {resultText: text('Photo Hola.'), resultRichMessage: answer}});
    await settle(controller.apply({kind: 'translate', lang: 'es'}));
    expect(compose.mock.lastCall![0]).toMatchObject({richMessage: input, translateTo: 'es'});

    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['Photo hello there', 'revert']);
    expect(extras[extras.length - 1].richMessage).toBe(output);
  });

  test('All Styles\' Apply made in a style the menu has: the main button makes it from then on, checked', async() => {
    const {controller, applied} = makeTarget(text('hello'));
    const style = {kind: 'tone', tone: formal} as const;
    expect(await controller.applyExternal(text('Good day.'), {style})).toBe(true);
    expect(applied).toEqual([['Good day.', 'enhance']]);
    expect(controller.lastStyle).toEqual(style);
    expect(controller.isApplied).toBe(true);
  });

  test('All Styles\' Apply for a text edited since it opened writes nothing', async() => {
    const {controller, applied, edit, target} = makeTarget(text('hello'));
    const isUnchanged = target.capture!();
    edit('hello you');
    expect(await controller.applyExternal(text('Good day.'), {isUnchanged})).toBe(false);
    expect(applied).toEqual([]);
    expect(controller.canRevert).toBe(false);
  });

  test('an edit of a style\'s text forgets the text before it: nothing to revert, the next style is made of the edit', async() => {
    const {controller, compose, applied, edit} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    expect(controller.canRevert).toBe(true);
    edit('Good day, friend.');
    expect(controller.canRevert).toBe(false);
    expect(controller.isApplied).toBe(false);
    await controller.revert();
    expect(applied).toEqual([['Good day.', 'enhance']]);

    compose.mockResolvedValue(ok('Hola, amigo.'));
    await settle(controller.apply({kind: 'translate', lang: 'es'}));
    expect(compose.mock.calls[1][0]).toEqual({text: text('Good day, friend.'), translateTo: 'es'});
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['Good day, friend.', 'revert']);
  });

  test('All Styles\' Apply after an edit of a style\'s text is made of the edit, which Revert brings back', async() => {
    const {controller, compose, applied, edit} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    edit('Good day, friend.');
    expect(controller.take().text).toEqual(text('Good day, friend.'));
    expect(await controller.applyExternal(text('Hi, friend.'))).toBe(true);
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['Good day, friend.', 'revert']);
  });

  test('Revert checks the text again right before it writes: an edit made meanwhile stays, and is not undone later', async() => {
    const {controller, compose, applied, edit, target} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    vi.mocked(target.applyText).mockImplementationOnce(async(_next, _how, _source, extra) => {
      edit('Good day!');
      return extra?.isUnchanged?.() === false ? false : undefined;
    });
    await controller.revert();
    expect(applied).toEqual([['Good day.', 'enhance']]);
    expect(target.getText()).toEqual(text('Good day!'));
    expect(controller.canRevert).toBe(false);
  });

  test.each([
    ['a style', 'style'],
    ['All Styles\' Apply', 'external']
  ])('%s: an edit made while the new text is revealed is the person\'s — forgotten as written, nothing to revert', async(_, kind) => {
    const {controller, compose, applied, edit, setText, target} = makeTarget(text('hello there'));
    vi.mocked(target.applyText).mockImplementationOnce(async(next, how, _source, extra) => {
      applied.push([next.text, how]);
      setText(next);
      extra!.onWritten!();
      edit('Good day, friend.');
    });
    if(kind === 'style') {
      compose.mockResolvedValue(ok('Good day.'));
      await settle(controller.apply({kind: 'tone', tone: formal}));
    } else {
      expect(await controller.applyExternal(text('Good day.'))).toBe(true);
    }

    expect(applied).toEqual([['Good day.', 'enhance']]);
    expect(controller.canRevert).toBe(false);
    expect(controller.take().text).toEqual(text('Good day, friend.'));
  });

  test('All Styles\' Apply goes in place of the text the editor was given, the one before the first style', async() => {
    const {controller, compose, setText, target} = makeTarget(text('hello there'));
    const sources: TextWithEntities[] = [];
    vi.mocked(target.applyText).mockImplementation(async(next, _how, source) => {
      sources.push(source);
      setText(next);
    });
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    setText(text('Good day. See you soon.'));
    const given = controller.take();
    expect(given.text).toEqual(text('hello there'));
    expect(await controller.applyExternal(text('Hi there.'), {source: given, isUnchanged: given.isUnchanged})).toBe(true);
    expect(sources[1]).toEqual(text('hello there'));
  });

  test('All Styles\' Apply with no style before: the text the editor was given is the one Revert brings back', async() => {
    const {controller, applied, setText} = makeTarget(text('hello there'));
    const given = controller.take();
    setText(text('hello there, see you'));
    expect(await controller.applyExternal(text('Good day.'), {source: given})).toBe(true);
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['hello there', 'revert']);
  });

  test('a style is asked of the text the owner gives for it (`takeText`), not of the one it draws', async() => {
    const {controller, compose, target} = makeTarget(text('hello there'));
    const takeText = vi.fn(() => text('hello there'));
    target.takeText = takeText;
    expect(controller.hasText).toBe(true);
    expect(takeText).not.toHaveBeenCalled();
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    expect(takeText).toHaveBeenCalledTimes(1);
    expect(compose).toHaveBeenCalledWith({text: text('hello there'), toneNameOrId: '7'});
  });

  test('nothing to make of a blank text', async() => {
    const {controller, compose} = makeTarget(text('  '));
    await controller.apply(controller.lastStyle);
    expect(compose).not.toHaveBeenCalled();
  });
});

describe('the style an AI editor\'s request stands for', () => {
  const casual: AiComposeTone = {_: 'aiComposeToneDefault', tone: 'casual', title: 'Casual'} as AiComposeTone;

  test('a tone of the account\'s, a translation, Enhance; nothing for what the menu has not', () => {
    const t = text('x');
    expect(getEnhanceStyleOfRequest({text: t, toneNameOrId: '7'}, [formal])).toEqual({kind: 'tone', tone: formal});
    expect(getEnhanceStyleOfRequest({text: t, toneNameOrId: 'casual'}, [formal, casual])).toEqual({kind: 'tone', tone: casual});
    expect(getEnhanceStyleOfRequest({text: t, translateTo: 'de'}, [])).toEqual({kind: 'translate', lang: 'de'});
    expect(getEnhanceStyleOfRequest({text: t, defaultTone: 'voice'}, [])).toEqual({kind: 'enhance'});
    expect(getEnhanceStyleOfRequest({text: t, toneNameOrId: '9'}, [formal])).toBeUndefined();
    expect(getEnhanceStyleOfRequest({text: t, customPrompt: 'shorter'}, [formal])).toBeUndefined();
    expect(getEnhanceStyleOfRequest({text: t, proofRead: true}, [])).toBeUndefined();
    expect(getEnhanceStyleOfRequest({text: t, toneNameOrId: '7', emojify: true}, [formal])).toBeUndefined();
    expect(getEnhanceStyleOfRequest({text: t, toneNameOrId: '7', translateTo: 'de'}, [formal])).toBeUndefined();
    expect(getEnhanceStyleOfRequest(undefined as any, [formal])).toBeUndefined();
  });
});

describe('the languages Translate offers', () => {
  test('the one offered first, then the person\'s own (base of a browser tag), then all others, each once', () => {
    const languages = getEnhanceTranslateLanguages('de', ['en', 'en-US', 'fr-CA', 'de']);
    expect(languages.slice(0, 3)).toEqual(['de', 'en', 'fr']);
    expect(new Set(languages).size).toBe(languages.length);
    expect(languages).toContain('es');
  });
});

describe('the Enhance control', () => {
  type ControlModule = typeof import('@components/chat/dictation/enhance/control');
  let createEnhanceControl: ControlModule['default'];
  let showEnhanceFailure: ControlModule['showEnhanceFailure'];
  let contextMenuController: typeof import('@helpers/contextMenuController')['default'];

  function mount(initial = 'hello', tones: any[] = [], onPopupOpen?: () => () => void, refuses?: () => boolean) {
    let current = text(initial);
    const compose = vi.fn();
    const control = createEnhanceControl({
      onPopupOpen,
      refuses,
      getText: () => current,
      applyText: async(next) => void (current = next),
      setBusy: () => {},
      peerId: 1 as PeerId,
      managers: {aiTonesManager: {composeMessageWithAi: compose, getTones: async() => tones}} as any
    });
    document.body.append(control.element);
    const [main, chevron, revert] = [...control.element.querySelectorAll<HTMLElement>('[role="button"], button')];
    const label = () => main.querySelector('[dir="auto"]')!.textContent;
    return {control, compose, main, chevron, revert, label, setText: (value: string) => current = text(value)};
  }

  // * the module's graph wants the browser APIs jsdom lacks on import
  beforeAll(async() => {
    stubBrowserGlobals();
    installLocalStrings();
    ({default: createEnhanceControl, showEnhanceFailure} = await import('@components/chat/dictation/enhance/control'));
    ({default: contextMenuController} = await import('@helpers/contextMenuController'));
  }, 60_000);

  // * the menu is the app's one at a time: what a test opened is closed before its DOM goes, never left to the next
  afterEach(async() => {
    vi.useRealTimers();
    contextMenuController.close();
    await new Promise((resolve) => setTimeout(resolve, 0));
    document.body.replaceChildren();
    vi.mocked(toast).mockClear();
    vi.mocked(toastNew).mockClear();
  });

  const openMenu = async(chevron: HTMLElement) => {
    chevron.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, button: 0}));
    await vi.waitFor(() => expect(contextMenuController.isOpened() && document.querySelector('.btn-menu.active')).toBeTruthy());
  };

  const chooseAllStyles = async(chevron: HTMLElement) => {
    await openMenu(chevron);
    const row = [...document.querySelectorAll<HTMLElement>('.btn-menu-item')].find((item) => item.textContent.includes('All Styles'))!;
    row.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, button: 0}));
  };

  test('a named group: the main part says Enhance, the chevron "Select Style", the revert "Undo" and is hidden at first', () => {
    const {control, label, chevron, revert} = mount();
    expect(control.element.getAttribute('role')).toBe('group');
    expect(control.element.getAttribute('aria-label')).toBe('Enhance');
    expect(label()).toBe('Enhance');
    expect(chevron.getAttribute('aria-label')).toBe('Select Style');
    expect(chevron.getAttribute('aria-haspopup')).toBe('menu');
    expect(revert.getAttribute('aria-label')).toBe('Undo');
    expect(revert.hidden).toBe(true);
  });

  test('busy while the server works ("Enhancing…", aria-busy, nothing pressable); then the revert comes', async() => {
    vi.useFakeTimers();
    const {control, compose, main, chevron, revert, label} = mount();
    compose.mockResolvedValue({ok: true, data: {resultText: text('Hello.')}});
    main.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, button: 0}));
    await vi.advanceTimersByTimeAsync(0);
    expect(label()).toBe('Enhancing…');
    expect(control.element.getAttribute('aria-busy')).toBe('true');
    expect(main.getAttribute('aria-disabled')).toBe('true');
    expect(chevron.getAttribute('aria-disabled')).toBe('true');

    await vi.advanceTimersByTimeAsync(ENHANCE_MIN_BUSY);
    expect(label()).toBe('Enhance');
    expect(control.element.hasAttribute('aria-busy')).toBe(false);
    expect(revert.hidden).toBe(false);
    expect(revert.hasAttribute('aria-disabled')).toBe(false);

    control.reset();
    expect(revert.hidden).toBe(true);
  });

  // * a component's result may be a function of its node (a hot-reloadable component's is): put in by Solid, never as text
  test('a tone\'s emoji in the menu is its icon, whatever its component hands back', async() => {
    const {default: EmojiDocumentIcon} = await import('@components/emojiDocumentIcon');
    const emoji = document.createElement('span');
    emoji.className = 'tone-emoji';
    vi.mocked(EmojiDocumentIcon).mockImplementation((() => () => emoji) as any);
    const tone = {_: 'aiComposeTone', pFlags: {}, id: 7, access_hash: 1, slug: 'formal', title: 'Formal', emoji_id: '5'};
    const {chevron} = mount('hello', [tone]);
    await openMenu(chevron);
    const row = [...document.querySelectorAll<HTMLElement>('.btn-menu-item')].find((item) => item.textContent.includes('Formal'));
    expect(row).toBeDefined();
    expect(row!.querySelector('.btn-menu-item-icon .tone-emoji')).toBe(emoji);
    expect(row!.textContent).not.toContain('function');
  });

  test('All Styles tells the owner the AI editor opens, and hands the popup what to call once it closes', async() => {
    const {openAiEditorPopup} = await import('@components/popups/aiEditorPopup');
    vi.mocked(openAiEditorPopup).mockClear();
    const release = vi.fn();
    const onPopupOpen = vi.fn(() => release);
    const {chevron} = mount('hello', [], onPopupOpen);
    await chooseAllStyles(chevron);
    await vi.waitFor(() => expect(openAiEditorPopup).toHaveBeenCalled());
    expect(onPopupOpen).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openAiEditorPopup).mock.calls[0][0].onClose).toBe(release);
    expect(release).not.toHaveBeenCalled();
  });

  test('All Styles after a style gives the editor the text before the first style, with the managers of the text\'s account', async() => {
    const {openAiEditorPopup} = await import('@components/popups/aiEditorPopup');
    vi.mocked(openAiEditorPopup).mockClear();
    vi.useFakeTimers();
    const {control, compose, main, chevron, setText} = mount('so um hello');
    compose.mockResolvedValue({ok: true, data: {resultText: text('Hello.')}});
    main.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, button: 0}));
    await vi.advanceTimersByTimeAsync(ENHANCE_MIN_BUSY);
    vi.useRealTimers();
    setText('Hello. See you soon.');
    control.refresh();

    await chooseAllStyles(chevron);
    await vi.waitFor(() => expect(openAiEditorPopup).toHaveBeenCalled());
    const [props] = vi.mocked(openAiEditorPopup).mock.calls[0];
    expect(props.text.text).toBe('so um hello');
    expect(props.managers!.aiTonesManager.composeMessageWithAi).toBe(compose);
  });

  test('All Styles while the owner refuses the text (a medium still uploading): the AI editor does not open', async() => {
    const {openAiEditorPopup} = await import('@components/popups/aiEditorPopup');
    vi.mocked(openAiEditorPopup).mockClear();
    const onPopupOpen = vi.fn(() => () => {});
    const refuses = vi.fn(() => true);
    const {chevron} = mount('hello', [], onPopupOpen, refuses);
    await chooseAllStyles(chevron);
    await vi.waitFor(() => expect(refuses).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(openAiEditorPopup).not.toHaveBeenCalled();
    expect(onPopupOpen).not.toHaveBeenCalled();
  });

  test('an All Styles open still loading when the control starts to leave never opens', async() => {
    const {openAiEditorPopup} = await import('@components/popups/aiEditorPopup');
    vi.mocked(openAiEditorPopup).mockClear();
    const onPopupOpen = vi.fn(() => () => {});
    const {control, chevron} = mount('hello', [], onPopupOpen);
    await chooseAllStyles(chevron);
    void control.leave();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(openAiEditorPopup).not.toHaveBeenCalled();
    expect(onPopupOpen).not.toHaveBeenCalled();
  });

  test('its style menu closes as the control starts to leave, and as it is torn down', async() => {
    const first = mount();
    await openMenu(first.chevron);
    void first.control.leave();
    expect(contextMenuController.isOpened()).toBe(false);

    const second = mount();
    await openMenu(second.chevron);
    second.control.dispose();
    expect(contextMenuController.isOpened()).toBe(false);
  });

  test('hidden for a while (the live card\'s recording resumed) while its menu is still being made: the menu never shows', async() => {
    let release!: () => void;
    const getTones = vi.fn(async() => []);
    const control = createEnhanceControl({
      getText: () => text('hello'),
      applyText: async() => {},
      setBusy: () => {},
      peerId: 1 as PeerId,
      managers: {aiTonesManager: {composeMessageWithAi: vi.fn(), getTones}} as any
    });
    document.body.append(control.element);
    const chevron = control.element.querySelectorAll<HTMLElement>('[role="button"], button')[1];
    getTones.mockImplementationOnce(() => new Promise((resolve) => release = () => resolve([])));
    chevron.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, button: 0}));
    await vi.waitFor(() => expect(release).toBeDefined());
    control.closeMenu();
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(contextMenuController.isOpened()).toBe(false);
    expect(document.querySelector('.btn-menu')).toBeNull();

    await openMenu(chevron);
    control.closeMenu();
    expect(contextMenuController.isOpened()).toBe(false);
  });

  test('a menu another control opened stays open when this one goes', async() => {
    const other = mount();
    const {control} = mount();
    await openMenu(other.chevron);
    control.dispose();
    expect(contextMenuController.isOpened()).toBe(true);
  });

  test('with no text there is nothing to press', () => {
    const {control, main, chevron, setText} = mount('');
    expect(main.getAttribute('aria-disabled')).toBe('true');
    expect(chevron.getAttribute('aria-disabled')).toBe('true');
    setText('words');
    control.refresh();
    expect(main.hasAttribute('aria-disabled')).toBe(false);
  });

  test('the daily limit says so with Android\'s title and text; anything else is the app\'s error', () => {
    showEnhanceFailure('limit');
    const content = vi.mocked(toast).mock.calls[0][0] as DocumentFragment;
    const box = document.createElement('div');
    box.append(content);
    expect(box.querySelector('strong')!.textContent).toBe('Daily Limit Reached');
    expect(box.textContent).toContain('Telegram Premium');
    expect(box.textContent).toContain('50x');

    showEnhanceFailure('error');
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });
});

describe('the send button\'s menu: Dictation', () => {
  let contextMenuController: typeof import('@helpers/contextMenuController')['default'];
  let SendMenu: typeof import('@components/chat/sendContextMenu')['default'];
  const middlewares: ReturnType<typeof getMiddleware>[] = [];

  beforeAll(async() => {
    stubBrowserGlobals();
    (await import('@lib/langPack')).default.strings.clear();
    ({default: contextMenuController} = await import('@helpers/contextMenuController'));
    ({default: SendMenu} = await import('@components/chat/sendContextMenu'));
  });

  afterEach(() => {
    contextMenuController.close();
    middlewares.splice(0).forEach((helper) => helper.destroy());
    document.body.replaceChildren();
  });

  function setup(options: {sendOptions: boolean, canDictate: boolean, canSendWhenOnline?: () => Promise<boolean>, target?: {current: number}, skipPeerParams?: boolean}) {
    const button = document.createElement('button');
    document.body.append(button);
    const helper = getMiddleware();
    middlewares.push(helper);
    const onDictationClick = vi.fn();
    const menu = new SendMenu({
      onSilentClick: vi.fn(),
      onScheduleClick: vi.fn(),
      middleware: helper.get(),
      openSide: 'top-left',
      onContextElement: button,
      onOpen: () => options.sendOptions,
      canDictate: () => options.canDictate,
      canSendWhenOnline: options.canSendWhenOnline,
      onDictationClick,
      captureTarget: options.target && (() => {
        const target = options.target!.current;
        return () => options.target!.current === target;
      })
    });
    if(!options.skipPeerParams) menu.setPeerParams({peerId: 2 as PeerId, isPaid: false});

    const open = async() => {
      button.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true}));
      await new Promise((resolve) => setTimeout(resolve, 0));
      return document.querySelector<HTMLElement>('.menu-send');
    };

    const shownRows = (element: HTMLElement) => Array.from(element.querySelectorAll<HTMLElement>('.btn-menu-item'))
    .filter((row) => !row.classList.contains('hide'))
    .map((row) => row.querySelector('.btn-menu-item-text')!.textContent);

    return {open, shownRows, onDictationClick, sendMenu: menu, menu: () => document.querySelector<HTMLElement>('.menu-send')};
  }

  test('a draft with text where the send has options: Dictation among them, and its press starts the dictation', async() => {
    const host = setup({sendOptions: true, canDictate: true});
    const element = await host.open();
    expect(element).not.toBeNull();
    const rows = host.shownRows(element!);
    expect(rows).toContain('SpeechToText.FeatureDictationTitle');
    expect(rows).toContain('Chat.Send.WithoutSound');
    const row = Array.from(element!.querySelectorAll<HTMLElement>('.btn-menu-item')).find((row) => row.querySelector('.btn-menu-item-text')!.textContent === 'SpeechToText.FeatureDictationTitle')!;
    expect(element!.classList.contains('active')).toBe(true);
    simulateClickEvent(row);
    expect(host.onDictationClick).toHaveBeenCalledTimes(1);
  });

  test('where the send has no options (scheduled messages, an edit): the menu opens with Dictation alone', async() => {
    const host = setup({sendOptions: false, canDictate: true});
    const element = await host.open();
    expect(element).not.toBeNull();
    expect(host.shownRows(element!)).toEqual(['SpeechToText.FeatureDictationTitle']);
  });

  test('no dictation to start: the send\'s options without it, and no menu where there are none either', async() => {
    const withOptions = setup({sendOptions: true, canDictate: false});
    const element = await withOptions.open();
    expect(withOptions.shownRows(element!)).not.toContain('SpeechToText.FeatureDictationTitle');
    contextMenuController.close();
    document.body.replaceChildren();

    const none = setup({sendOptions: false, canDictate: false});
    expect(await none.open()).toBeNull();
  });

  describe('the button turned Stop (a bot started streaming) while the menu was being built', () => {
    const holdBuild = (options: {sendOptions: boolean, canDictate: boolean}) => {
      let release: (value: boolean) => void;
      const host = setup(Object.assign(options, {canSendWhenOnline: () => new Promise<boolean>((resolve) => release = resolve)}));
      return {host, release: (value: boolean) => release(value)};
    };

    test('a draft to dictate into: the menu opens with Dictation alone, no send from the Stop button', async() => {
      const options = {sendOptions: true, canDictate: true};
      const {host, release} = holdBuild(options);
      expect(await host.open()).toBeNull();
      options.sendOptions = false;
      release(true);
      await vi.waitFor(() => expect(host.menu()?.classList.contains('active')).toBe(true));
      expect(host.shownRows(host.menu()!)).toEqual(['SpeechToText.FeatureDictationTitle']);
    });

    test('nothing to dictate either: the stale menu is dropped', async() => {
      const options = {sendOptions: true, canDictate: true};
      const {host, release} = holdBuild(options);
      await host.open();
      options.sendOptions = false;
      options.canDictate = false;
      release(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(host.menu()).toBeNull();
    });
  });

  describe('the composer went to another chat (the same `Chat`, another peer or topic)', () => {
    test('while the menu was being built: it is not shown there', async() => {
      let release!: (value: boolean) => void;
      const target = {current: 1};
      const host = setup({sendOptions: true, canDictate: true, target, canSendWhenOnline: () => new Promise<boolean>((resolve) => release = resolve)});
      await host.open();
      target.current = 2;
      release(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(host.menu()).toBeNull();
      expect(host.onDictationClick).not.toHaveBeenCalled();
    });

    test('while it was open: its Dictation acts on nothing and the menu closes', async() => {
      const target = {current: 1};
      const host = setup({sendOptions: true, canDictate: true, target});
      const element = (await host.open())!;
      expect(element.classList.contains('active')).toBe(true);
      target.current = 2;
      const row = Array.from(element.querySelectorAll<HTMLElement>('.btn-menu-item')).find((row) => row.querySelector('.btn-menu-item-text')!.textContent === 'SpeechToText.FeatureDictationTitle')!;
      simulateClickEvent(row);
      expect(host.onDictationClick).not.toHaveBeenCalled();
      expect(element.classList.contains('active')).toBe(false);
    });

    test('an opening still being checked for the chat before shows no row of its in the menu opened for this one', async() => {
      let release!: (value: boolean) => void;
      const target = {current: 1};
      const options = {sendOptions: true, canDictate: true};
      const host = setup(Object.assign(options, {target, canSendWhenOnline: () => new Promise<boolean>((resolve) => release = resolve)}));
      expect(await host.open()).toBeNull();
      target.current = 2;
      options.sendOptions = false;
      const element = (await host.open())!;
      expect(element.classList.contains('active')).toBe(true);
      expect(host.shownRows(element)).toEqual(['SpeechToText.FeatureDictationTitle']);

      release(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(host.shownRows(element)).toEqual(['SpeechToText.FeatureDictationTitle']);
    });

    test('its owner leaving the target closes it at once (`close`)', async() => {
      const host = setup({sendOptions: true, canDictate: true});
      host.sendMenu.close();
      const element = (await host.open())!;
      expect(element.classList.contains('active')).toBe(true);
      host.sendMenu.close();
      expect(element.classList.contains('active')).toBe(false);
    });

    test('does not open an empty menu when every button fails verification', async() => {
      const host = setup({sendOptions: true, canDictate: false, skipPeerParams: true});
      expect(await host.open()).toBeNull();
    });
  });
});
