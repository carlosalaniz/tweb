// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/helpers/cssHighlightMock';
import {afterEach, beforeEach, describe, expect, onTestFinished, test, vi} from 'vitest';

vi.mock('@helpers/dom/textHighlight.scss?inline', () => ({default: '::highlight(tg-mask) {}'}));
const resizes = vi.hoisted(() => ({callbacks: [] as ((entry: {contentRect: {width: number}}) => void)[]}));
vi.mock('@components/resizeObserver', () => ({
  observeResize: (_element: Element, callback: (entry: {contentRect: {width: number}}) => void) => {
    resizes.callbacks.push(callback);
    return () => resizes.callbacks.splice(resizes.callbacks.indexOf(callback), 1);
  }
}));

import composerLightStyles from '@components/chat/composerLight.module.scss';
import DictationEffect from '@components/chat/dictation/dictationEffect';
import DictationGlow, {
  DictationGlowModel,
  getNearestOutlinePosition,
  getOutlinePoint
} from '@components/chat/dictation/dictationGlow';
import {getDictationPalette} from '@components/chat/dictation/dictationPalette';
import DictationTextEffect, {
  DICTATION_MAX_WORDS,
  getDictationStagger,
  getRewindPoint,
  getVolatileWord
} from '@components/chat/dictation/dictationTextEffect';
import DictationWriter from '@components/chat/dictation/dictationWriter';
import {textRevealStyles} from '@components/chat/textReveal';
import {setAppWindow} from '@helpers/appWindow';
import liteMode from '@helpers/liteMode';
import {leaveWindows, tabAndWindow} from '@/tests/helpers/appWindowFrame';
import {useChatInputEditorHarness} from '@/tests/helpers/chatInputEditorHarness';

const resize = (width: number) => [...resizes.callbacks].forEach((callback) => callback({contentRect: {width}}));

