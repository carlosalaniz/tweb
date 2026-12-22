import '@helpers/peerIdPolyfill';
import parseMarkdown from '@lib/richTextProcessor/parseMarkdown';
import type {MessageEntity} from '@layer';

const pre = (entities: ReturnType<typeof parseMarkdown>[1]) =>
  entities.find((e) => e._ === 'messageEntityPre')!;

const bold = (offset: number, length: number): MessageEntity => ({_: 'messageEntityBold', offset, length});
const italic = (offset: number, length: number): MessageEntity => ({_: 'messageEntityItalic', offset, length});

const formatted = (text: string, entities: MessageEntity[]) => {
  const [newText, newEntities] = parseMarkdown(text, entities);
  return {
    text: newText,
    parts: newEntities.map((entity) => [entity._, newText.slice(entity.offset, entity.offset! + entity.length!), entity.length])
  };
};

const parsed = (text: string) => {
  const [newText, entities] = parseMarkdown(text, [], true);
  return {
    text: newText,
    parts: entities.map((entity) => [
      entity._,
      newText.slice(entity.offset, entity.offset! + entity.length!),
      ...('url' in entity ? [entity.url] : []),
      ...('language' in entity ? [entity.language] : [])
    ])
  };
};

describe('parseMarkdown ``` code block language detection', () => {
  test('keeps a leading { when the fence sits on the same line (pretty JSON)', () => {
    const json = '{\n  "hand": "AhKd",\n  "open": 0.99\n}';
    const [text, entities] = parseMarkdown('```' + json + '\n```', [], true);
    const e = pre(entities);
    expect(e).toBeTruthy();
    expect(e.language).toBe('');
    expect(text.slice(e.offset, e.offset + e.length)).toBe(json);
  });

  test('keeps a leading { for a merged single-line JSON', () => {
    const json = '{ "hand": "AhKd" }';
    const [text, entities] = parseMarkdown('```' + json + '\n```', [], true);
    const e = pre(entities);
    expect(e).toBeTruthy();
    expect(e.language).toBe('');
    expect(text.slice(e.offset, e.offset + e.length)).toBe(json);
  });

  test('proper block with a newline after the fence is unchanged', () => {
    const json = '{\n  "hand": "AhKd"\n}';
    const [text, entities] = parseMarkdown('```\n' + json + '\n```', [], true);
    const e = pre(entities);
    expect(e.language).toBe('');
    expect(text.slice(e.offset, e.offset + e.length)).toBe(json);
  });

  test('still detects a real language tag on the fence line', () => {
    const [text, entities] = parseMarkdown('```json\n{"a":1}\n```', [], true);
    const e = pre(entities);
    expect(e.language).toBe('json');
    expect(text.slice(e.offset, e.offset + e.length)).toBe('{"a":1}');
  });

  test('detects language tags containing + # - .', () => {
    for(const lang of ['c++', 'c#', 'objective-c', 'f#']) {
      const [text, entities] = parseMarkdown('```' + lang + '\ncode\n```', [], true);
      const e = pre(entities);
      expect(e.language).toBe(lang);
      expect(text.slice(e.offset, e.offset + e.length)).toBe('code');
    }
  });

  test('a lone ``` run is emitted verbatim, not duplicated', () => {
    for(const input of ['a ``` b', 'x ``` y', '``` ', 'see ```` here']) {
      const [text] = parseMarkdown(input, [], true);
      expect(text).toBe(input);
    }
  });

  test('keeps entity offsets aligned when the text contains a literal ```', () => {
    const value = 'use ``` and then {x}';
    const entities = [
      {_: 'messageEntityCode', offset: value.indexOf('```'), length: 3},
      {_: 'messageEntityCode', offset: value.indexOf('{x}'), length: 3}
    ] as Parameters<typeof parseMarkdown>[1];
    const [text, out] = parseMarkdown(value, entities, true);
    expect(text).toBe(value);
    for(const e of out) {
      expect(text.slice(e.offset, e.offset! + e.length!)).toBe(e.offset === value.indexOf('```') ? '```' : '{x}');
    }
  });
});

