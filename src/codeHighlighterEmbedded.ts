/*
 * Code inside the code of another language, as libprisma (https://github.com/TelegramMessenger/libprisma, MIT; Telegram's
 * apps highlight code with it) does: a host grammar marks it with `embedded-language` tokens, and the language comes from
 * the name before it (`embedded-language-name`) or from the one the sender gave ("diff-cs").
 */
import type * as PrismNamespace from 'prismjs';
import type {Grammar, GrammarValue, Token, TokenObject, TokenStream} from 'prismjs';
import {FILE_EXTENSIONS} from '@/codeHighlighterShared';

type Prism = typeof PrismNamespace;
type Tokens = Array<string | Token>;

export type CodeLanguage = {name: string, grammar: Grammar};

const EMBEDDED_LANGUAGE = 'embedded-language';
const EMBEDDED_LANGUAGE_NAME = 'embedded-language-name';

/** A language Prism has by this name or alias; `Prism.languages` also holds its helpers (`extend`, ...) and a prototype */
export function getCodeLanguage(Prism: Prism, name: string): CodeLanguage | undefined {
  const grammar = name && Object.prototype.hasOwnProperty.call(Prism.languages, name) ? Prism.languages[name] : undefined;
  return grammar && typeof(grammar) === 'object' ? {name, grammar} : undefined;
}

function getFileLanguage(Prism: Prism, name: string): CodeLanguage | undefined {
  const language = getCodeLanguage(Prism, name) || getCodeLanguage(Prism, FILE_EXTENSIONS[name]);
  if(!language) return;
  // * by its first name, which Prism's hooks know it by: an extension may be another one of its names ("hbs")
  const first = Object.keys(Prism.languages).find((key) => Prism.languages[key] === language.grammar);
  return first ? {name: first, grammar: language.grammar} : language;
}

/**
 * Prism's diff grammar changed as libprisma's is: the context lines and the declaration a hunk header may end in are
 * code of the files compared, which a "---" / "+++" pair names. Added and removed lines keep the diff's own colours.
 */
