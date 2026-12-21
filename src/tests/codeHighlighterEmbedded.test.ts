// @vitest-environment ./src/tests/domEnv.ts
import {resolveCodeLanguage} from '@/codeLanguages';

let highlightCode: typeof import('@/codeHighlighterPrism').default;

beforeAll(async() => {
  highlightCode = (await import('@/codeHighlighterPrism')).default;
}, 30000);

function draw(code: string, language: string[], embedded?: string[]) {
  const element = document.createElement('code');
  element.innerHTML = highlightCode(code, language, embedded)!;
  expect(element.textContent).toBe(code);
  return element;
}

const tokens = (element: Element, selector: string) => Array.from(element.querySelectorAll(selector)).map((token) => token.textContent);

describe('the language a sender names', () => {
  test.each([
    ['js', {name: 'JavaScript'}],
    ['diff', {name: 'Diff'}],
    ['diff-js', {name: 'Diff', embedded: 'JavaScript'}],
    ['DIFF-Python', {name: 'Diff', embedded: 'Python'}],
    ['diff-shell-session', {name: 'Diff', embedded: 'Shell session'}],
    ['shell-session', {name: 'Shell session'}],
    ['diff-nosuchlang', {name: 'Diff'}],
    // * a file extension names its language, as in libprisma's table
    ['diff-rs', {name: 'Diff', embedded: 'Rust'}],
    ['diff-mjs', {name: 'Diff', embedded: 'JavaScript'}],
    ['nosuch-js', undefined],
    ['__proto__-js', undefined],
    ['', undefined]
  ])('%s', (language, resolved) => {
    expect(resolveCodeLanguage(language)).toEqual(resolved);
  });

  test('keeps a no-break space one, in a diff of code and in code fenced in Markdown too: what is shown is what is copied', () => {
    draw('const a = "\u00a0b";', ['javascript']);
    draw('-const a = " ";\n+const a = "\u00a0";\n', ['diff'], ['javascript']);
    draw(' ```js\n const a = "\u00a0";\n ```\n', ['diff'], ['markdown']);
  });

  test('highlights a file of a diff by the name its language goes by, whatever its extension calls it', () => {
    const named = (extension: string) => draw([
      `--- a/index.${extension}`,
      `+++ b/index.${extension}`,
      '@@ -1 +1 @@',
      ' <p>{{user}}</p>',
      ''
    ].join('\n'), ['diff']);
    expect(tokens(named('hbs'), '.prism-tag')).toEqual(tokens(named('handlebars'), '.prism-tag'));
    expect(tokens(named('hbs'), '.prism-tag').length).toBeGreaterThan(0);
  });

  // * a pasted block may name any language at any length, and the composer reads it again on every edit
  test('reads a long language of many dashes in no more time than its length takes', () => {
    const started = performance.now();
    expect(resolveCodeLanguage('diff-' + 'a-'.repeat(100_000))).toEqual({name: 'Diff'});
    expect(resolveCodeLanguage('a-'.repeat(100_000) + 'js')).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe('a diff\'s code in the language of its files (libprisma)', () => {
  const diff = [
    '--- a/src/app.js',
    '+++ b/src/app.js',
    '@@ -1,5 +1,5 @@ function main() {',
    ' const a = 1; /* a comment',
    '  over two lines */',
    '-let b = 2;',
    '+let b = 3;',
    ''
  ].join('\n');

  test('the context lines and the hunk\'s declaration take the language of the file, added and removed lines keep the diff\'s colours', () => {
    const element = draw(diff, ['diff']);
    expect(tokens(element, '.prism-unchanged .prism-keyword')).toEqual(['const']);
    expect(tokens(element, '.prism-coord .prism-keyword')).toEqual(['function']);
    // * one comment running over the two lines, cut where the line ends
    expect(tokens(element, '.prism-unchanged .prism-comment')).toEqual(['/* a comment\n', ' over two lines */']);
    expect(element.querySelector('.prism-deleted .prism-keyword, .prism-inserted .prism-keyword')).toBeNull();
    expect(tokens(element, '.prism-coord.prism-deleted')).toEqual(['--- a/src/app.js']);
    expect(tokens(element, '.prism-coord.prism-inserted')).toEqual(['+++ b/src/app.js']);
  });

  test('a language the sender gives wins over the files\'', () => {
    const element = draw(diff.replace('const a = 1;', 'def a(): pass'), ['diff'], ['python']);
    expect(tokens(element, '.prism-unchanged .prism-keyword')).toEqual(['def', 'pass']);
  });

  test('a file of no known language highlights nothing, and ends the language of the file before', () => {
    const second = diff.split('app.js').join('notes.unknown');
    const element = draw(diff + second, ['diff']);
    expect(tokens(element, '.prism-unchanged .prism-keyword')).toEqual(['const']);
  });

  test('a file with no extension is named by its name, and an extension that is no language name by libprisma\'s list', () => {
    expect(tokens(draw(diff.split('src/app.js').join('Makefile').replace('const a = 1;', 'all: build'), ['diff']), '.prism-unchanged .prism-target'))
    .toEqual(['all']);
    expect(tokens(draw(diff.split('app.js').join('main.rs').replace('const a = 1;', 'fn a() {}'), ['diff']), '.prism-unchanged .prism-keyword'))
    .toEqual(['fn']);
  });

  test('a new file is named by its "+++" line, "/dev/null" names none', () => {
    const element = draw(diff.replace('a/src/app.js', '/dev/null'), ['diff']);
    expect(tokens(element, '.prism-unchanged .prism-keyword')).toEqual(['const']);
  });

  test('other languages highlight as Prism does', () => {
    const element = draw('const a = 1;', ['nosuch', 'javascript']);
    expect(tokens(element, '.prism-keyword')).toEqual(['const']);
    expect(highlightCode('x', ['nosuch'])).toBeUndefined();
  });
});