describe('the whitespace a message goes without', () => {
  test('takes formatting over nothing but it along', () => {
    expect(formatted('hello  ', [bold(6, 1)])).toEqual({text: 'hello', parts: []});
    expect(formatted('hello ', [bold(5, 1)])).toEqual({text: 'hello', parts: []});
    expect(formatted('hello\n\n', [bold(5, 2)])).toEqual({text: 'hello', parts: []});
    expect(formatted('  hello', [italic(0, 1)])).toEqual({text: 'hello', parts: []});
  });

  test('takes its part off formatting that goes on into the text', () => {
    expect(formatted(' hello', [italic(0, 3)])).toEqual({text: 'hello', parts: [['messageEntityItalic', 'he', 2]]});
    expect(formatted('hello world ', [bold(6, 6)])).toEqual({text: 'hello world', parts: [['messageEntityBold', 'world', 5]]});
    expect(formatted('\n\nhello\n', [bold(0, 8)])).toEqual({text: 'hello', parts: [['messageEntityBold', 'hello', 5]]});
  });

  test('leaves the formatting inside as it is', () => {
    expect(formatted('  say hello  ', [bold(6, 5), italic(2, 3)])).toEqual({
      text: 'say hello',
      parts: [['messageEntityItalic', 'say', 3], ['messageEntityBold', 'hello', 5]]
    });
  });
});

describe('a number in parentheses after @', () => {
  test.each([
    'Party on Friday @00 (midnight)',
    'Friday @0(me)',
    'Invoice @12345 (paid)',
    'hi @123 (John (Jr) Doe)!'
  ])('%s stays text', (text) => {
    expect(parsed(text)).toEqual({text, parts: []});
  });

  test('the formatting around it stays', () => {
    expect(parsed('**Friday** @00 (midnight) [at](https://example.com)')).toEqual({
      text: 'Friday @00 (midnight) at',
      parts: [['messageEntityBold', 'Friday'], ['messageEntityTextUrl', 'at', 'https://example.com']]
    });
  });
});

describe('markdown links', () => {
  test('a link', () => {
    expect(parsed('see [the docs](https://example.com/a?b=c d) now')).toEqual({
      text: 'see the docs now',
      parts: [['messageEntityTextUrl', 'the docs', 'https://example.com/a?b=c d']]
    });
    expect(parsed('[a](b) [c](d)')).toEqual({
      text: 'a c',
      parts: [['messageEntityTextUrl', 'a', 'b'], ['messageEntityTextUrl', 'c', 'd']]
    });
  });

  test('a link\'s text keeps the brackets that come in pairs, its address the parentheses', () => {
    expect(parsed('[a [b] c](https://example.com)')).toEqual({
      text: 'a [b] c',
      parts: [['messageEntityTextUrl', 'a [b] c', 'https://example.com']]
    });
    expect(parsed('[x](https://example.com/a_(b)) y')).toEqual({
      text: 'x y',
      parts: [['messageEntityTextUrl', 'x', 'https://example.com/a_(b)']]
    });
  });

  test('a link starts at its own bracket, not at one closed before it', () => {
    expect(parsed('see [1] and [text](https://example.com)')).toEqual({
      text: 'see [1] and text',
      parts: [['messageEntityTextUrl', 'text', 'https://example.com']]
    });
  });
});

