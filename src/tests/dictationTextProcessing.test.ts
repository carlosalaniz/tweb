import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import DictationTranscript from '@components/chat/dictation/transcript';
import restorePunctuation, {preparePunctuation} from '@lib/dictation/autoPunctuation';
import {splitWords} from '@lib/dictation/dictationWords';
import formatDictation, {getUnfinishedCommand, joinSpoken} from '@lib/dictation/spokenPunctuation';

describe('dictation: the text kept', () => {
  // * as the live card makes it: no editor around it
  function cardTranscript(lang: string) {
    return new DictationTranscript((text, before) => formatDictation(text, before, lang), (text) => getUnfinishedCommand(text, lang));
  }

  test('heard anew (another language) with nothing enhanced: all of it replaced', () => {
    const transcript = cardTranscript('en');
    transcript.update('hello.', '');
    transcript.update('privet.', '', {reset: true});
    expect(transcript.text).toBe('Privet.');
  });

  test('heard anew after a style: the style\'s text and its Revert stay, what is heard anew applies only to the speech after it', () => {
    const word = (text: string, start: number, end: number) => ({text, start, end});
    const words = (final: ReturnType<typeof word>[], interim: ReturnType<typeof word>[] = []) => ({final, interim});
    const transcript = cardTranscript('en');
    transcript.update('hello there.', '', {words: words([word('hello', 0, 0.4), word('there.', 0.5, 0.9)])});
    expect(transcript.applyStyle(transcript.snapshot(), 'Hi there.')).toBe(true);
    transcript.update('see you.', '', {words: words([word('see', 2, 2.3), word('you.', 2.4, 2.7)])});
    expect(transcript.text).toBe('Hi there. See you.');

    transcript.update('privet tam.', 'do', {reset: true, words: words([word('privet', 0, 0.4), word('tam.', 0.5, 0.9)], [word('do', 2, 2.3)])});
    expect(transcript.text).toBe('Hi there. Do');
    transcript.update('do svidaniya.', '', {words: words([word('do', 2, 2.3), word('svidaniya.', 2.4, 2.7)])});
    expect(transcript.text).toBe('Hi there. Do svidaniya.');
    expect(transcript.isStyled).toBe(true);
    expect(transcript.revert()).toBe(true);
    expect(transcript.text).toBe('Hello there. Do svidaniya.');
    transcript.update('zdravstvuyte.', '', {reset: true});
    expect(transcript.text).toBe('Zdravstvuyte.');
  });

  test('every style is made of the text before the first: the next replaces it, what was said since stays after', () => {
    const transcript = cardTranscript('en');
    transcript.update('so um I will be late.', '');
    expect(transcript.applyStyle(transcript.snapshot(), 'I\'ll be late.')).toBe(true);
    transcript.update('bye.', '');
    expect(transcript.applyStyle(undefined, 'I will be late, sorry.')).toBe(true);
    expect(transcript.text).toBe('I will be late, sorry. Bye.');
    expect(transcript.revert()).toBe(true);
    expect(transcript.text).toBe('So um I will be late. Bye.');
    expect(transcript.revert()).toBe(false);
  });

  test('what a style was asked for before a reset is not put in', () => {
    const transcript = cardTranscript('en');
    transcript.update('hello.', '');
    const from = transcript.snapshot();
    transcript.update('privet.', '', {reset: true});
    expect(transcript.applyStyle(from, 'Hi.')).toBe(false);
    expect(transcript.text).toBe('Privet.');
  });

  test('a spoken command split between two final phrases is one command, as in the composer', () => {
    const transcript = cardTranscript('en');
    transcript.update('hello new', '');
    expect(transcript.text).toBe('Hello new');
    transcript.update('line world', '');
    expect(transcript.text).toBe('Hello\nWorld');
    transcript.update('and new', '');
    transcript.update('ideas', '');
    expect(transcript.text).toBe('Hello\nWorld and new ideas');
  });

  test('held words a style took in are its own: the next phrase goes after the style\'s text', () => {
    const transcript = cardTranscript('en');
    transcript.update('hello new', '');
    expect(transcript.applyStyle(transcript.snapshot(), 'Hi new')).toBe(true);
    transcript.update('line', '');
    expect(transcript.text).toBe('Hi new line');
  });

  test('a syllable joined to the word before it goes on with no space', () => {
    const transcript = cardTranscript('km');
    transcript.update('ក', '');
    transcript.update('ខ', 'គ', {joins: {final: true, interim: true}});
    expect(transcript.text).toBe('កខគ');
  });
});

