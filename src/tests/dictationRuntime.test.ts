// @vitest-environment ./src/tests/domEnv.ts
import {
  useChatInputEditorHarness,
  typeTextThroughEditorView,
  TiptapEditorInternals
} from '@/tests/helpers/chatInputEditorHarness';
import {androidEnv, chromiumEnv} from '@/tests/mocks/userAgent';
import {FakeSpeechRecognition, useFakeSpeechRecognition} from '@/tests/helpers/fakeSpeechRecognition';
import DictationWriter from '@components/chat/dictation/dictationWriter';
import formatDictation, {getUnfinishedCommand} from '@lib/dictation/spokenPunctuation';
import {
  canRecognizeOnGoogleServers,
  getLocalSpeechRecognition,
  getSpeechAvailability,
  getSpeechLanguageCandidates,
  getSpeechLanguages,
  getSpeechLanguagesAvailability,
  startSpeechRecognition
} from '@lib/dictation/speechRecognition';
import type {ChatInputEditor} from '@components/chat/inputEditor/types';

const formatDictation_ = (lang: string) => (text: string, before: string, after: string) => formatDictation(text, before, lang, after);

describe('dictation: typing what is said into the composer', () => {
  const {mountEditor} = useChatInputEditorHarness();
  const text = (editor: ChatInputEditor) => editor.getRichValue(false, false).value;

  function mountWithText(value: string) {
    const {editor, input} = mountEditor();
    editor.setTextWithEntities(value);
    editor.focusAtEnd();
    return {editor, input, tiptap: (editor as TiptapEditorInternals).editor};
  }

  test('provisional text follows the speech in place; each final phrase is one Undo step', () => {
    const {editor} = mountWithText('Hello');
    const writer = new DictationWriter(editor);

    expect(writer.update(editor, '', 'how')).toBe(true);
    expect(text(editor)).toBe('Hello how');
    expect(writer.update(editor, '', 'how are')).toBe(true);
    expect(text(editor)).toBe('Hello how are');
    expect(writer.update(editor, 'how are you?', '')).toBe(true);
    expect(text(editor)).toBe('Hello how are you?');
    expect(writer.update(editor, '', 'fine')).toBe(true);
    expect(writer.update(editor, 'Fine, thanks.', 'and')).toBe(true);
    expect(text(editor)).toBe('Hello how are you? Fine, thanks. and');
    expect(writer.commit(editor)).toBe(true);
    expect(text(editor)).toBe('Hello how are you? Fine, thanks. and');

    expect(editor.undo()).toBe(true);
    expect(text(editor)).toBe('Hello how are you? Fine, thanks.');
    expect(editor.undo()).toBe(true);
    expect(text(editor)).toBe('Hello how are you?');
    expect(editor.undo()).toBe(true);
    expect(text(editor)).toBe('Hello');
  });

  test('a joined syllable goes on from the text before it with no space, final or provisional', () => {
    const {editor} = mountWithText('');
    const writer = new DictationWriter(editor, formatDictation_('km'));
    writer.update(editor, 'សួ', '');
    writer.update(editor, 'ស្តី', '', false, {final: true});
    expect(text(editor)).toBe('សួស្តី');

    const {editor: other} = mountWithText('');
    const otherWriter = new DictationWriter(other, formatDictation_('km'));
    otherWriter.update(other, 'សួ', '');
    otherWriter.update(other, '', 'ស្តី', false, {interim: true});
    expect(text(other)).toBe('សួស្តី');
    otherWriter.update(other, 'ស្តី', '', false, {final: true});
    expect(text(other)).toBe('សួស្តី');
    otherWriter.update(other, 'ល', '');
    expect(text(other)).toBe('សួស្តី ល');
  });

  test('committing the provisional text keeps its join with the text before it', () => {
    const {editor} = mountWithText('');
    const writer = new DictationWriter(editor, formatDictation_('km'));
    writer.update(editor, 'សួ', '');
    writer.update(editor, '', 'ស្តី', false, {interim: true});
    expect(text(editor)).toBe('សួស្តី');
    writer.commit(editor);
    expect(text(editor)).toBe('សួស្តី');
  });

  test('is separated from the text before it by one space', () => {
    const {editor} = mountWithText('');
    const writer = new DictationWriter(editor);
    writer.update(editor, 'Hello', '');
    expect(text(editor)).toBe('Hello');

    const {editor: afterSpace} = mountWithText('Hi ');
    const afterSpaceWriter = new DictationWriter(afterSpace);
    afterSpaceWriter.update(afterSpace, 'there', '');
    expect(text(afterSpace)).toBe('Hi there');
  });

  describe('said in front of a word', () => {
    function mountBeforeWord(value: string, word: string) {
      const context = mountWithText(value);
      const at = value.indexOf(word) + 1;
      context.tiptap.commands.setTextSelection(at);
      return context;
    }

    const writerIn = (editor: ChatInputEditor, lang: string) => new DictationWriter(
      editor,
      (text, before, after) => formatDictation(text, before, lang, after)
    );

    test('stays apart from it by one space, at every step and with every format', () => {
      const {editor} = mountBeforeWord('Hello world', 'world');
      const writer = writerIn(editor, 'en-US');
      writer.update(editor, '', 'de');
      expect(text(editor)).toBe('Hello de world');
      writer.update(editor, '', 'dear');
      expect(text(editor)).toBe('Hello dear world');
      writer.update(editor, 'dear', '');
      expect(text(editor)).toBe('Hello dear world');
      writer.update(editor, 'friend', '');
      expect(text(editor)).toBe('Hello dear friend world');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('Hello dear world');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('Hello world');

      const {editor: plain} = mountBeforeWord('Hello world', 'world');
      new DictationWriter(plain).update(plain, 'dear', '');
      expect(text(plain)).toBe('Hello dear world');
    });

    test('clearing the provisional text never takes the space before the word: not after an empty interim, not on stop', () => {
      const {editor} = mountBeforeWord('Hello world', 'world');
      const writer = writerIn(editor, 'en-US');
      writer.update(editor, 'dear', '');
      writer.update(editor, '', 'friend');
      expect(text(editor)).toBe('Hello dear friend world');
      writer.update(editor, '', '');
      expect(text(editor)).toBe('Hello dear world');
      expect(writer.commit(editor)).toBe(true);
      expect(text(editor)).toBe('Hello dear world');
    });

    test('the space before the word is the next result\'s to take back: a comma goes right after the last word', () => {
      const {editor} = mountBeforeWord('Hello world', 'world');
      const writer = writerIn(editor, 'en-US');
      writer.update(editor, 'dear', '');
      expect(text(editor)).toBe('Hello dear world');
      writer.update(editor, 'comma friend', '');
      expect(text(editor)).toBe('Hello dear, friend world');
      expect(writer.commit(editor)).toBe(true);
      expect(text(editor)).toBe('Hello dear, friend world');
    });

    test('a dictated line break is never taken back as the space before the word', () => {
      const {editor} = mountWithText('Note');
      const writer = writerIn(editor, 'en-US');
      writer.update(editor, 'one new line', '');
      expect(text(editor)).toBe('Note one\n');
      writer.update(editor, 'two', '');
      expect(text(editor)).toBe('Note one\nTwo');
      expect(writer.commit(editor)).toBe(true);
      expect(text(editor)).toBe('Note one\nTwo');
    });

    test('a full stop after it does not re-case the text that was there', () => {
      const {editor} = mountBeforeWord('Hello world', 'world');
      const writer = writerIn(editor, 'en-US');
      writer.update(editor, 'dear', '');
      writer.update(editor, 'period', '');
      expect(text(editor)).toBe('Hello dear. world');
    });

    test('the space stays as written when the dictation ends, or a result has no text', () => {
      const {editor} = mountBeforeWord('Hello world', 'world');
      const writer = writerIn(editor, 'en-US');
      writer.update(editor, 'dear', '');
      writer.update(editor, '', '');
      expect(text(editor)).toBe('Hello dear world');
      expect(writer.commit(editor)).toBe(true);
      expect(text(editor)).toBe('Hello dear world');
    });

    test('not in a language written without spaces', () => {
      const {editor} = mountBeforeWord('world', 'world');
      writerIn(editor, 'zh-CN').update(editor, '你好', '');
      expect(text(editor)).toBe('你好world');
    });

    test('nor in front of a space or a mark', () => {
      const {editor} = mountBeforeWord('Hello , world', ',');
      writerIn(editor, 'en-US').update(editor, 'dear', '');
      expect(text(editor)).toBe('Hello dear, world');
    });
  });

  test('goes at the end of a field nobody has put the caret in', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('Draft');
    const writer = new DictationWriter(editor);
    writer.update(editor, 'continued', '');
    expect(text(editor)).toBe('Draft continued');
  });

  test('replaces a selection once words come, and Undo brings the selection back', () => {
    const {editor, tiptap} = mountWithText('Hello world');
    tiptap.commands.setTextSelection({from: 7, to: 12});
    const writer = new DictationWriter(editor);

    expect(writer.update(editor, '', '')).toBe(true);
    expect(text(editor)).toBe('Hello world');

    writer.update(editor, '', 'ther');
    writer.update(editor, 'there', '');
    expect(text(editor)).toBe('Hello there');
    editor.undo();
    expect(text(editor)).toBe('Hello ');
    editor.undo();
    expect(text(editor)).toBe('Hello world');
  });

  test('stops writing once the person types, moves the caret or another editor takes over', () => {
    const {editor, tiptap} = mountWithText('Note');
    const writer = new DictationWriter(editor);
    writer.update(editor, '', 'one');
    typeTextThroughEditorView(tiptap, '!');
    expect(writer.update(editor, '', 'one two')).toBe(false);
    expect(writer.commit(editor)).toBe(false);
    expect(text(editor)).toBe('Note one!');

    const moved = mountWithText('Note');
    const movedWriter = new DictationWriter(moved.editor);
    movedWriter.update(moved.editor, 'one', '');
    moved.tiptap.commands.setTextSelection(2);
    expect(movedWriter.update(moved.editor, 'two', '')).toBe(false);
    expect(text(moved.editor)).toBe('Note one');

    const replaced = mountWithText('Note');
    const replacedWriter = new DictationWriter(replaced.editor);
    expect(replacedWriter.update(mountWithText('Other').editor, 'one', '')).toBe(false);
    expect(text(replaced.editor)).toBe('Note');
  });

  test('formats each phrase against the field\'s text before it, the provisional one too', () => {
    const {editor} = mountWithText('');
    const writer = new DictationWriter(editor, (text, before) => formatDictation(text, before, 'ru'));
    writer.update(editor, '', 'привет запятая');
    expect(text(editor)).toBe('Привет,');
    writer.update(editor, 'привет запятая', 'как');
    expect(text(editor)).toBe('Привет, как');
    writer.update(editor, 'как дела', 'вопросительный знак');
    expect(text(editor)).toBe('Привет, как дела?');
    writer.commit(editor);
    writer.update(editor, 'новая строка пока', '');
    expect(text(editor)).toBe('Привет, как дела?\nПока');
  });

  test('hands over all it typed, and swaps it for a corrected text as one more Undo step', () => {
    vi.useFakeTimers({toFake: ['Date']});
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const {editor, tiptap} = mountWithText('Note');
    const writer = new DictationWriter(editor);
    writer.update(editor, 'one two', '');
    writer.update(editor, 'three', 'four');
    expect(writer.getDictated(editor)).toBeUndefined();
    writer.commit(editor);
    expect(writer.getDictated(editor)).toEqual({text: ' one two three four', before: 'Note'});

    expect(writer.replaceDictated(editor, ' one, two. Three four.')).toBe(true);
    expect(text(editor)).toBe('Note one, two. Three four.');
    editor.undo();
    expect(text(editor)).toBe('Note one two three four');
    editor.redo();

    typeTextThroughEditorView(tiptap, '!');
    expect(writer.getDictated(editor)).toBeUndefined();
    expect(writer.replaceDictated(editor, ' anything')).toBe(false);
    expect(text(editor)).toBe('Note one, two. Three four.!');
  });

  test('leaves the focus where it is', async() => {
    const {editor, input} = mountWithText('Focus');
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    // * jsdom moves no focus to a contenteditable, so what is watched is the call that would
    const focus = vi.spyOn(input, 'focus');

    const writer = new DictationWriter(editor);
    writer.update(editor, '', 'stays');
    writer.update(editor, 'stays', 'there');
    writer.commit(editor);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(text(editor)).toBe('Focus stays there');
    expect(focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
    button.remove();
  });

  test('tells what it typed once for each result, however many steps that took, with its text before and after', () => {
    const {editor} = mountWithText('Note:\nfirst line');
    const writes: {before: string, after: string, text: string}[] = [];
    const writer = new DictationWriter(editor, undefined, ({editor, from, to, before, after}) => {
      writes.push({before, after, text: editor.getDocumentText(from, to)});
    });

    writer.update(editor, '', 'one');
    writer.update(editor, '', 'one tw');
    writer.update(editor, 'one two', 'three');
    writer.commit(editor);
    expect(writes).toEqual([
      {before: '', after: ' one', text: ' one'},
      {before: ' one', after: ' one tw', text: ' one tw'},
      {before: ' one tw', after: ' one two three', text: ' one two three'},
      {before: ' one two three', after: ' one two three', text: ' one two three'}
    ]);

    writes.length = 0;
    expect(writer.replaceDictated(editor, ' One, two, three.')).toBe(true);
    expect(writes).toEqual([{before: ' one two three', after: ' One, two, three.', text: ' One, two, three.'}]);

    const ranges = editor.getDocumentTextRanges(writer['start'], writer['to'], 1, 4);
    expect(ranges.map((range) => range.toString()).join('')).toBe('One');
  });

  describe('a command said across two final results', () => {
    const writerIn = (editor: ChatInputEditor, lang: string) => new DictationWriter(
      editor,
      (text, before, after) => formatDictation(text, before, lang, after),
      undefined,
      (text) => getUnfinishedCommand(text, lang)
    );

    test('is still a command; the words it went on from are typed again with the result that ends it', () => {
      const {editor} = mountWithText('');
      const writer = writerIn(editor, 'en-US');
      writer.update(editor, 'one new', '');
      expect(text(editor)).toBe('One new');
      writer.update(editor, 'line two', '');
      expect(text(editor)).toBe('One\nTwo');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('One new');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('');
    });

    test('the longer command wins over the shorter one it starts with', () => {
      const {editor} = mountWithText('');
      const writer = writerIn(editor, 'ru-RU');
      writer.update(editor, 'привет точка с', '');
      writer.update(editor, 'запятой как дела', '');
      expect(text(editor)).toBe('Привет; как дела');
    });

    test('words a command may go on from stay as they are when nothing more is said', () => {
      const {editor} = mountWithText('');
      const writer = writerIn(editor, 'en-US');
      writer.update(editor, 'one new', 'line');
      expect(writer.commit(editor)).toBe(true);
      expect(text(editor)).toBe('One\n');

      const other = mountWithText('');
      const stopped = writerIn(other.editor, 'en-US');
      stopped.update(other.editor, 'one new', '');
      expect(stopped.commit(other.editor)).toBe(true);
      expect(text(other.editor)).toBe('One new');
      const next = writerIn(other.editor, 'en-US');
      next.update(other.editor, 'line two', '');
      expect(text(other.editor)).toBe('One new line two');
    });

    test('in a language written without spaces, results follow one another with none', () => {
      const {editor} = mountWithText('');
      const writer = writerIn(editor, 'zh-CN');
      writer.update(editor, '今天', '');
      writer.update(editor, '天气很好', '');
      expect(text(editor)).toBe('今天天气很好');
    });
  });

  test('what it writes reaches the chat\'s input handling as the person\'s typing, not as a structural change', async() => {
    const {editor, input} = mountWithText('Note');
    const events: Event[] = [];
    input.addEventListener('input', (e) => events.push(e));
    const writer = new DictationWriter(editor);
    writer.update(editor, '', 'one');
    writer.update(editor, '', 'one two');
    writer.update(editor, 'one two', 'three');
    writer.commit(editor);
    await Promise.resolve();
    expect(events.length).toBeGreaterThan(0);
    for(const event of events) {
      expect((event as any).chatInputEditorUserInput).toBe(true);
      expect((event as any).chatInputEditorStructuralChange).toBeUndefined();
    }

    events.length = 0;
    editor.focusAtEnd(false);
    editor.replaceSelection('x');
    await Promise.resolve();
    expect((events[events.length - 1] as any).chatInputEditorStructuralChange).toBe(true);
    expect((events[events.length - 1] as any).chatInputEditorUserInput).toBeUndefined();
  });

  describe('in the history, all in the same moment', () => {
    beforeEach(() => {
      vi.useFakeTimers({toFake: ['Date']});
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    test('the provisional words alone are a step Undo takes back', () => {
      const {editor} = mountWithText('');
      const writer = new DictationWriter(editor);
      writer.update(editor, '', 'Hello');
      expect(editor.canUndo()).toBe(true);
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('');
    });

    test('a result revised and then final is one step, and whatever changes the field after it another', () => {
      const {editor} = mountWithText('');
      const writer = new DictationWriter(editor);
      writer.update(editor, 'Hello', 'wor');
      writer.update(editor, '', 'world');
      writer.update(editor, 'world', '');
      expect(text(editor)).toBe('Hello world');
      editor.replaceSelection('😀');
      expect(text(editor)).toBe('Hello world😀');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('Hello world');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('Hello');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('');
    });

    test('the text heard anew, written batch after batch, is one step; what is said after it another', () => {
      const {editor} = mountWithText('Note:');
      const writer = new DictationWriter(editor);
      writer.update(editor, 'privet', '');
      writer.update(editor, '', 'kak');
      writer.rewrite(editor, '', '');
      expect(text(editor)).toBe('Note:');
      writer.rewrite(editor, 'Привет', 'как');
      expect(text(editor)).toBe('Note: Привет как');
      writer.rewrite(editor, 'Привет, как дела?', '');
      expect(text(editor)).toBe('Note: Привет, как дела?');
      writer.update(editor, 'Хорошо.', '');
      expect(text(editor)).toBe('Note: Привет, как дела? Хорошо.');

      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('Note: Привет, как дела?');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('Note: privet kak');
    });

    test('heard anew with nothing typed before: its batches are one step too', () => {
      const {editor} = mountWithText('');
      const writer = new DictationWriter(editor);
      writer.rewrite(editor, 'Привет', '');
      writer.rewrite(editor, 'Привет, мир.', '');
      expect(text(editor)).toBe('Привет, мир.');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('');
    });

    test('an edit while words are provisional comes after them', () => {
      const {editor, tiptap} = mountWithText('');
      const writer = new DictationWriter(editor);
      writer.update(editor, 'One', 'two');
      typeTextThroughEditorView(tiptap, '!');
      expect(text(editor)).toBe('One two!');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('One two');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('One');
      expect(editor.undo()).toBe(true);
      expect(text(editor)).toBe('');
    });
  });

  test('the person typing after the last result is an Undo step of its own', () => {
    vi.useFakeTimers({toFake: ['Date']});
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const {editor, tiptap} = mountWithText('');
    const writer = new DictationWriter(editor);
    writer.update(editor, 'Hello', '');
    expect(writer.commit(editor)).toBe(true);
    typeTextThroughEditorView(tiptap, '!');
    expect(text(editor)).toBe('Hello!');
    editor.undo();
    expect(text(editor)).toBe('Hello');
    editor.undo();
    expect(text(editor)).toBe('');
  });

  test('a line break in a heading leaves the caret after it: the phrase said is there once', () => {
    const {editor, tiptap} = mountWithText('');
    tiptap.commands.setContent({type: 'doc', content: [{type: 'heading', attrs: {level: 2}, content: [{type: 'text', text: 'T'}]}]});
    tiptap.commands.setTextSelection(2);
    const writer = new DictationWriter(editor, (said, before, after) => formatDictation(said, before, 'en-US', after));
    expect(writer.update(editor, 'one new line two', '')).toBe(true);
    expect(writer.update(editor, '', 'three')).toBe(true);
    expect(writer.update(editor, 'three', '')).toBe(true);
    expect(writer.commit(editor)).toBe(true);
    const heading = tiptap.state.doc.firstChild!;
    expect(heading.type.name).toBe('heading');
    expect(heading.textBetween(0, heading.content.size, '', '|')).toBe('T one|Two three');
  });
});

describe('dictation: the browser recognizer', () => {
  const browser = useFakeSpeechRecognition();
  afterEach(() => {
    androidEnv.isAndroid = false;
    chromiumEnv.version = undefined;
  });

  test('is offered only where the browser can recognise on the device', () => {
    expect(getLocalSpeechRecognition()).toBe(FakeSpeechRecognition);

    delete (globalThis as any).SpeechRecognition;
    (globalThis as any).webkitSpeechRecognition = class extends EventTarget {};
    expect(getLocalSpeechRecognition()).toBeUndefined();

    delete (globalThis as any).webkitSpeechRecognition;
    expect(getLocalSpeechRecognition()).toBeUndefined();
  });

  test('is never asked in an embedder whose renderer it would kill', async() => {
    const chrome = browser.userAgent;
    for(const ua of [chrome.replace('Chrome/', 'HeadlessChrome/'), chrome + ' tweb/1.0 Electron/38.2.0']) {
      browser.userAgent = ua;
      expect(getLocalSpeechRecognition()).toBeUndefined();
      expect(await getSpeechAvailability('en-US')).toBe('unavailable');
    }

    browser.userAgent = chrome;
    const scope = globalThis as typeof globalThis & {ferdium?: {setBadge: () => void}};
    scope.ferdium = {setBadge: vi.fn()};
    try {
      expect(await getSpeechLanguagesAvailability(['en-US'])).toEqual({onDevice: [], server: []});
      expect(FakeSpeechRecognition.available).not.toHaveBeenCalled();
    } finally {
      delete scope.ferdium;
    }
  });

  test('is never asked in the headless shell dressed as desktop Chrome', async() => {
    browser.brands = [{brand: 'HeadlessChrome'}, {brand: 'Chromium'}, {brand: 'Not)A;Brand'}];
    expect(getLocalSpeechRecognition()).toBeUndefined();
    expect(await getSpeechAvailability('en-US')).toBe('unavailable');
    expect(FakeSpeechRecognition.available).not.toHaveBeenCalled();

    browser.brands = [{brand: 'Microsoft Edge'}, {brand: 'Chromium'}, {brand: 'Not=A?Brand'}];
    expect(getLocalSpeechRecognition()).toBe(FakeSpeechRecognition);
  });

  test('is never asked in a Chromium browser without Chrome\'s own layer, on whatever device it runs', async() => {
    // * desktop class: a large tablet, DeX or "Desktop site" has no Android in the user agent
    browser.userAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/31.0 Chrome/148.0.0.0 Safari/537.36';
    for(const brands of [
      [{brand: 'Chromium'}, {brand: 'Samsung Browser'}, {brand: 'Not.A/Brand'}],
      [{brand: 'Samsung Internet'}, {brand: 'Chromium'}, {brand: 'Not A(Brand'}],
      [{brand: 'OperaMobile'}, {brand: ' Not;A Brand'}, {brand: 'Chromium'}, {brand: 'Opera'}],
      [{brand: 'XiaoMiBrowser'}, {brand: 'Not-A.Brand'}, {brand: 'Chromium'}],
      [{brand: 'Not=A?Brand'}, {brand: 'Android WebView'}, {brand: 'Chromium'}],
      // * Qt WebEngine, Electron, a build of Chromium: a bare Chromium tells nothing of the browser
      [{brand: 'Chromium'}, {brand: 'Not)A;Brand'}],
      undefined
    ]) {
      browser.brands = brands;
      chromiumEnv.version = 148;
      expect(getLocalSpeechRecognition()).toBeUndefined();
      expect(await getSpeechLanguagesAvailability(['en-US', 'uk'])).toEqual({onDevice: [], server: []});
    }

    expect(FakeSpeechRecognition.available).not.toHaveBeenCalled();
  });

  test('is asked in a browser of its own that names no brands', async() => {
    browser.userAgent = 'Mozilla/5.0 (X11; Linux x86_64; rv:160.0) Gecko/20100101 Firefox/160.0';
    browser.brands = undefined;
    expect(await getSpeechAvailability('en-US')).toBe('available');
    expect(FakeSpeechRecognition.available).toHaveBeenCalledTimes(1);
  });

  test('is asked in the desktop browsers built on Chrome\'s own layer', async() => {
    for(const brands of [
      [{brand: 'Opera'}, {brand: 'Chromium'}, {brand: 'Not?A_Brand'}],
      [{brand: 'Not=A?Brand'}, {brand: 'Brave'}, {brand: 'Chromium'}]
    ]) {
      browser.brands = brands;
      FakeSpeechRecognition.available.mockClear();
      expect(await getSpeechAvailability('en-US')).toBe('available');
      expect(FakeSpeechRecognition.available).toHaveBeenCalledTimes(1);
    }
  });

  test('is never asked on Android, where Chrome has no model for any language, and Google Chrome still recognises on its servers', async() => {
    androidEnv.isAndroid = true;
    browser.userAgent = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36';
    expect(await getSpeechAvailability('en-US')).toBe('unavailable');
    expect(await getSpeechLanguagesAvailability(['en-US', 'uk'])).toEqual({onDevice: [], server: ['en-US', 'uk']});

    browser.brands = [{brand: 'Chromium'}, {brand: 'Not?A_Brand'}, {brand: 'Microsoft Edge'}];
    expect(await getSpeechLanguagesAvailability(['en-US', 'uk'])).toEqual({onDevice: [], server: []});

    expect(FakeSpeechRecognition.available).not.toHaveBeenCalled();
  });

  test('asks about recognition on the device only', async() => {
    FakeSpeechRecognition.available.mockResolvedValueOnce('downloadable');
    expect(await getSpeechAvailability('ru-RU')).toBe('downloadable');
    expect(FakeSpeechRecognition.available).toHaveBeenCalledWith({langs: ['ru-RU'], processLocally: true});

    FakeSpeechRecognition.available.mockRejectedValueOnce(new Error('bad tag'));
    expect(await getSpeechAvailability('??')).toBe('unknown');
  });

  test('a language whose question failed is offered neither on the device nor on Google\'s servers', async() => {
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => {
      if(lang === 'uk') throw new Error('probe failed');
      return lang === 'en' ? 'available' : 'unavailable';
    });
    const {onDevice, server} = await getSpeechLanguagesAvailability(['en', 'uk', 'fr']);
    expect(onDevice).toEqual(['en']);
    expect(server).toEqual(['fr']);
  });

  test('finds the languages recognised on the device, and the rest go to Google in Google Chrome only', async() => {
    const supported = new Set(['en', 'ru', 'he', 'zh', 'zh-CN', 'zh-TW']);
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => supported.has(lang) ? 'downloadable' : 'unavailable');
    const {onDevice, server} = await getSpeechLanguages();
    expect(onDevice.sort()).toEqual(['en', 'he', 'ru', 'zh-CN', 'zh-TW']);
    expect(server).toContain('uk');
    expect(server).not.toContain('ru');
    expect(server.length).toBeGreaterThan(80);
    const asked = FakeSpeechRecognition.available.mock.calls.map(([{langs: [lang]}]) => lang);
    expect(asked).not.toContain('iw');
    expect(asked.filter((lang) => lang === 'he')).toHaveLength(1);
    expect(FakeSpeechRecognition.available.mock.calls.every(([options]) => options.processLocally)).toBe(true);

    for(const brands of [[{brand: 'Microsoft Edge'}, {brand: 'Chromium'}], [{brand: 'Chromium'}], undefined]) {
      browser.brands = brands;
      expect(canRecognizeOnGoogleServers()).toBe(false);
      expect((await getSpeechLanguages()).server).toEqual([]);
    }
  });

  test('offers the interface language first, with the region the browser lists it with', () => {
    expect(getSpeechLanguageCandidates('ru', ['en-US', 'ru-RU', 'ru', 'en'])).toEqual(['ru-RU', 'en-US']);
    expect(getSpeechLanguageCandidates('en', ['en-us'])).toEqual(['en-US']);
    expect(getSpeechLanguageCandidates('pt', ['de'])).toEqual(['pt', 'de']);
    expect(getSpeechLanguageCandidates('de', ['de-AT', 'de-DE'])).toEqual(['de-AT', 'de-DE']);
    expect(getSpeechLanguageCandidates('en', ['not a tag', 'fr-FR'])).toEqual(['en', 'fr-FR']);
  });

  test('hands over each phrase once as it becomes final, and the rest as provisional', () => {
    const track = {kind: 'audio'} as MediaStreamTrack;
    const updates: [string, string][] = [];
    startSpeechRecognition({lang: 'en-US', track, onUpdate: (...args) => updates.push(args), onEnd: vi.fn()});
    const [recognition] = FakeSpeechRecognition.instances;
    expect(recognition).toMatchObject({lang: 'en-US', processLocally: true, continuous: true, interimResults: true});
    expect(recognition.startArgs).toEqual([track]);

    recognition.emit([['hello', false]]);
    recognition.emit([['hello there', false]]);
    recognition.emit([[' hello there', true], [' how', false]]);
    recognition.emit([[' how are', false], [' you', false]]);
    recognition.emit([[' how are you', true]]);

    expect(updates).toEqual([
      ['', 'hello'],
      ['', 'hello there'],
      ['hello there', 'how'],
      ['', 'how are you'],
      ['how are you', '']
    ]);
  });

  test('joins the pieces of what was heard with no space in a language written without them', () => {
    const updates: [string, string][] = [];
    startSpeechRecognition({lang: 'zh-CN', onUpdate: (...args) => updates.push(args), onEnd: vi.fn()});
    const [recognition] = FakeSpeechRecognition.instances;
    recognition.emit([['今天', true], ['天气', true], ['很', false], ['好', false]]);
    expect(updates).toEqual([['今天天气', '很好']]);
  });

  test('starts without a track as start(), not start(undefined)', () => {
    startSpeechRecognition({lang: 'en-US', onUpdate: vi.fn(), onEnd: vi.fn()});
    expect(FakeSpeechRecognition.instances[0].startArgs).toEqual([]);
  });

  test('leaves the device only when told to', () => {
    startSpeechRecognition({lang: 'uk', onGoogleServers: true, onUpdate: vi.fn(), onEnd: vi.fn()});
    expect(FakeSpeechRecognition.instances[0].processLocally).toBe(false);
  });

  test('ends once: on an error that Chrome does not follow with `end`, and never after abort', () => {
    const onEnd = vi.fn();
    startSpeechRecognition({lang: 'en-US', onUpdate: vi.fn(), onEnd});
    const [recognition] = FakeSpeechRecognition.instances;
    recognition.fail('language-not-supported');
    recognition.end();
    expect(onEnd.mock.calls).toEqual([['language-not-supported']]);

    const onAbortedEnd = vi.fn();
    const onUpdate = vi.fn();
    const session = startSpeechRecognition({lang: 'en-US', onUpdate, onEnd: onAbortedEnd});
    const aborted = FakeSpeechRecognition.instances[1];
    session.abort();
    expect(aborted.abort).toHaveBeenCalled();
    aborted.emit([['late', true]]);
    aborted.fail('aborted');
    aborted.end();
    expect(onAbortedEnd).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
  });
});