export function extendDiffGrammar(Prism: Prism) {
  const diff = Prism.languages.diff as Record<string, GrammarValue>;
  const unchanged = diff.unchanged as TokenObject;
  const {line, prefix} = unchanged.inside as Record<string, GrammarValue>;
  if(!line) return;

  // * the file's extension, or the name of a file with none ("Makefile"), names its language more closely than the path;
  // * git quotes a path with unusual characters, a timestamp may follow it after a tab, and "/dev/null" is no file
  const file: Grammar = {
    [EMBEDDED_LANGUAGE_NAME]: {
      pattern: /(^[-+]{3} )(?!\/dev\/null)[^\t]*\S/,
      lookbehind: true,
      inside: {
        [EMBEDDED_LANGUAGE_NAME]: [
          {pattern: /(\.)[\w+-]+(?="?$)/, lookbehind: true},
          {pattern: /(^"?(?:.*\/)?)[\w+-]+(?="?$)/, lookbehind: true}
        ]
      }
    }
  };

  diff.coord = [
    // * only the two together name the files: alone, either may be a removed "--" or an added "++" line
    {
      pattern: /^-{3} .*(?:\r\n?|\n)\+{3} .*$/m,
      inside: {
        coord: [
          {pattern: /^-{3}.*/, alias: 'deleted', inside: file},
          {pattern: /^\+{3}.*/m, alias: 'inserted', inside: file}
        ]
      }
    },
    {pattern: /^-{3}.*$/m, alias: 'deleted'},
    {pattern: /^\+{3}.*$/m, alias: 'inserted'},
    /^\*{3}.*$/m,
    // * "@@ -1,5 +1,5 @@" ("@@@" in a combined diff), then the declaration the hunk is in
    {
      pattern: /^@@.*@@.*$/m,
      inside: {
        [EMBEDDED_LANGUAGE]: {pattern: /(^(@{2,})[^@\r\n]*\2[ \t]*)\S.*/, lookbehind: true}
      }
    },
    /^\d.*$/m
  ];

  unchanged.inside = {[EMBEDDED_LANGUAGE]: line, prefix};
}

/** Tokenizes as `Prism.highlight` does, with the hooks the language's grammar may rely on */
export function tokenizeCode(Prism: Prism, code: string, language: CodeLanguage): Tokens {
  const env: PrismNamespace.Environment = {code, grammar: language.grammar, language: language.name};
  Prism.hooks.run('before-tokenize', env);
  env.tokens = Prism.tokenize(env.code ?? code, env.grammar ?? language.grammar);
  Prism.hooks.run('after-tokenize', env);
  return env.tokens;
}

function getText(stream: TokenStream): string {
  if(typeof(stream) === 'string') return stream;
  if(Array.isArray(stream)) return stream.map(getText).join('');
  return getText(stream.content);
}

/**
 * Highlights the code of the `embedded-language` tokens of `tokens` in place, in `fixed`, else in the language the last
 * `embedded-language-name` before them names. A run of them under one parent, in one language, is one piece of code:
 * a comment or a string runs on from one to the next, as over a diff's context lines.
 */
export function highlightEmbeddedCode(
  Prism: Prism,
  tokens: Tokens,
  fixed?: CodeLanguage,
  named: {language?: CodeLanguage} = {}
) {
  let language: CodeLanguage | undefined, parts: Token[] = [];
  const flush = () => {
    if(parts.length && language) highlightParts(Prism, parts, language);
    parts = [];
  };

  for(const token of tokens) {
    if(typeof(token) === 'string') continue;
    if(token.type === EMBEDDED_LANGUAGE) {
      const embedded = fixed || named.language;
      if(embedded?.grammar !== language?.grammar) {
        flush();
        language = embedded;
      }

      if(language) parts.push(token);
      continue;
    }

    // * a name that is no language still ends the language of the file before
    if(token.type === EMBEDDED_LANGUAGE_NAME && !fixed) {
      named.language = getFileLanguage(Prism, getText(token).toLowerCase());
    }

    if(Array.isArray(token.content)) {
      highlightEmbeddedCode(Prism, token.content, fixed, named);
    }
  }

  flush();
}

function highlightParts(Prism: Prism, parts: Token[], language: CodeLanguage) {
  const texts = parts.map((part) => getText(part.content));
  const pieces = splitTokens(Prism, tokenizeCode(Prism, texts.join(''), language), texts.map((text) => text.length));
  parts.forEach((part, index) => part.content = pieces[index]);
}

/** Cuts `tokens` into consecutive pieces of `lengths` characters; a token crossing a cut goes on in the next piece */
function splitTokens(Prism: Prism, tokens: Tokens, lengths: number[]) {
  const pieces = lengths.map((): Tokens => []);
  let index = 0, left = lengths[0];
  // * the copies of the tokens the current piece is inside, the outermost first
  let open: Array<{token: Token, copy: Token}> = [];

  const append = (text: string, path: Token[]) => {
    let depth = 0;
    while(depth < open.length && depth < path.length && open[depth].token === path[depth]) {
      ++depth;
    }

    open.length = depth;
    for(; depth < path.length; ++depth) {
      const token = path[depth];
      const copy = new Prism.Token(token.type, [], token.alias);
      (depth ? open[depth - 1].copy.content as Tokens : pieces[index]).push(copy);
      open.push({token, copy});
    }

    (path.length ? open[path.length - 1].copy.content as Tokens : pieces[index]).push(text);
  };

  const visit = (stream: TokenStream, path: Token[]) => {
    if(Array.isArray(stream)) {
      stream.forEach((token) => visit(token, path));
      return;
    }

    if(typeof(stream) !== 'string') {
      visit(stream.content, [...path, stream]);
      return;
    }

    let text = stream;
    while(text) {
      while(left <= 0 && index < pieces.length - 1) {
        left = lengths[++index];
        open = [];
      }

      const taken = left > 0 ? text.slice(0, left) : text;
      append(taken, path);
      left -= taken.length;
      text = text.slice(taken.length);
    }
  };

  visit(tokens, []);
  return pieces;
}