describe('markdown code and inline entities', () => {
  test('entities one after another, and right behind another', () => {
    expect(parsed('**a** and `b` and __c__ and ~~d~~ and ||e||')).toEqual({
      text: 'a and b and c and d and e',
      parts: [
        ['messageEntityBold', 'a'],
        ['messageEntityCode', 'b'],
        ['messageEntityItalic', 'c'],
        ['messageEntityStrike', 'd'],
        ['messageEntitySpoiler', 'e']
      ]
    });
    expect(parsed('**a**,__b__ [c](d)`e`')).toEqual({
      text: 'a,b ce',
      parts: [
        ['messageEntityBold', 'a'],
        ['messageEntityItalic', 'b'],
        ['messageEntityTextUrl', 'c', 'd'],
        ['messageEntityCode', 'e']
      ]
    });
  });

  test('entities between punctuation, as tdesktop reads them', () => {
    expect(parsed('all tests (**374/374**) passed, «__a__», "~~b~~", [||c||], (`d`), -_-_e_-_-')).toEqual({
      text: 'all tests (374/374) passed, «a», "b", [c], (d), -e-',
      parts: [
        ['messageEntityBold', '374/374'],
        ['messageEntityItalic', 'a'],
        ['messageEntityStrike', 'b'],
        ['messageEntitySpoiler', 'c'],
        ['messageEntityCode', 'd'],
        ['messageEntityUnderline', 'e']
      ]
    });
  });

  test('an address keeps its characters, as in tdesktop', () => {
    const text = 'https://example.com/__a__/x[0]/__init__.py example.com/__b__/c example.com:8080/__d__ 192.168.0.1/__e__ example.com?f=__f__';
    expect(parsed(text)).toEqual({text, parts: []});
    expect(parsed(`**https://example.com/a** ${text}`)).toEqual({
      text: `https://example.com/a ${text}`,
      parts: [['messageEntityBold', 'https://example.com/a']]
    });
    expect(parsed('https://a.com,[b](https://c.d)')).toEqual({
      text: 'https://a.com,b',
      parts: [['messageEntityTextUrl', 'b', 'https://c.d']]
    });
    expect(parsed('**https://a.com/x/**/y**')).toEqual({text: 'https://a.com/x/**/y', parts: [['messageEntityBold', 'https://a.com/x/**/y']]});
  });

  test.each([
    'src/__tests__/a.ts',
    'src/**/*.ts, test/**/*.ts',
    '**/*.ts, **/*.js',
    '/** a */ b(); /** c */'
  ])('%s keeps its characters', (text) => {
    expect(parsed(text)).toEqual({text, parts: []});
  });

  test('a link right behind formatting stays a link', () => {
    expect(parsed('**see**[more](https://a.b)')).toEqual({
      text: 'seemore',
      parts: [['messageEntityBold', 'see'], ['messageEntityTextUrl', 'more', 'https://a.b']]
    });
  });

  test('markers inside a word stay text', () => {
    expect(parsed('a**b**c snake__case__name')).toEqual({text: 'a**b**c snake__case__name', parts: []});
  });

  test('an entity keeps its own symbol inside a word', () => {
    expect(parsed('__a__b__ and `c.` and ||d || e||')).toEqual({
      text: 'a__b and c. and d  e||',
      parts: [['messageEntityItalic', 'a__b'], ['messageEntityCode', 'c.'], ['messageEntitySpoiler', 'd ']]
    });
  });

  test('code blocks one after another', () => {
    expect(parsed('```js\nfirst\n```\n\n```\nsecond\nline\n```\nuse ```a``` and ```b```')).toEqual({
      text: 'first\n\nsecond\nline\nuse a and b',
      parts: [
        ['messageEntityPre', 'first', 'js'],
        ['messageEntityPre', 'second\nline', ''],
        ['messageEntityPre', 'a', ''],
        ['messageEntityPre', 'b', '']
      ]
    });
  });
});

describe('markdown that opens and never closes', () => {
  test.each([
    ['a link\'s brackets', '['.repeat(1500) + ']('.repeat(1500)],
    ['links without their end', '[a](b'.repeat(800)],
    ['links inside a link\'s text', '[a ' + '[b](c '.repeat(700)],
    ['inline code', ' `a'.repeat(30000)],
    ['bold', ' **a'.repeat(20000)],
    ['bold after punctuation', '(**a'.repeat(20000)],
    ['bold in brackets', '[**a'.repeat(20000)],
    ['addresses', 'https://a[b.com/'.repeat(10000)],
    ['code blocks', ' ```a'.repeat(20000)],
    ['code blocks on lines', '\n```a'.repeat(20000)],
    ['runs of backticks', '````\x01````'.repeat(6000) + 'x']
  ])('%s is read in well under a second', (_name, text) => {
    const startTime = performance.now();
    expect(parsed(text)).toEqual({text, parts: []});
    expect(performance.now() - startTime).toBeLessThan(500);
  });
});