describe('dictation: punctuation said aloud', () => {
  test('a command becomes its mark, joined to the words the way it is written', () => {
    expect(formatDictation('привет запятая как дела вопросительный знак', '', 'ru-RU')).toBe('Привет, как дела?');
    expect(formatDictation('hello comma world period new line next', '', 'en-US')).toBe('Hello, world.\nNext');
    expect(formatDictation('привіт кома як справи знак питання', '', 'uk')).toBe('Привіт, як справи?');
  });

  test('a phrase said in front of a word is kept apart from it, where the language puts spaces', () => {
    expect(formatDictation('dear', 'Hello ', 'en-US', 'world')).toBe('dear ');
    expect(formatDictation('dear', 'Hello ', 'en-US', '42')).toBe('dear ');
    expect(formatDictation('dear', 'Hello ', 'en-US', ' world')).toBe('dear');
    expect(formatDictation('dear', 'Hello ', 'en-US', ', world')).toBe('dear');
    expect(formatDictation('dear', 'Hello ', 'en-US', '')).toBe('dear');
    expect(formatDictation('open parenthesis', 'Hello ', 'en-US', 'world')).toBe('(');
    expect(formatDictation('你好', '', 'zh-CN', 'world')).toBe('你好');
  });

  test('the longest command wins, and any case or ё is the same command', () => {
    expect(formatDictation('раз точка с запятой два', '', 'ru')).toBe('Раз; два');
    expect(formatDictation('раз Точка два', '', 'ru')).toBe('Раз. Два');
    expect(formatDictation('раз многоточие', '', 'ru')).toBe('Раз…');
  });

  test('dashes, hyphens, brackets and quotes take their own spaces', () => {
    expect(formatDictation('москва тире столица', '', 'ru')).toBe('Москва — столица');
    expect(formatDictation('кто дефис то', '', 'ru')).toBe('Кто-то');
    expect(formatDictation('сказал открыть кавычки да закрыть кавычки', '', 'ru')).toBe('Сказал «да»');
    expect(formatDictation('see open parenthesis below close parenthesis', '', 'en')).toBe('See (below)');
    expect(formatDictation('one new paragraph two', '', 'en')).toBe('One\n\nTwo');
  });

  test('a phrase is spaced and capitalised against the text before it', () => {
    expect(formatDictation('comma and then', 'Hello', 'en')).toBe(', and then');
    expect(formatDictation('and then', 'Hello', 'en')).toBe(' and then');
    expect(formatDictation('and then', 'Hello. ', 'en')).toBe('And then');
    expect(formatDictation('and then', 'Hello?', 'en')).toBe(' And then');
    expect(formatDictation('and then', 'Hello\n', 'en')).toBe('And then');
  });

  test('a language with no commands is still spaced and capitalised, and says its commands as words', () => {
    expect(formatDictation('hallo komma welt', '', 'de-DE')).toBe('Hallo komma welt');
    expect(formatDictation('comma', 'x', 'de')).toBe(' comma');
  });
});