describe('dictation: the glyphs hidden under the words coming in', () => {
  const {mountEditor} = useChatInputEditorHarness();
  let cleanup: (() => void)[] = [];

  beforeEach(() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance']});
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(2);
    const animation = () => ({finished: new Promise(() => {}), cancel: () => {}, currentTime: 0}) as unknown as Animation;
    Object.assign(Element.prototype, {animate: animation, getAnimations: () => [] as Animation[]});
    const rect = () => new DOMRect(10, 10, 30, 16);
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(() => [rect()] as unknown as DOMRectList);
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(rect);
  });

  afterEach(() => {
    cleanup.forEach((callback) => callback());
    cleanup = [];
    delete (Element.prototype as any).animate;
    delete (Element.prototype as any).getAnimations;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const masked = () => [...(CSS.highlights.get('tg-mask') as unknown as Set<Range> || [])].map((range) => range.toString());

  function mount() {
    const {editor, input} = mountEditor();
    const field = document.createElement('div');
    field.append(input);
    document.body.append(field);
    input.getBoundingClientRect = () => new DOMRect(0, 0, 500, 200);
    const effect = new DictationEffect({
      field,
      textBox: field,
      input,
      holdHeight: () => {}
    });
    cleanup.push(() => {
      effect.dispose();
      field.remove();
    });
    effect.start();
    const writer = new DictationWriter(editor, undefined, (write) => effect.write(write));
    const said: string[] = [];
    const say = (words: string) => {
      said.push(words);
      writer.update(editor, '', said.join(' '));
      for(const text of masked()) expect(said.join(' ').split(' ')).toContain(text);
    };
    return {effect, say, field, editor};
  }

  test('the words the bin takes out fade where they stood; with animations off nothing is drawn', () => {
    const {effect, field, editor} = mount();
    const node = document.createTextNode('hello there');
    editor.input.append(node);
    const range = document.createRange();
    range.selectNodeContents(node);
    const animate = vi.spyOn(Element.prototype, 'animate');
    const layers = () => [...field.querySelectorAll(`.${textRevealStyles.layer}`)];
    const before = layers().length;

    effect.fadeOutWords([range]);
    const layer = layers()[before];
    expect(layer.textContent).toBe('hello there');
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    const [call] = animate.mock.calls;
    expect(animate.mock.contexts[0]).toBe(layer);
    expect(call[0]).toEqual([{opacity: 1}, {opacity: 0}]);
    expect(call[1]).toMatchObject({duration: 240, easing: 'cubic-bezier(0, 0, .58, 1)'});

    vi.mocked(liteMode.getAnimationLevel).mockReturnValue(0);
    effect.fadeOutWords([range]);
    expect(layers()).toHaveLength(before + 1);
  });

  test('fast writes of several words each leave nothing hidden once the words have come in', async() => {
    const {say} = mount();
    for(let i = 0; i < 6; ++i) {
      say(`a${i}1 b${i}2 c${i}3 d${i}4`);
      await vi.advanceTimersByTimeAsync(120);
      expect(masked().length).toBeGreaterThan(0);
    }

    await vi.advanceTimersByTimeAsync(1500);
    expect(masked()).toEqual([]);
  });

  test('a long change (a language picked anew, the whole dictation rewritten): the text read once, only the words in sight measured', async() => {
    const {editor, say} = mount();
    const reader = vi.spyOn(editor, 'getDocumentTextRangeReader');
    const rects = vi.mocked(Range.prototype.getClientRects);
    say(Array.from({length: 400}, (_, i) => 'w' + i).join(' '));
    expect(reader).toHaveBeenCalledTimes(1);
    reader.mockClear();
    rects.mockClear();
    await vi.advanceTimersByTimeAsync(20);
    expect(reader).toHaveBeenCalledTimes(0);
    expect(rects.mock.calls.length).toBeLessThanOrEqual(DICTATION_MAX_WORDS);
    expect(masked()).toHaveLength(DICTATION_MAX_WORDS);
    expect(masked()[DICTATION_MAX_WORDS - 1]).toBe('w399');
  });

  test('the Stop sends a sheen across the written text once, even as the Stop\'s controls change the field\'s width', async() => {
    const {effect, say, field} = mount();
    const sweeps = () => field.querySelectorAll(`.${textRevealStyles.sweepBand}`).length;
    resize(400);
    say('hello there');
    await vi.advanceTimersByTimeAsync(1200);
    effect.fade();
    resize(360);
    await vi.advanceTimersByTimeAsync(100);
    expect(sweeps()).toBe(1);
    expect(field.querySelectorAll(`.${textRevealStyles.sweepWindow}`)).toHaveLength(3);
  });

  test('a width changed while words come in puts them in place at once; no sheen is drawn without a Stop', async() => {
    const {say, field} = mount();
    resize(400);
    say('hello there');
    await vi.advanceTimersByTimeAsync(20);
    expect(masked().length).toBeGreaterThan(0);
    resize(360);
    expect(masked()).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(field.querySelectorAll(`.${textRevealStyles.sweepBand}`)).toHaveLength(0);
  });

  test('restarts within the fade leave one light at most, none after the end', async() => {
    const {effect, field} = mount();
    const lights = () => field.querySelectorAll(`.${composerLightStyles.halo}`).length;
    for(let i = 0; i < 3; ++i) {
      effect.fade();
      await vi.advanceTimersByTimeAsync(50);
      effect.start();
      expect(lights()).toBeLessThanOrEqual(1);
    }

    effect.dispose();
    expect(lights()).toBe(0);
  });

  test('let go of, or gone, nothing is hidden at once', async() => {
    const {effect, say} = mount();
    say('one two three');
    await vi.advanceTimersByTimeAsync(20);
    say('four five six');
    await vi.advanceTimersByTimeAsync(20);
    expect(masked().length).toBeGreaterThan(0);
    effect.settle();
    expect(masked()).toEqual([]);

    say('seven eight');
    await vi.advanceTimersByTimeAsync(20);
    expect(masked().length).toBeGreaterThan(0);
    effect.dispose();
    expect(CSS.highlights.has('tg-mask')).toBe(false);
  });

  test('a style changed between two writes is drawn by the second write\'s copies', async() => {
    let fontSize = '16px';
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({fontSize, color: 'red', direction: 'ltr'}) as CSSStyleDeclaration);
    const {say, field} = mount();
    const sizes = () => [...field.querySelectorAll<HTMLElement>('span')].map((span) => span.style.fontSize).filter(Boolean);
    say('one two');
    await vi.advanceTimersByTimeAsync(300);
    expect(sizes()).toContain('16px');

    fontSize = '24px';
    say('three four');
    await vi.advanceTimersByTimeAsync(300);
    expect(sizes()).toContain('24px');
  });

  test('past the expanded composer\'s height, the caret is scrolled clear of its bottom toolbar', async() => {
    const {editor, input} = mountEditor();
    const field = document.createElement('div');
    field.className = 'new-message-wrapper is-expanded';
    const toolbar = document.createElement('div');
    toolbar.className = 'message-input-editor-toolbar-bottom';
    field.append(input, toolbar);
    document.body.append(field);
    input.getBoundingClientRect = () => new DOMRect(0, 0, 500, 300);
    toolbar.getBoundingClientRect = () => new DOMRect(0, 244, 500, 56);
    let scrollTop = 0;
    Object.defineProperties(input, {
      scrollHeight: {get: () => 1000},
      clientHeight: {get: () => 300},
      scrollTop: {get: () => scrollTop, set: (value: number) => scrollTop = value}
    });
    editor.getCaretCoords = () => ({top: 250, bottom: 270});
    const effect = new DictationEffect({
      field,
      textBox: field,
      input,
      holdHeight: () => {}
    });
    cleanup.push(() => {
      effect.dispose();
      field.remove();
    });
    effect.start();
    new DictationWriter(editor, undefined, (write) => effect.write(write)).update(editor, '', 'one two');
    await vi.advanceTimersByTimeAsync(50);
    expect(scrollTop).toBe(26);
  });
});