describe('dictation: languages written without spaces', () => {
  test('what is said next goes on with no space in Chinese, Japanese and Thai, and with one elsewhere', () => {
    expect(joinSpoken('今天', '天气很好', 'zh-CN')).toBe('今天天气很好');
    expect('今天' + formatDictation('天气很好', '今天', 'zh-CN')).toBe('今天天气很好');
    expect(joinSpoken('今日は', 'いい天気', 'ja-JP')).toBe('今日はいい天気');
    expect('สวัสดี' + formatDictation('ครับ', 'สวัสดี', 'th-TH')).toBe('สวัสดีครับ');
    expect(joinSpoken('hello', 'world', 'en-US')).toBe('hello world');
    expect('Hello' + formatDictation('world', 'Hello', 'en-US')).toBe('Hello world');
  });
});

describe('dictation: a command said across two results', () => {
  test('the words a command may go on from are found at the end, the longest first', () => {
    expect(getUnfinishedCommand('one new', 'en-US')).toBe('new');
    expect(getUnfinishedCommand('привет точка с', 'ru-RU')).toBe('точка с');
    expect(getUnfinishedCommand('one two', 'en-US')).toBe('');
    expect(getUnfinishedCommand('one new line', 'en-US')).toBe('');
    expect(getUnfinishedCommand('今天', 'zh-CN')).toBe('');
  });
});

describe('dictation: punctuation put in by the browser\'s own model', () => {
  type Session = {prompt: (text: string) => Promise<string>, clone: () => Promise<Session>, destroy: () => void};
  let answer: (text: string) => string;
  let availability: string;
  let clones: Session[];

  const session = (): Session => ({
    prompt: vi.fn(async(text: string) => answer(text)),
    clone: vi.fn(async() => {
      const clone = session();
      clones.push(clone);
      return clone;
    }),
    destroy: vi.fn()
  });

  beforeEach(() => {
    availability = 'available';
    clones = [];
    (globalThis as any).LanguageModel = {
      availability: vi.fn(async() => availability),
      create: vi.fn(async() => session())
    };
  });

  afterEach(() => {
    delete (globalThis as any).LanguageModel;
  });

  test('puts the marks and the capitals into the same words', async() => {
    answer = () => 'And so, my fellow Americans: ask not.';
    expect(await restorePunctuation(' and so my fellow Americans ask not', '', 'en-US')).toBe(' And so, my fellow Americans: ask not.');
    expect(clones[0].destroy).toHaveBeenCalled();
  });

  test('loads the model once, and asks each text in a copy of its session', async() => {
    preparePunctuation('en-US');
    answer = (text) => text + '.';
    expect(await restorePunctuation('one', '', 'en')).toBe('one.');
    expect(await restorePunctuation('two', '', 'en-GB')).toBe('two.');
    expect((globalThis as any).LanguageModel.create).toHaveBeenCalledTimes(1);
    expect(clones).toHaveLength(2);
  });

  test('keeps nothing from a model that changed a word or a line', async() => {
    answer = () => 'And so, my dear Americans.';
    expect(await restorePunctuation('and so my fellow Americans', '', 'en')).toBeUndefined();
    answer = () => 'One two.';
    expect(await restorePunctuation('one\ntwo', '', 'en')).toBeUndefined();
  });

  test('an empty line said as a new paragraph is kept, neither dropped nor added', async() => {
    answer = () => 'One.\nTwo.';
    expect(await restorePunctuation('one\n\ntwo', '', 'en')).toBeUndefined();
    answer = () => 'One.\n\nTwo.';
    expect(await restorePunctuation('one\ntwo', '', 'en')).toBeUndefined();
    answer = () => 'One. \n \nTwo.';
    expect(await restorePunctuation('one\n\ntwo', '', 'en')).toBe('One. \n \nTwo.');
  });

  test('marks put between characters of a script written without spaces are no new word', async() => {
    answer = () => '今日は晴れですが、明日は雨です。';
    expect(await restorePunctuation('今日は晴れですが明日は雨です', '', 'ja-JP')).toBe('今日は晴れですが、明日は雨です。');
    answer = () => '今日は晴れですが、明日は雪です。';
    expect(await restorePunctuation('今日は晴れですが明日は雨です', '', 'ja-JP')).toBeUndefined();
    answer = () => 'Hello, there world.';
    expect(await restorePunctuation('hello therefore world', '', 'en')).toBeUndefined();
  });

  test('a mark the person dictated stays: the model only adds', async() => {
    answer = () => 'You are coming.';
    expect(await restorePunctuation('you are coming?', '', 'en')).toBeUndefined();
    answer = () => 'You are coming';
    expect(await restorePunctuation('you are coming?', '', 'en')).toBeUndefined();
    answer = () => 'Well, you are coming?';
    expect(await restorePunctuation('well you are coming?', '', 'en')).toBe('Well, you are coming?');
    answer = () => 'Wait... you are coming?!';
    expect(await restorePunctuation('wait... you are coming?', '', 'en')).toBe('Wait... you are coming?!');
  });

  test('the model adds only punctuation: no symbol, currency sign or emoji, and a dictated one stays', async() => {
    answer = () => 'Pay $25. 💸';
    expect(await restorePunctuation('pay 25', '', 'en')).toBeUndefined();
    answer = () => 'Pay 25 + 5.';
    expect(await restorePunctuation('pay 25 5', '', 'en')).toBeUndefined();
    answer = () => 'Pay, $25.';
    expect(await restorePunctuation('pay $25', '', 'en')).toBe('Pay, $25.');
    answer = () => 'Pay 25.';
    expect(await restorePunctuation('pay $25', '', 'en')).toBeUndefined();
    answer = () => '¿Vienes?';
    expect(await restorePunctuation('vienes', '', 'es')).toBe('¿Vienes?');
  });

  test('text in the middle of a sentence keeps the case of its first letter', async() => {
    answer = () => 'And then, we left.';
    expect(await restorePunctuation(' and then we left', 'We came', 'en')).toBe(' and then, we left.');
  });

  test('never starts a download of the model, and is quiet where there is none', async() => {
    availability = 'downloadable';
    answer = () => 'Hello.';
    expect(await restorePunctuation('hello', '', 'ru')).toBeUndefined();
    expect((globalThis as any).LanguageModel.create).not.toHaveBeenCalled();

    delete (globalThis as any).LanguageModel;
    expect(await restorePunctuation('hello', '', 'en')).toBeUndefined();
  });
});

describe('dictation: the words of a text', () => {
  const words = (text: string, from?: number) => splitWords(text, from).map(({start, end}) => text.slice(start, end));

  test('what stands between spaces, with its marks; from an offset on', () => {
    expect(words('Hello, there world.')).toEqual(['Hello,', 'there', 'world.']);
    expect(words('one two three', 4)).toEqual(['two', 'three']);
    expect(splitWords('one two', 3)).toEqual([{start: 4, end: 7}]);
  });

  test('never inside an emoji or a letter of two units', () => {
    expect(words('x 👨‍👩‍👧 y')).toEqual(['x', '👨‍👩‍👧', 'y']);
    expect(words('hi 👍🏽 𝒜')).toEqual(['hi', '👍🏽', '𝒜']);
  });

  test('words with no space between them are words of their own', () => {
    expect(splitWords('你好世界').length).toBeGreaterThan(1);
    expect(words('今天天气很好').join('')).toBe('今天天气很好');
    expect(splitWords('今天天气很好').length).toBeGreaterThan(1);
  });

  test('without word boundaries from the browser, a letter of such a script is a word of its own', async() => {
    vi.resetModules();
    const intl = new Proxy(Intl, {has: (target, key) => key !== 'Segmenter' && key in target});
    vi.stubGlobal('Intl', intl);
    try {
      const {splitWords: split} = await import('@lib/dictation/dictationWords');
      const text = (source: string) => split(source).map(({start, end}) => source.slice(start, end));
      expect(text('今天天气')).toEqual(['今', '天', '天', '气']);
      expect(text('hello, world')).toEqual(['hello,', 'world']);
      expect(text('ok今天')).toEqual(['ok', '今', '天']);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});