describe('dictation text: what comes in, as iOS has it', () => {
  test('a change comes in from the start of the first word it changed', () => {
    expect(getRewindPoint('the cat', 'the cap')).toBe(4);
    expect(getRewindPoint('hel', 'hello')).toBe(0);
    expect(getRewindPoint('hello', 'hello there')).toBe(5);
    expect(getRewindPoint('one two', 'one two')).toBe(7);
    expect(getRewindPoint('', 'one')).toBe(0);
  });

  test('in a script written without spaces, only the word the change starts in comes in again, not the whole run', () => {
    expect(getRewindPoint('今天', '今天天气很好')).toBe(2);
    expect(getRewindPoint('今天天', '今天天气很好')).toBe(2);
    expect(getRewindPoint('สวัสดี', 'สวัสดีครับ')).toBe(6);
  });

  test('a burst within three quarters of a second, at most 60 ms apart; a single word at once', () => {
    expect(getDictationStagger(1)).toBe(0);
    expect(getDictationStagger(5)).toBe(60);
    expect(getDictationStagger(25)).toBe(30);
  });

  test('only the last word of the provisional tail is dimmed', () => {
    expect(getVolatileWord('one two three', 4)).toEqual({start: 8, end: 13});
    expect(getVolatileWord('one two three', 13)).toBeUndefined();
  });

  test('the palette falls back to Telegram blue for a colourless accent', () => {
    expect(getDictationPalette([255, 255, 255], true).base).toEqual([0x3e, 0x88, 0xf7]);
    expect(getDictationPalette([51, 144, 236], false).base).toEqual([51, 144, 236]);
  });
});

describe('dictation text: the words drawn coming in', () => {
  let level: number;
  let root: HTMLElement;
  let node: Text;
  const masked = () => [...(CSS.highlights.get('tg-mask') as unknown as Set<Range> || [])].map((range) => range.toString());
  const dimmed = () => [...(CSS.highlights.get('tg-volatile') as unknown as Set<Range> || [])].map((range) => range.toString());

  beforeEach(() => {
    level = 2;
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance']});
    vi.spyOn(liteMode, 'getAnimationLevel').mockImplementation(() => level as 0 | 1 | 2);
    const animation = () => ({finished: new Promise(() => {}), cancel: () => {}, currentTime: 0}) as unknown as Animation;
    Object.assign(Element.prototype, {animate: vi.fn(animation), getAnimations: () => [] as Animation[]});
    const rect = () => new DOMRect(10, 10, 30, 16);
    // * jsdom lays nothing out: every word is laid out, in sight
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(() => [rect()] as unknown as DOMRectList);
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(rect);
    root = document.createElement('div');
    root.getBoundingClientRect = () => new DOMRect(0, 0, 500, 200);
    node = document.createTextNode('');
    root.append(node);
    document.body.append(root);
  });

  afterEach(async() => {
    // * a frame asked for and not drawn would hold the next test's
    await vi.runOnlyPendingTimersAsync();
    root.remove();
    delete (Element.prototype as any).animate;
    delete (Element.prototype as any).getAnimations;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function mount(onIdle?: () => void) {
    const effect = new DictationTextEffect({
      root,
      getTextRanges: (start, end) => {
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, end);
        return [range];
      }
    }, {onIdle});
    const write = (text: string, volatileFrom?: number) => {
      node.data = text;
      effect.update(text, {volatileFrom});
    };
    return {effect, write};
  }

  const groups = () => [...root.querySelectorAll<HTMLElement>(`.${textRevealStyles.group}`)];

  test('a new word is hidden at once, drawn in four pictures, its own glyphs back once it has come into focus (320 ms) and cooled (800 ms)', async() => {
    const idle = vi.fn();
    const {effect, write} = mount(idle);
    write('hello');
    expect(masked()).toEqual(['hello']);
    await vi.advanceTimersByTimeAsync(20);
    const [group] = groups();
    expect(group.querySelectorAll(`.${textRevealStyles.window}`)).toHaveLength(3);
    expect(group.querySelectorAll(`.${textRevealStyles.stray}`).length).toBeGreaterThan(0);
    expect(group.querySelector(`.${textRevealStyles.dictationWord}`)).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1080);
    expect(masked()).toEqual(['hello']);
    expect(groups()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(40);
    expect(masked()).toEqual([]);
    expect(groups()).toHaveLength(0);
    expect(idle).toHaveBeenCalled();
    expect(effect.isBusy).toBe(false);
    effect.dispose();
  });

  test('in Document PiP, the tab under it hidden, the words are drawn in the PiP window\'s frames', async() => {
    const {windows, run} = tabAndWindow();
    setAppWindow(windows.other!);
    onTestFinished(leaveWindows);
    const {effect, write} = mount();
    write('hello');
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()).toHaveLength(0);
    run.other();
    expect(groups()).toHaveLength(1);
    effect.dispose();
  });

  test('Chinese said on: the words written before are neither drawn nor measured again, only the new ones', async() => {
    const {effect, write} = mount();
    write('今天');
    await vi.advanceTimersByTimeAsync(20);
    const measured = vi.mocked(Range.prototype.getClientRects);
    measured.mockClear();
    write('今天天气很好');
    expect(masked().join('')).toBe('今天天气很好');
    await vi.advanceTimersByTimeAsync(20);
    const texts = measured.mock.contexts.map((range) => (range as Range).toString());
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.every((text) => !text.includes('今'))).toBe(true);
    effect.dispose();
  });

  test('a word of a joining script comes in whole, without stray letters', async() => {
    const {effect, write} = mount();
    write('مرحبا');
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()[0].querySelector(`.${textRevealStyles.stray}`)).toBeNull();
    expect(groups()[0].textContent).toBe('مرحبا'.repeat(4));
    effect.dispose();
  });

  test('each picture of a word\'s strip is the word\'s width, put by its left edge: a short right-to-left word is not cut', async() => {
    const {effect, write} = mount();
    write('שלום');
    await vi.advanceTimersByTimeAsync(20);
    const frames = [...groups()[0].querySelectorAll<HTMLElement>(`.${textRevealStyles.window} > .${textRevealStyles.picture} > .${textRevealStyles.picture}`)];
    expect(frames.length).toBeGreaterThan(3);
    for(const frame of frames) {
      expect(frame.style.width).toBe('30px');
      expect(frame.style.right).toBe('auto');
    }
    effect.dispose();
  });

  test('a revision replays from the word it changed; the words before it go on as they were', async() => {
    const {effect, write} = mount();
    write('the cat');
    await vi.advanceTimersByTimeAsync(20);
    const [the] = groups();
    write('the cap sat');
    expect(masked()).toEqual(expect.arrayContaining(['the', 'cap', 'sat']));
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()[0]).toBe(the);
    expect(groups()).toHaveLength(3);
    effect.dispose();
  });

  test('a text of both directions: a change may reorder the run before it, so the words in flight settle where they stand', async() => {
    const {effect, write} = mount();
    write('see שלום');
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()).toHaveLength(2);
    write('see שלום עולם');
    expect(masked()).toEqual(['עולם']);
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()).toHaveLength(1);
    write('one');
    await vi.advanceTimersByTimeAsync(20);
    write('one two');
    expect(masked()).toEqual(['one', 'two']);
    effect.dispose();
  });

  test('the provisional word dimmed, the glyphs and their copy alike; and not once it is final', async() => {
    const {effect, write} = mount();
    write('one two', 0);
    expect(dimmed()).toEqual(['two']);
    await vi.advanceTimersByTimeAsync(20);
    expect(groups().map((group) => group.classList.contains(textRevealStyles.volatile))).toEqual([false, true]);
    write('one two', 7);
    expect(dimmed()).toEqual([]);
    expect(groups().some((group) => group.classList.contains(textRevealStyles.volatile))).toBe(false);
    effect.dispose();
  });

  test('a cancel gives every glyph back at once; dispose leaves nothing', async() => {
    const {effect, write} = mount();
    write('one two three');
    await vi.advanceTimersByTimeAsync(20);
    expect(masked().length).toBe(3);
    effect.cancel();
    expect(masked()).toEqual([]);
    expect(groups()).toHaveLength(0);
    write('four');
    effect.dispose();
    expect(CSS.highlights.has('tg-mask')).toBe(false);
    expect(root.querySelector(`.${textRevealStyles.layer}`)).toBeNull();
  });

  test('a change of many words: the last DICTATION_MAX_WORDS in sight, all in by the batch\'s own stagger', async() => {
    level = 1;
    const {effect, write} = mount();
    write(Array.from({length: 200}, (_, i) => `w${i}`).join(' '));
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()).toHaveLength(DICTATION_MAX_WORDS);
    expect(groups()[0].textContent).toBe(`w${200 - DICTATION_MAX_WORDS}`);
    await vi.advanceTimersByTimeAsync((DICTATION_MAX_WORDS - 1) * Math.min(60, 750 / DICTATION_MAX_WORDS) + 150);
    expect(groups()).toHaveLength(0);
    expect(masked()).toEqual([]);
    effect.dispose();
  });

  test('results coming in before the last settled: never more than DICTATION_MAX_WORDS in flight, the oldest just there', async() => {
    level = 1;
    const {effect, write} = mount();
    const words = (from: number, to: number) => Array.from({length: to - from}, (_, i) => `w${from + i}`);
    write(words(0, 40).join(' '));
    await vi.advanceTimersByTimeAsync(20);
    write(words(0, 80).join(' '));
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()).toHaveLength(DICTATION_MAX_WORDS);
    expect(groups()[0].textContent).toBe(`w${80 - DICTATION_MAX_WORDS}`);
    expect(masked()).not.toContain('w0');
    effect.dispose();
  });

  test('reduced: a fade where it stands (150 ms); off: the words are just there', async() => {
    level = 1;
    const {effect, write} = mount();
    write('one');
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()[0].querySelector(`.${textRevealStyles.stray}`)).toBeNull();
    await vi.advanceTimersByTimeAsync(150);
    expect(masked()).toEqual([]);
    level = 0;
    write('one two');
    expect(masked()).toEqual([]);
    effect.dispose();
  });

  test('the stop sweep crosses once, 1.15 s, 50 ms after; none below the full level', async() => {
    const {effect, write} = mount();
    write('one two');
    await vi.advanceTimersByTimeAsync(1200);
    const animate = vi.mocked(Element.prototype.animate);
    animate.mockClear();
    effect.sweep();
    expect(effect.isBusy).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    const crossing = animate.mock.calls.find(([, options]) => (options as KeyframeAnimationOptions).duration === 1150);
    expect(crossing).toBeDefined();
    expect(root.querySelector(`.${textRevealStyles.sweepBand}`)).not.toBeNull();
    effect.cancel();
    expect(root.querySelector(`.${textRevealStyles.sweepBand}`)).toBeNull();

    level = 1;
    effect.sweep();
    await vi.advanceTimersByTimeAsync(100);
    expect(root.querySelector(`.${textRevealStyles.sweepBand}`)).toBeNull();
    effect.dispose();
  });
});

describe('dictation light: iOS\'s model', () => {
  const rect = {x: 0, y: 0, width: 200, height: 40};

  test('the outline runs clockwise from the middle of the right edge', () => {
    expect(getOutlinePoint(rect, 20, 0)).toMatchObject({x: 200, y: 20, nx: 1, ny: 0});
    const bottom = getOutlinePoint(rect, 20, .25);
    expect(bottom.ny).toBeCloseTo(1);
    expect(bottom.y).toBeCloseTo(40);
    const left = getOutlinePoint(rect, 20, .5);
    expect(left.x).toBeCloseTo(0);
    expect(left.y).toBeCloseTo(20);
    expect(getNearestOutlinePosition(rect, 20, 260, 20)).toBe(0);
  });

  test('the voice rises at 14 a second and falls at 3.5; the light comes up at 5 and goes at 2.4', () => {
    const model = new DictationGlowModel();
    model.isListening = true;
    model.targetLevel = 1;
    model.advance(.05);
    expect(model.level).toBeCloseTo(.7);
    expect(model.presence).toBeCloseTo(.25);
    model.targetLevel = 0;
    model.advance(.1);
    expect(model.level).toBeCloseTo(.7 * .65);
    model.isListening = false;
    const presence = model.presence;
    model.advance(.1);
    expect(model.presence).toBeCloseTo(presence * .76);
  });

  test('three lights; the third appears after .9 s on the far side; the intro eases in over 180 ms', () => {
    const model = new DictationGlowModel();
    model.start({x: 0, y: 0}, 0);
    model.advance(.09);
    const lights = model.getLights(rect, 20);
    expect(lights[2]).toBeGreaterThan(0);
    expect(lights[2]).toBeLessThan(1 * (.78) * .51);
    expect(lights[10]).toBe(0);
    for(let i = 0; i < 10; ++i) model.advance(.1);
    expect(model.getLights(rect, 20)[10]).toBeGreaterThan(0);
  });

  test('the wave lasts .85 s', () => {
    const model = new DictationGlowModel();
    model.start({x: 0, y: 0}, 0);
    for(let i = 0; i < 4; ++i) model.advance(.1);
    model.advance(.025);
    expect(model.wave).toBeCloseTo(.5);
    for(let i = 0; i < 5; ++i) model.advance(.1);
    expect(model.wave).toBe(-1);
  });

  test('without WebGL: a plain halo, gone when stopped; nothing with animations off', async() => {
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(2);
    const animation = () => ({finished: Promise.resolve(), cancel: () => {}, currentTime: 0}) as unknown as Animation;
    Object.assign(Element.prototype, {animate: animation, getAnimations: () => [] as Animation[]});
    const host = document.createElement('div');
    document.body.append(host);
    const glow = new DictationGlow(host, {shape: 'composer'});
    glow.start();
    expect(host.querySelectorAll(`.${composerLightStyles.halo}`)).toHaveLength(1);
    await glow.stop();
    expect(host.querySelectorAll(`.${composerLightStyles.halo}`)).toHaveLength(0);

    vi.mocked(liteMode.getAnimationLevel).mockReturnValue(0);
    const off = new DictationGlow(host, {shape: 'card'});
    off.start();
    expect(host.childElementCount).toBe(0);
    await off.stop();
    host.remove();
    delete (Element.prototype as any).animate;
    delete (Element.prototype as any).getAnimations;
    vi.restoreAllMocks();
  });
});
